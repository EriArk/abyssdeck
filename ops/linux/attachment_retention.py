#!/usr/bin/env python3
"""Owner-authorized expiry of old, sent uploads. Never edits conversation text."""
import argparse
from datetime import datetime, timedelta, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import sqlite3
import stat

ELIGIBLE = """
SELECT a.* FROM attachments a JOIN threads t ON t.id=a.threadId
WHERE a.createdAt<? AND a.messageId IS NOT NULL
 AND t.activeTurnId IS NULL AND t.status IN ('idle','completed','interrupted','failed')
 AND coalesce(t.nativeObservedStatus,'') NOT IN ('active','running','starting','waiting_approval','unknown')
 AND NOT EXISTS(SELECT 1 FROM commands c WHERE c.state IN ('pending','unknown') AND instr(c.scope,t.id)>0)
 AND NOT EXISTS(SELECT 1 FROM work_reviews r WHERE instr(r.value,a.id)>0 OR instr(r.value,a.messageId)>0)
 AND NOT EXISTS(SELECT 1 FROM workspace_note_sources n WHERE instr(n.source,a.id)>0 OR instr(n.source,a.messageId)>0)
 AND NOT EXISTS(SELECT 1 FROM gui_previews g WHERE instr(g.value,a.id)>0 OR instr(g.value,a.messageId)>0)
"""
LEDGER = """CREATE TABLE IF NOT EXISTS host_attachment_retention(
id TEXT PRIMARY KEY, metadata TEXT NOT NULL, files TEXT NOT NULL,
state TEXT NOT NULL, selectedAt TEXT NOT NULL, removedAt TEXT)"""


def canonical(path):
    path = Path(path)
    if not path.is_absolute() or path.resolve(strict=True) != path or path.is_symlink():
        raise RuntimeError('UNSAFE_STORAGE_PATH')
    return path


def identity(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise RuntimeError('UNSAFE_ATTACHMENT_FILE')
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns]


def maintain(state, days=30, apply=False, now=None):
    if not 7 <= days <= 365:
        raise ValueError('Retention must be between 7 and 365 days')
    state = canonical(state)
    config = json.loads((state / 'config.json').read_text())
    data = canonical(state / 'data')
    database = canonical(config['hub']['databasePath'])
    root = canonical(Path(config['hub']['resultsPath']) / 'uploads')
    if not database.is_relative_to(data) or not root.is_relative_to(data):
        raise RuntimeError('STORAGE_OUTSIDE_INSTALLATION')
    now = now or datetime.now(timezone.utc)
    cutoff = (now - timedelta(days=days)).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    timestamp = now.isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    # Serialize with backups/deployments; SQLite transactions recheck live thread state.
    with (state / 'send-handoff-deploy.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return {'state': 'deferred', 'reason': 'deployment-or-backup-running'}
        db = sqlite3.connect(database.as_uri() + ('?mode=rw' if apply else '?mode=ro'), uri=True, timeout=5)
        db.row_factory = sqlite3.Row
        try:
            candidates = db.execute(ELIGIBLE + ' ORDER BY a.createdAt,a.id LIMIT 1000', (cutoff,)).fetchall()
            before = db.execute('SELECT coalesce(sum(bytes),0) FROM attachments').fetchone()[0]
            result = dict(state='complete' if apply else 'planned', retentionDays=days,
                          candidates=len(candidates), candidateBytes=sum(r['bytes'] for r in candidates),
                          removed=0, freedBytes=0, quotaBytesBefore=before, at=timestamp)
            if not apply:
                return result
            db.execute(LEDGER)
            db.commit()
            for candidate in candidates:
                key = candidate['id']
                if not re.fullmatch(r'[a-f0-9-]{36}', key):
                    raise RuntimeError('INVALID_ATTACHMENT_ID')
                db.execute('BEGIN IMMEDIATE')
                try:
                    row = db.execute(ELIGIBLE + ' AND a.id=?', (cutoff, key)).fetchone()
                    if row is None:
                        db.rollback()
                        continue
                    metadata = json.dumps(dict(row), sort_keys=True)
                    old = db.execute('SELECT * FROM host_attachment_retention WHERE id=?', (key,)).fetchone()
                    if old and (old['metadata'] != metadata or old['state'] != 'pending'):
                        raise RuntimeError('ATTACHMENT_CHANGED')
                    paths = [root / (key + suffix) for suffix in (['.bin', '.jpg'] if row['image'] else ['.bin'])]
                    files = json.loads(old['files']) if old else {p.name: identity(p) for p in paths}
                    if not old:
                        original = files[key + '.bin']
                        if original and original[2] != row['bytes']:
                            raise RuntimeError('ATTACHMENT_SIZE_CHANGED')
                        db.execute('INSERT INTO host_attachment_retention VALUES(?,?,?,\'pending\',?,NULL)',
                                   (key, metadata, json.dumps(files), timestamp))
                    db.commit()  # Durable intent survives a crash between file unlinks.
                    db.execute('BEGIN IMMEDIATE')
                    current = db.execute(ELIGIBLE + ' AND a.id=?', (cutoff, key)).fetchone()
                    if current is None or json.dumps(dict(current), sort_keys=True) != metadata:
                        db.rollback()
                        continue
                    for path in paths:
                        actual = identity(path)
                        if actual is not None and actual != files[path.name]:
                            raise RuntimeError('ATTACHMENT_FILE_CHANGED')
                    freed = 0
                    for path in paths:
                        actual = identity(path)
                        if actual is not None:
                            path.unlink()
                            freed += actual[2]
                    db.execute('DELETE FROM attachments WHERE id=?', (key,))
                    db.execute("UPDATE host_attachment_retention SET state='removed',removedAt=? WHERE id=?", (timestamp, key))
                    db.commit()
                    result['removed'] += 1
                    result['freedBytes'] += freed
                except BaseException:
                    db.rollback()
                    raise
            result['quotaBytesAfter'] = db.execute('SELECT coalesce(sum(bytes),0) FROM attachments').fetchone()[0]
            receipt = state / 'attachment-retention-last.json'
            temporary = receipt.with_suffix('.tmp')
            temporary.write_text(json.dumps(result) + '\n')
            temporary.chmod(0o600)
            temporary.replace(receipt)
            return result
        finally:
            db.close()


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', required=True)
    parser.add_argument('--days', type=int, default=30)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    print(json.dumps(maintain(args.state, args.days, args.apply)))
