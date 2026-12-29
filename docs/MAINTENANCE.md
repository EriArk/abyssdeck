# Storage maintenance and diagnostics

Run these commands on the Linux Hub, as the account owning its private state. They do not need the website password and are not public API endpoints.

## Backup scope

The snapshot commands below operate on the configured Store. They do not by
themselves prove coverage of every team namespace, the shared registry, an
independent Linux disk, native account/history or a development checkout. For a
team installation, inventory and verify those sources together before claiming a
complete backup. The maintainer's paired Hub/workspace checkpoint has separate
installation evidence in [CURRENT_STATUS](CURRENT_STATUS.md).

Keep the latest three verified backups per automatic stream. Prune only after a
new copy is verified; a cleanup failure must not roll back a healthy deployment.
Use the installed revision's supported recovery path and preserve unknown receipts.

## Snapshot

```bash
node apps/hub/dist/maintenance.js backup --config /srv/codex-web/config.json --destination /srv/codex-web/backups/snapshots --keep 3 --revision COMMIT_SHA
```

The source database stays live. Node's SQLite online backup includes committed WAL data. The tool copies every DB-referenced Codex screenshot/upload, GPT upload and local-Linux staged upload, plus existing captured HTML preview documents. It records schema/application/revision metadata and SHA-256 checksums, verifies the result, then atomically publishes the snapshot directory. Notes such as chat/project pins are included with the complete SQLite snapshot.

Format 2 explicitly inventories captured HTML previews. Unopened previews retain their database source references without reading the execution machine during backup. Format 1 remains readable, but old snapshots missing a referenced GPT upload now fail verification; old format-1 snapshots cannot prove HTML cache coverage. Keep incomplete legacy snapshots for manual recovery rather than discarding them.

Artifacts/uploads are immutable after writing; deletion during a snapshot causes an incomplete snapshot to fail without publishing it. Retry the backup during a quiet period if that occurs. The tool never stops the Hub or another service. File copying/checksums use bounded buffers.

Destinations must be absolute private directories (0700) without symlinks, outside Results. Files use 0600. Do not use a public web directory or a shared mount with weaker effective permissions; use encrypted storage when backups leave the host.

The keep count applies only to verified directories created by this tool. Unrecognized, damaged and unrelated files are never pruned automatically. Old manual DB checkpoints in data/migration-backups are separate and should be reviewed after upgrade acceptance.

The data snapshot excludes unrelated files, source repositories, native Codex account/history and Windows staging outside Hub storage. The separate ChatGPT browser profile is not ordinary upload/cache data and is not copied by this tool; back it up only with its browser stopped or sign into ChatGPT again after recovery. Generated native ChatGPT assets continue to depend on the original account/connector. Native continuation still requires the original machine/account/native history. Restoring to a different Hub path does not rewrite absolute paths stored in native Linux conversations: keep the original configured paths when switching a real installation.

## Deployment configuration and secrets

Opt in to specific configuration files by repeating --private-file. They are copied under private/ within the already protected snapshot:

```bash
node apps/hub/dist/maintenance.js backup --config /srv/codex-web/config.json --destination /srv/codex-web/backups/configuration --keep 3 --revision COMMIT_SHA \
  --private-file config.json=/srv/codex-web/config.json \
  --private-file remote.env=/srv/codex-web/remote.env \
  --private-file ssh/config=/srv/codex-web/ssh/config \
  --private-file ssh/windows_key=/srv/codex-web/ssh/windows_key \
  --private-file ssh/known_hosts=/srv/codex-web/ssh/known_hosts \
  --private-file tunnel/config.yml=/srv/codex-web/tunnel/config.yml \
  --private-file tunnel/TUNNEL.json=/srv/codex-web/tunnel/TUNNEL.json
```

The supported names are config.json/yaml/yml, remote.env, deploy.env, and individual ssh/ or tunnel/ files. Never include native auth.json or an ingress account-wide certificate. No secret values are printed by the command. Keep configuration snapshots in their own destination so routine data retention does not discard the last known credential backup.

## Verify and restore rehearsal

```bash
node apps/hub/dist/maintenance.js verify --snapshot /srv/codex-web/backups/snapshots/SNAPSHOT
node apps/hub/dist/maintenance.js restore --snapshot /srv/codex-web/backups/snapshots/SNAPSHOT --target /srv/codex-web/restore-check
```

The target must not exist. The tool checks every checksum and required file, copies into a private temporary sibling, runs supported migrations, revokes all old sessions/bootstrap tokens and marks pending/active work unknown. It never overwrites the live installation. The password hash, original Hub/native thread IDs, history projections and results survive. GPT queued/preparing/running jobs are also marked unknown: they may have completed in the original installation after the backup. Their text/files and native IDs remain intact for explicit review; restoration never automatically resends them. Normal Hub restarts still retain ordinary queued-job behavior.

The restored directory contains app.db, results/, optional private/ configuration and a restore.json receipt. Configure an isolated Hub on a separate loopback port, pointing databasePath/resultsPath there; log in with the existing password and inspect history/files. Use a disposable native conversation for any execution test, not an active owner's conversation.

For a real recovery, finish active work and stop the process that owns the restored Store (the engine in split production, or the combined Hub in development). Select validated restored state and configuration, then start the matching application. Stopping only the web gateway does not release engine-owned storage. Keep the old state for rollback. Do not replay unknown commands automatically. Source repositories/native account state require separate recovery on their execution machines.

Regression tests exercise live-WAL snapshots, login after restore, old-session revocation, native ID preservation, artifact/upload bytes, checksum failure, missing files, symlinks, retention and refusal to overwrite an existing target. The opt-in scripts/qa-real-restore.mjs additionally proves context recall by real Windows Codex after restore.

## Scheduled backup

The supplied user service runs an immutable Hub image with no network and read-only source state. It mounts only its protected snapshot destination writable. It does not restart the live Hub, guacd or ingress.

Copy ops/linux/codex-web-backup.service and .timer into the service user's ~/.config/systemd/user. Create ~/.config/codex-web/backup.env with mode 0600:

```ini
CODEX_WEB_STATE=/srv/codex-web
CODEX_WEB_CONFIG=/srv/codex-web/config.json
CODEX_WEB_BACKUPS=/srv/codex-web/backups/snapshots
CODEX_WEB_IMAGE=codex-web-hub:COMMIT_SHA
CODEX_WEB_REVISION=COMMIT_SHA
CODEX_WEB_UID=1000
CODEX_WEB_GID=1000
```

Create the destination as the same UID/GID, mode 0700. Use the actual service account IDs and tagged image. The default service includes the non-secret config; take the separate optional credential snapshot after installation and whenever credentials change.

```bash
systemctl --user daemon-reload
systemctl --user start codex-web-backup.service
systemctl --user enable --now codex-web-backup.timer
systemctl --user list-timers codex-web-backup.timer
```

The timer runs daily at 03:30 in the server timezone with up to 10 minutes jitter and catches up after downtime. Ensure the service account's user manager is available at boot (for example systemd linger). On each deployment, update the pinned image/revision in backup.env and run one manual service check.

The owner-selected retention is **three completed copies per backup stream**.
The daily service passes `--keep 3`. The engine updater separately prunes its
`backups/before-team-engine-*` checkpoints after a healthy release is installed.
It uses recorded verification and admission metadata for this exact installation;
ordinary daily snapshots, special archives and unfinished checkpoints are separate.
Cleanup failures are recorded in `checkpoint-retention.json` and never roll back
the working Hub. Creation still verifies backup contents before admitting a release.

For installations using older updater checkouts, install the fallback timer:

```bash
mkdir -p ~/.local/lib/codex-web ~/.config/systemd/user
install -m 600 ops/linux/checkpoint_retention.py ~/.local/lib/codex-web/
install -m 644 ops/linux/codex-web-checkpoint-retention.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now codex-web-checkpoint-retention.timer
```

The fallback runs after boot and hourly. It shares the deployment lock and defers
quietly while an update is using it. Inspect its exact deletion candidates without
changing files using `python3 ops/linux/checkpoint_retention.py --state /srv/codex-web`;
`--apply` enables deletion. Only the fixed direct checkpoint children are eligible.

On 2026-10-01, the owner's installation had 86 pre-upgrade checkpoints and 441 GiB
in `backups` overall. The approved initial cleanup removed 81 old admitted copies
(387 GiB), retaining the latest three whose full checksums and databases were
verified again. Old migration backups and test directories inside `data` also
inflate each new checkpoint; correcting their lifecycle is separate from deleting
these approved obsolete copies.

## Doctor

```bash
node apps/hub/dist/doctor.js --config /srv/codex-web/config.json
node apps/hub/dist/doctor.js --config /srv/codex-web/config.json --json --revision COMMIT_SHA
```

Use --offline to skip network/executable probes; --public adds the configured public HTTPS health check. Exit 1 means an error was found, while warnings such as unrestricted project roots remain explicit.

The report checks Hub HTTP, SQLite schema/usage, private-path access, disk space, SSH/host-key/auth, Codex executable/version/login, Companion stdio, read-only model/project/planning capabilities, guacd and Remote TCP/secret presence. It does not create/resume/send a conversation, capture a desktop or modify the running Hub database. Windows probes start and close their own diagnostic App Server only.

Machine labels are anonymous indexes. Reports omit configured Windows paths, hostnames, account names, project names, tokens, prompts and raw RPC/SSH errors. The canonical public origin and numeric versions/counts are included. Human and JSON forms use the same normalized checks; no telemetry is sent.

A successful metadata probe is not proof of the full turn contract. Codex 0.153.4 is the exercised Windows version; other versions receive a verification warning. The native compatibility gate is implemented; per-machine allowed project roots remain issue #6.


## Owner server postchecks

For a direct owner server, `upgrade-engine.py` keeps the raw `doctor --public`
diagnostic and adds host checks in [owner_server_checks.py](../ops/linux/owner_server_checks.py).
The deployment record stores the Doctor verdict, explicit warnings, disconnected
computer indexes and the private gateway result separately. The ordinary Doctor
continues to report unreachable machines. The checks run after public admission.
They grant no exception to the idle, backup, binding or admission checks.

- The engine uses the host network. The owner desktop name exists in guacd's
  private network. A short-lived read-only container in that network must receive
  an RFB greeting from the exact configured desktop. It receives no password,
  user input, bind mounts or screenshot. Never publish a VNC port to satisfy a
  diagnostic. The server's SSH, Codex, account, models and desktop secret checks
  must also succeed.
- An existing, unchanged computer may be offline. Both its SSH and display probes
  must have failed with transport errors. The direct route must resolve to the
  same numeric host on two distinct ports. Both connections must independently
  report host or network unreachable, or host down. A timeout, refused connection,
  key or login error, changed target or unresolved active turn prevents acceptance.
- Preserve an initial failure after admission. Check the current release pointer,
  container identities, actual shell and file access, original account binding and
  public version before completing postchecks under the deployment and GPT host
  locks. New team checkpoints retain measured timings in `gateway-ready.json`
  after publication. This file does not certify completion or authorize rollback.
  Never rerun first activation or restore over accepted writes.

## Password change, logout and local recovery

Codex and GPT Settings share the same account controls. **Change password** asks for the current and new passwords; the new password retains the enrollment policy (at least 12 characters, Argon2id). It revokes every old session and gives the initiating browser a fresh cookie and CSRF token. **Sign out all devices** revokes all sessions including the initiating browser. Neither action stops native Codex work, queued prompts or durable GPT sends.

For a forgotten password, log into the Hub host as its service owner and create a private one-use link using the matching application version and the existing database:

```bash
node apps/hub/dist/maintenance.js recovery \
  --config /srv/codex-web/config.json \
  --output /srv/codex-web/private-recovery/link.txt
```

Use a new absolute output filename. The directory must be private (0700), without symlinks; the tool creates it if absent and creates the file exclusively with mode 0600. For a container installation run the same command from the matching Hub image (its entry file is `dist/maintenance.js`), with the existing database mounted writable and the private output directory mounted; no network access is needed for issuance. Do not run first enrollment again or delete the database.

The command prints only the output path and expiry time. Read the link from that private file and open it in the normal browser. The token is in a URL fragment, so it does not enter normal HTTP access logs. Issuing a link requires local filesystem access; the website has no API to issue one. Browser redemption accepts only the issued secret with the configured Origin. The form sets a new password and logs that browser in, revoking previous sessions and clearing the fragment.

Links expire after 15 minutes; only the latest link works. Redemption is atomic and single-use. Changing the password or signing out all devices also invalidates outstanding links. Remove the private link file after use. No email, phone, recovery question or fixed backup password is involved.

Session revocation closes navigation/chat streams, Windows Remote and the separate GPT connection page. The GPT gateway maintains an authenticated Hub watch and closes its Remote connection on revocation, Hub disconnect or heartbeat loss. Deploy the matching Hub first, then restart only the optional `codex-web-gpt-login.service` gateway; the persistent ChatGPT browser and active model jobs do not need a restart.

Recovery leaves native IDs, history, files and settings intact. Snapshot restoration always invalidates recovery links as well as sessions, preventing an older snapshot from bringing a consumed link back to life.

Storage quotas and conservative weekly compaction: [Storage](STORAGE.md).

## Engine updates after Team activation

For the original owner's direct server connection, see the [server workspace runbook](OWNER_SERVER.md). Its first activation reuses the existing host device and the bound ChatGPT login.

`ops/linux/upgrade-engine.py` now supports an already-enabled Team. This is host tooling, not a new browser endpoint. Keep `engine_checkpoint.py` beside it in the exact verified release checkout. The proof additionally requires `teamCheckpoint`, `teamRollback`, `teamUpgradeAdmission` and `codexContinuityPreflight`; `--check` validates configuration/revisions and reads all-user activity without stopping services. First-owner activation keeps its separate, tested migration path.

The updater first prepares file copies and the restore rehearsal while the gateway and engine remain online, holding the deployment and GPT host locks. This preparation has no valid checkpoint manifest and cannot be restored. After the existing all-user/terminal reservation confirms admission, the updater closes the gateway and stops the engine. It re-enumerates files, reconciles changed/added/deleted paths and takes fresh SQLite backups including committed WAL. A preparation failure leaves the running pair untouched; a final snapshot failure restarts the original pair.

The resulting cold checkpoint contains Hub `data/`: registry, initialized personal databases, private uploads/results, shared assets and other managed files, together with exact configuration, deployment revision pair and current web pointer. Every initialized namespace, including disabled members, must exist; shared projects must retain one matching owner. Sources and copies are checksummed, SQLite integrity/foreign keys checked, and the exact restore copy rehearsed before the candidate starts. Only hashes verified in this updater process can be reused, and only while device/inode/mode/link count/size/mtime/ctime remain identical. Independent verification and rollback always read the files again. SQLite shared-memory indexes are rebuilt. Checkpoints are private; after a verified release the updater retains the latest three completed checkpoints. The deployment receipt records `preparationMs` and `downtimeMs` separately; downtime includes service stop through the new gateway's healthy state.

SQLite integrity/foreign-key results also reuse only in-memory evidence in the same updater process. The fingerprint includes the main database, WAL and rollback journal (device/inode/mode/link count/size/mtime/ctime); any change requires a new scan. Account, ownership and native identity queries are always executed again. The independent restore starts with fresh checksum and database checks. The rehearsed copy still has to match every validated checkpoint byte; it does not rescan identical database bytes with SQLite a second time.

The receipt's `stages` records service stop, checkpoint, candidate start, admission and web start times. Checkpoint detail separates source validation, file sync, SQLite copy, manifest, saved database validation and restore rehearsal. These are measured phases, not a promise of a fixed update duration.

The common engine identity read allows 30 seconds for gateway startup, web
publication and owner migration admission. A healthy cold engine can still be
loading history after the health route answers; the former three-second timeout
was too short for these startup callers. Publication still checks schema/protocol
and the same engine instance before moving the pointer. This adds no polling or
automatic restart.


Diagnostic database opens must not reset execution state: `Store` construction opens/migrates storage, while `Sessions` explicitly calls `recoverRuntimeState()` when starting the execution owner. Inspecting the live database must not construct another `Sessions` instance. Prefer read-only SQLite for direct observations. Verify automatic recovery after deployment without calling the thread's manual Check action first.

Running GPT profiles under each user's `gpt/` mount are deliberately excluded. Their original directories/inodes and the host lock remain in place through rollback; the original owner's separate GPT profile, native Windows credentials/history/repositories, SSH keys and external services are not replaced. Use the separate stopped-profile backup workflow for disaster recovery or profile relocation. This engine checkpoint is for the same installation and paths, not a portable complete-machine backup.

Before public admission, verify all saved Team access/content/binding columns, the original-owner mapping, private schema tables/passwords/native thread IDs and the unchanged configuration. New schema columns are allowed; lost access tables, changed account/profile bindings or changed ownership fail closed. The original schema, all private data and failed candidate writes remain recoverable. Do not weaken this check to make an unexplained migration pass; an intentional data transformation needs an explicit version-specific migration/rehearsal.

On a failure **before** public admission, stop the candidate and restore every managed namespace and the exact previous engine/web pair. Failed data is moved into a private `engine-failed-*` directory with a restore journal, never deleted. A restore interrupted by a host/storage failure leaves the service closed and the checkpoint/journal available for host recovery; inspect and complete it before restarting. Automatic restore preserves sessions and unknown receipts exactly because no replacement gateway has admitted new work. This differs from disaster recovery, which revokes sessions and blocks native replay.

Immediately before the candidate gateway starts, the updater persists `admitted.json`. After this boundary an error requires forward repair: the rollback helper refuses to overwrite storage, even if a later health/Doctor check fails. Never remove this marker merely to force an old database over newer user writes. Engine/schema updates still wait for active or unknown Codex/GPT work; this change does not turn a live task into an idle one.

Verification: `node --test tests/owner-team-upgrade.test.mjs tests/team-engine-upgrade.test.mjs`, plus the existing Team isolation, profile-backup and engine-socket tests on Linux. The Python fault suite exercises three account states, exact rollback, private/shared files, WAL, missing/corrupt namespaces, wrong bindings/native identities, protected profile inodes, the final activity reservation and pre-/post-admission failures. No native account is connected by these fixtures.

### Owner HDD incremental policy (9 November 2026)

This installation starts fresh backups on `/mnt/batocera-share/abyssdeck-backup`;
old SSD copies are not migrated. `backup-storage.json` in the private state root
binds that directory to the mounted HDD UUID. Absence, a different mount, links
or unsuitable ownership fail closed; backup never falls back to the SSD.

`ops/linux/backup_storage.py` wraps the existing authenticated Team snapshot
writer for the daily job and the existing weekly storage-maintenance job.
Staging, restore checks, cache and restic temporary files live on the HDD.
The installed engine image is resolved at execution time. The deployment lock
prevents overlap; busy updates defer backup without stopping live work.

One restic repository deduplicates content across backups. After a successful
backup, repository check and byte-verified manifest restore, retain the latest
snapshot per daily/engine stream. Failed verification retains the preceding
snapshot and its staging. Engine checkpoints also use the HDD and retain one
current complete checkpoint for direct rollback; the existing sealed database,
Team isolation, restore rehearsal and native idle admission checks still apply.
The active SSD checkpoint from the already running update is an exception until
that update's post-install identity checks complete, then it is removed.

The repository password is kept in `repository-password` beside the repository,
inside the private `0700` HDD directory (`0600` password file). It survives loss
of the system disk; confidentiality relies on that private filesystem access.
To recover, set `RESTIC_REPOSITORY`, `RESTIC_PASSWORD_FILE`, `RESTIC_CACHE_DIR`
and `TMPDIR` to the corresponding HDD locations, list snapshots with `restic
snapshots`, and restore into a new private HDD directory. Verify the restored
Team snapshot with its matching image's `dist/maintenance.js verify`; engine
checkpoints use `engine_checkpoint.verify`. Restoration does not grant permission
to overwrite live state or replay uncertain sends. This backs up Hub data, not
project source trees or native profiles on execution PCs, and does not replace
the separate workspace-disk backup stream.
