import importlib.util
import json
import fcntl
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from uuid import uuid4

spec = importlib.util.spec_from_file_location('retention', Path(__file__).resolve().parents[1] / 'ops/linux/attachment_retention.py')
retention = importlib.util.module_from_spec(spec)
spec.loader.exec_module(retention)
NOW = datetime(2026, 11, 28, tzinfo=timezone.utc)


class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.state = Path(self.temp.name).resolve()
        self.root = self.state / 'data/results/uploads'
        self.root.mkdir(parents=True)
        self.database = self.state / 'data/app.db'
        self.db = sqlite3.connect(self.database)
        self.db.executescript('''
          CREATE TABLE threads(id TEXT PRIMARY KEY,status TEXT,activeTurnId TEXT,nativeObservedStatus TEXT);
          CREATE TABLE attachments(id TEXT PRIMARY KEY,threadId TEXT,name TEXT,mime TEXT,bytes INTEGER,image INTEGER,messageId TEXT,createdAt TEXT);
          CREATE TABLE commands(scope TEXT,state TEXT,createdAt TEXT);
          CREATE TABLE upload_transfers(spec TEXT,result TEXT);
          CREATE TABLE work_reviews(value TEXT);
          CREATE TABLE workspace_note_sources(source TEXT);
          CREATE TABLE gui_previews(value TEXT);
          CREATE TABLE messages(id TEXT PRIMARY KEY,text TEXT);
        ''')
        (self.state / 'config.json').write_text(json.dumps({'hub': {'databasePath': str(self.database), 'resultsPath': str(self.root.parent)}}))

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def add(self, *, status='completed', native='idle', active=None, draft=False, fresh=False, image=False):
        key, thread, message = str(uuid4()), str(uuid4()), str(uuid4())
        self.db.execute('INSERT INTO threads VALUES(?,?,?,?)', (thread, status, active, native))
        self.db.execute('INSERT INTO messages VALUES(?,?)', (message, 'original conversation text'))
        self.db.execute('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?)', (key, thread, 'original.bin', 'image/png' if image else 'application/octet-stream', 4, int(image), None if draft else message, '2026-11-27T00:00:00.000Z' if fresh else '2026-09-01T00:00:00.000Z'))
        (self.root / (key + '.bin')).write_bytes(b'data')
        if image:
            (self.root / (key + '.jpg')).write_bytes(b'preview')
        self.db.commit()
        return key, thread, message

    def run_cleanup(self, apply=True):
        return retention.maintain(self.state, apply=apply, now=NOW)

    def test_policy_and_history_preservation(self):
        old, _, _ = self.add(image=True)
        protected = [self.add(**kw)[0] for kw in [dict(fresh=True), dict(draft=True), dict(active='turn'), dict(native='unknown'), dict(status='running')]]
        for table, column, by_message in [('work_reviews', 'value', False), ('workspace_note_sources', 'source', True), ('gui_previews', 'value', False)]:
            key, _, message = self.add()
            self.db.execute(f'INSERT INTO {table}({column}) VALUES(?)', (message if by_message else key,))
            protected.append(key)
        key, thread, _ = self.add()
        self.db.execute('INSERT INTO commands VALUES(?,?,?)', ('thread:' + thread, 'unknown', '2026-09-01T00:00:00.000Z'))
        protected.append(key)
        self.db.commit()
        result = self.run_cleanup()
        self.assertEqual(result['removed'], 1)
        self.assertEqual(result['freedBytes'], 11)
        self.assertEqual(self.db.execute('SELECT count(*) FROM messages').fetchone()[0], 10)
        self.assertEqual(self.db.execute('SELECT state FROM host_attachment_retention WHERE id=?', (old,)).fetchone()[0], 'removed')
        self.assertFalse((self.root / (old + '.jpg')).exists())
        for key in protected:
            self.assertTrue((self.root / (key + '.bin')).exists())
        self.assertEqual(self.run_cleanup()['removed'], 0)

    def test_dry_run_does_not_delete_or_create_ledger(self):
        key, _, _ = self.add()
        self.assertEqual(self.run_cleanup(False)['candidates'], 1)
        self.assertTrue((self.root / (key + '.bin')).exists())
        self.assertIsNone(self.db.execute("SELECT name FROM sqlite_master WHERE name='host_attachment_retention'").fetchone())

    def test_unsafe_files_fail_closed(self):
        key, _, _ = self.add()
        path = self.root / (key + '.bin')
        outside = self.state / 'original'
        outside.write_bytes(b'data')
        for mode in ['symlink', 'hardlink', 'size']:
            path.unlink()
            if mode == 'symlink':
                path.symlink_to(outside)
            elif mode == 'hardlink':
                os.link(outside, path)
            else:
                path.write_bytes(b'changed')
            with self.assertRaises(RuntimeError):
                self.run_cleanup()
            self.assertEqual(outside.read_bytes(), b'data')
            self.assertEqual(self.db.execute('SELECT count(*) FROM attachments').fetchone()[0], 1)

    def test_crash_between_files_resumes_durable_intent(self):
        key, _, _ = self.add(image=True)
        unlink = Path.unlink
        def interrupted(path, *args, **kwargs):
            if path.suffix == '.jpg':
                raise OSError('simulated interruption')
            return unlink(path, *args, **kwargs)
        with patch.object(Path, 'unlink', interrupted):
            with self.assertRaises(OSError):
                self.run_cleanup()
        self.assertEqual(self.db.execute('SELECT state FROM host_attachment_retention').fetchone()[0], 'pending')
        self.assertEqual(self.db.execute('SELECT count(*) FROM attachments').fetchone()[0], 1)
        self.assertEqual(self.run_cleanup()['removed'], 1)
        self.assertFalse((self.root / (key + '.jpg')).exists())

    def test_replaced_file_after_interruption_is_preserved(self):
        key, _, _ = self.add(image=True)
        unlink = Path.unlink
        def interrupted(path, *args, **kwargs):
            if path.suffix == '.jpg':
                raise OSError('simulated interruption')
            return unlink(path, *args, **kwargs)
        with patch.object(Path, 'unlink', interrupted):
            with self.assertRaises(OSError):
                self.run_cleanup()
        replacement = self.root / (key + '.bin')
        replacement.write_bytes(b'new data')
        with self.assertRaisesRegex(RuntimeError, 'ATTACHMENT_FILE_CHANGED'):
            self.run_cleanup()
        self.assertEqual(replacement.read_bytes(), b'new data')
        self.assertEqual(self.db.execute('SELECT count(*) FROM attachments').fetchone()[0], 1)

    def test_old_failed_library_action_is_not_an_uncertain_send(self):
        keys = []
        for prefix, state, date in [
            ('library:codex:thread:', 'unknown', '2026-09-01T00:00:00.000Z'),
            ('library:codex:thread:', 'unknown', '2026-11-27T00:00:00.000Z'),
            ('library:codex:thread:', 'pending', '2026-09-01T00:00:00.000Z'),
            ('turn:', 'unknown', '2026-09-01T00:00:00.000Z'),
        ]:
            key, thread, _ = self.add()
            keys.append(key)
            self.db.execute('INSERT INTO commands VALUES(?,?,?)', (prefix + thread, state, date))
        self.db.commit()
        self.assertEqual(self.run_cleanup()['removed'], 1)
        self.assertFalse((self.root / (keys[0] + '.bin')).exists())
        for key in keys[1:]:
            self.assertTrue((self.root / (key + '.bin')).exists())
        self.assertEqual(self.db.execute('SELECT count(*) FROM commands').fetchone()[0], 4)

    def small_quota(self, limit=40):
        path = self.state / 'config.json'
        config = json.loads(path.read_text())
        config['hub']['storage'] = {'attachmentBytes': limit}
        path.write_text(json.dumps(config))

    def test_pressure_watermarks_and_oldest_first(self):
        self.small_quota()
        keys = []
        for day in range(1, 11):
            key, _, _ = self.add()
            keys.append(key)
            self.db.execute('UPDATE attachments SET createdAt=? WHERE id=?', (f'2026-11-{day:02}T00:00:00.000Z', key))
        self.db.commit()
        dry = retention.maintain(self.state, pressure=True, now=NOW)
        self.assertEqual(dry['candidates'], 4)
        result = retention.maintain(self.state, pressure=True, apply=True, now=NOW)
        self.assertEqual(result['removed'], 4)
        self.assertEqual(result['quotaBytesAfter'], 24)
        self.assertTrue(result['targetReached'])
        for key in keys[:4]:
            self.assertFalse((self.root / (key + '.bin')).exists())
        for key in keys[4:]:
            self.assertTrue((self.root / (key + '.bin')).exists())
        # Below 80 percent, even very old attachments are retained.
        self.assertEqual(retention.maintain(self.state, pressure=True, apply=True, now=NOW)['removed'], 0)

    def test_pressure_includes_pending_upload_reservations(self):
        self.small_quota()
        for _ in range(7):
            self.add()
        self.db.execute('INSERT INTO upload_transfers VALUES(?,NULL)', (json.dumps({'kind': 'codex', 'bytes': 8}),))
        self.db.execute('INSERT INTO upload_transfers VALUES(?,NULL)', (json.dumps({'kind': 'gpt', 'bytes': 1000}),))
        self.db.commit()
        result = retention.maintain(self.state, pressure=True, apply=True, now=NOW)
        self.assertEqual(result['removed'], 3)
        self.assertEqual(result['reservedBytesAfter'], 8)
        self.assertEqual(self.db.execute('SELECT count(*) FROM upload_transfers').fetchone()[0], 2)

    def test_pressure_preserves_recent_and_active_even_when_full(self):
        self.small_quota(12)
        for kw in [dict(fresh=True), dict(active='turn'), dict(draft=True)]:
            self.add(**kw)
        result = retention.maintain(self.state, pressure=True, apply=True, now=NOW)
        self.assertEqual(result['removed'], 0)
        self.assertTrue(result['pressureRemaining'])
        self.assertFalse(result['targetReached'])

    def test_pressure_recovers_partial_expiry_below_new_trigger(self):
        self.small_quota(4)
        key, _, _ = self.add(image=True)
        unlink = Path.unlink
        def interrupted(path, *args, **kwargs):
            if path.suffix == '.jpg':
                raise OSError('simulated interruption')
            return unlink(path, *args, **kwargs)
        with patch.object(Path, 'unlink', interrupted):
            with self.assertRaises(OSError):
                retention.maintain(self.state, pressure=True, apply=True, now=NOW)
        self.small_quota(100)
        result = retention.maintain(self.state, pressure=True, apply=True, now=NOW)
        self.assertEqual(result['removed'], 1)
        self.assertFalse((self.root / (key + '.jpg')).exists())
        self.assertEqual(self.db.execute('SELECT state FROM host_attachment_retention').fetchone()[0], 'removed')

    def test_deployment_lock_defers(self):
        self.add()
        with (self.state / 'send-handoff-deploy.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(self.run_cleanup()['state'], 'deferred')
        self.assertEqual(self.db.execute('SELECT count(*) FROM attachments').fetchone()[0], 1)


if __name__ == '__main__':
    unittest.main()
