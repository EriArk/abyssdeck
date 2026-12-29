"""Check an official desktop package on an isolated copy of one stopped profile.

Called under the usual deployment and account locks, after beginManual and
docker stop. Keep the original directory in place (its adapter is bind-mounted
in the Hub). No live database is copied, and the test never submits a message.
"""

from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile

BUILD = "26.1218.51550"
CHECK = """
set -eu
umask 077
mkdir -p /data/run /data/logs
chmod 700 /data/run
Xvfb "$DISPLAY" -screen 0 1280x900x24 -nolisten tcp >/data/logs/test-screen.log 2>&1 &
attempt=0
until xdpyinfo >/dev/null 2>&1; do
 attempt=$((attempt+1))
 test "$attempt" -lt 80
 sleep .1
done
openbox >/data/logs/test-window-manager.log 2>&1 &
exec node /opt/native/adapter/check-compatibility.mjs --catalog
"""


def require(value, error):
    if not value:
        raise RuntimeError(error)


def regular_files(directory, names):
    # Preserve even broken browser symlinks as links; do not walk them or copy
    # sockets and pipes. The browser recreates transient objects on startup.
    return [
        n
        for n in names
        if not any(
            check((Path(directory) / n).lstat().st_mode)
            for check in (stat.S_ISDIR, stat.S_ISREG, stat.S_ISLNK)
        )
    ]


def copy_profile(profile, destination):
    require(not destination.exists() and not destination.is_symlink(), "EXISTING_BACKUP")
    shutil.copytree(profile, destination, symlinks=True, ignore=regular_files)
    require(
        destination.stat().st_mode & 0o077 == 0 and destination.stat().st_uid == os.getuid(),
        "UNSAFE_PROFILE_COPY",
    )


def manifest(folder):
    digest = hashlib.sha256()
    count = size = 0
    for item in sorted(folder.rglob("*")):
        mode = item.lstat().st_mode
        if stat.S_ISLNK(mode):
            contents = os.fsencode(os.readlink(item))
        elif stat.S_ISREG(mode):
            with item.open("rb") as stream:
                contents = hashlib.file_digest(stream, "sha256").digest()
            count += 1
            size += item.stat().st_size
        elif stat.S_ISDIR(mode):
            contents = b""
        else:
            continue
        digest.update(os.fsencode(item.relative_to(folder)) + b"\0")
        digest.update(str(mode).encode() + b"\0" + contents + b"\0")
    return dict(files=count, bytes=size, digest=digest.hexdigest())


def public_report(value):
    """Only return proof fields. Never forward native stdout, account or chat identifiers."""

    def number(v, maximum):
        return v if type(v) is int and 0 <= v <= maximum else 0

    def code(v):
        return v if isinstance(v, str) and re.fullmatch(r"NATIVE_[A-Z_]{1,80}", v) else None

    checks = value.get("checks", {})
    report = {
        "build": BUILD if value.get("build") == BUILD else None,
        "compatible": value.get("compatible") is True,
        "checks": {
            k: checks.get(k) is True for k in ("account", "actions", "completion", "prepared")
        },
        "models": number(value.get("models", {}).get("count"), 32),
        "catalog": number(value.get("catalog", {}).get("count"), 20),
        "history": [
            dict(
                nodes=number(h.get("nodes"), 10**7),
                current=h.get("current") is True,
                error=code(h.get("error")),
            )
            for h in value.get("history", [])[:3]
        ],
        "error": code(value.get("models", {}).get("error")) or code(value.get("error")),
    }
    return report


def accepted(report):
    return bool(
        report["build"] == BUILD
        and report["compatible"]
        and all(report["checks"].values())
        and report["models"]
        and report["catalog"]
        and report["history"]
        and not report["error"]
        and all(h["nodes"] and h["current"] and not h["error"] for h in report["history"])
    )


def storage(args):
    import backup_storage

    root = backup_storage.settings(args.state)
    require(root is not None, "BACKUP_STORAGE_NOT_CONFIGURED")
    target = root / ("native-" + args.name + "-" + args.revision)
    require(target.resolve() == target, "NATIVE_BACKUP_LINK")
    return target


def profile_available(profile, locks):
    # A host app-server may be using this same login. Never stop that writer
    # or copy an open profile. The exclusive lock also excludes a racing start.
    if profile != Path.home() / "codex-web-native-lab/state":
        return True
    folder = Path.home() / ".local/share/abyssdeck/server"
    if not folder.exists():
        return True
    require(
        folder.resolve(strict=True) == folder
        and folder.stat().st_uid == os.getuid()
        and not folder.stat().st_mode & 0o077,
        "UNSAFE_CLI_DIRECTORY",
    )
    lock = folder / "profile.use.lock"
    require(not lock.is_symlink(), "UNSAFE_CLI_LOCK")
    file = locks.enter_context(lock.open("a"))
    try:
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def preflight(args, old, profile, proof, inspect):
    require(not args.owner_recovery_reason and not args.completed_turn, "NORMAL_IDLE_ONLY")
    require(
        re.fullmatch(r"codex-web-gpt-native:26\.1218\.51550-[a-zA-Z0-9.-]+", args.image),
        "PACKAGE_IMAGE_REQUIRED",
    )
    require(
        old["HostConfig"].get("CapDrop") == ["ALL"]
        and any(x.startswith("seccomp=") for x in old["HostConfig"]["SecurityOpt"])
        and any(x.startswith("no-new-privileges") for x in old["HostConfig"]["SecurityOpt"]),
        "NATIVE_SANDBOX_REQUIRED",
    )
    require(
        profile.stat().st_uid == os.getuid()
        and not profile.stat().st_mode & 0o077
        and proof.stat().st_uid == os.getuid()
        and not proof.stat().st_mode & 0o077,
        "PRIVATE_COPY_REQUIRED",
    )
    target = storage(args)
    require(not target.exists(), "EXISTING_BACKUP")
    needed = sum(f.lstat().st_size for f in profile.rglob("*") if stat.S_ISREG(f.lstat().st_mode))
    require(
        shutil.disk_usage(target.parent).free > 2 * needed + 8 * 1024**3, "NATIVE_CHECKPOINT_SPACE"
    )
    version = subprocess.check_output(
        [
            "docker",
            "run",
            "--rm",
            "--network",
            "none",
            "--entrypoint",
            "dpkg-query",
            args.image,
            "-W",
            "-f=" + "$" + "{Version}",
            "chatgpt",
        ],
        text=True,
    )
    require(version == BUILD, "NATIVE_VERSION_MISMATCH")
    return inspect(args.image)["Id"]


@contextmanager
def ephemeral_client(command):
    created = subprocess.check_output(command, text=True).strip()
    require(re.fullmatch("[a-f0-9]{64}", created), "CANDIDATE_ID_REQUIRED")
    try:
        yield created
    finally:
        # Only our test instance, only by the ID returned on creation.
        subprocess.run(["docker", "rm", "-f", created], check=True, stdout=subprocess.DEVNULL)


def evaluate(args, old, profile, proof, image_id, inspect, clone_args):
    require(
        not inspect(args.name)["State"]["Running"] and inspect(args.image)["Id"] == image_id,
        "UNEXPECTED_NATIVE_RUNTIME",
    )
    target = storage(args)
    target.mkdir(mode=0o700, exist_ok=False)
    backup = target / "profile-before"
    copy_profile(profile, backup)
    expected = manifest(profile)
    require(expected == manifest(backup), "CHECKPOINT_MISMATCH")
    (target / "backup.json").write_text(json.dumps(expected))
    (proof / "backup.json").write_text(json.dumps(dict(**expected, location=str(target))))
    with tempfile.TemporaryDirectory(dir=target, prefix="read-only-check-") as folder:
        trial = Path(folder) / "data"
        copy_profile(backup, trial)
        command = clone_args(old, args.image, trial, proof)
        command[command.index("--name") + 1] = args.name + "-check-" + args.revision
        command[command.index("--restart") + 1] = "no"
        command = command[: command.index(args.image, command.index("--mount") + 2)]
        command += [
            "--entrypoint",
            "flock",
            image_id,
            "--nonblock",
            "--no-fork",
            "/data/runtime.lock",
            "dbus-run-session",
            "--",
            "sh",
            "-ec",
            CHECK,
        ]
        with ephemeral_client(command) as identity:
            candidate = inspect(identity)
            require(
                candidate["Image"] == image_id
                and len(candidate["Mounts"]) == 1
                and candidate["Mounts"][0]["Source"] == str(trial),
                "CANDIDATE_MOUNT_MISMATCH",
            )
            result = subprocess.run(
                ["docker", "start", "-a", identity], capture_output=True, text=True
            )
            records = [v for v in result.stdout.splitlines() if v.startswith('{"compatible":')]
            require(len(records) == 1, "NATIVE_CHECK_UNAVAILABLE")
            report = public_report(json.loads(records[0]))
            (proof / "candidate.json").write_text(json.dumps(report))
            print(json.dumps(report), flush=True)
            require(result.returncode == 0 and accepted(report), "NATIVE_PACKAGE_INCOMPATIBLE")
    require(
        not inspect(args.name)["State"]["Running"] and inspect(args.image)["Id"] == image_id,
        "NATIVE_CHANGED_AFTER_TEST",
    )
    require(manifest(profile) == expected, "NATIVE_PROFILE_CHANGED_DURING_CHECK")
