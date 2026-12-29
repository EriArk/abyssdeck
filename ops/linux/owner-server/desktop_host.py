"""Owner-only host launcher. Pins the image and mount identities for every start."""

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile
import time

from storage import ensure, private_folder, require

HOME = Path.home()
BASE = HOME / ".local/share/abyssdeck/server"
NAME = "abyssdeck-owner-desktop"
NETWORK = "codex-web_default"
KEY = "ABYSSDECK_OWNER_VNC"
SETTINGS = BASE / "desktop.json"
SECRET = BASE / "desktop.access"
ENV = HOME / "services/codex-web/remote.env"
POLICY = BASE / "desktop-seccomp.json"


def inspect(name):
    return json.loads(subprocess.check_output(["docker", "inspect", name]))[0]


def image_id(tag):
    require(re.fullmatch("abyssdeck-owner-desktop:26[.]1226-[a-z0-9-]{1,50}", tag), "DESKTOP_TAG")
    result = inspect(tag)
    require(
        result["Config"]["User"] == "1000:1000"
        and result["Config"]["Entrypoint"] == ["/opt/desktop/session.sh"],
        "DESKTOP_USER",
    )
    require(re.fullmatch("sha256:[a-f0-9]{64}", result["Id"]), "DESKTOP_IMAGE")
    return result["Id"]


def secret():
    for path in [ENV, SECRET]:
        if path.exists() or path.is_symlink():
            require(
                path.resolve(strict=True) == path
                and path.is_file()
                and path.stat().st_uid == os.getuid()
                and not path.stat().st_mode & 0o077,
                "PRIVATE_VNC_FILE",
            )
    old = ENV.read_text()
    values = [line for line in old.splitlines() if line.strip().startswith(KEY + "=")]
    if not SECRET.exists():
        require(not values, "VNC_ALREADY_CONFIGURED")
        with SECRET.open("x") as out:
            out.write(secrets.token_urlsafe(6) + "\n")
    code = SECRET.read_text().strip()
    require(re.fullmatch("[a-zA-Z0-9_-]{8}", code), "VNC_FORMAT")
    line = KEY + "=" + code
    require(not values or values == [line], "VNC_CONFLICT")
    if not values:
        # Retain existing entries byte for byte, without displaying their values.
        prior = ENV.read_bytes()
        require(prior.decode().splitlines() == old.splitlines(), "VNC_ENV_CHANGED")
        with tempfile.NamedTemporaryFile(dir=ENV.parent, delete=False) as tmp:
            os.fchmod(tmp.fileno(), 0o600)
            tmp.write(prior + (b"" if prior.endswith(b"\n") else b"\n") + line.encode() + b"\n")
            tmp.flush()
            os.fsync(tmp.fileno())
        require(ENV.read_bytes() == prior, "VNC_ENV_CHANGED")
        os.replace(tmp.name, ENV)


def command(name, image, root, key, policy):
    require(os.getuid() == 1000 and os.getgid() == 1000, "DESKTOP_UID")
    private_folder(root, False)
    private_folder(root / "Desktop", False)
    private_folder(root / "Projects", False)
    require(
        key.stat().st_uid == os.getuid()
        and key.resolve(strict=True) == key
        and not key.stat().st_mode & 0o077
        and key.is_file(),
        "PRIVATE_VNC_FILE",
    )
    require(policy.is_file() and policy.resolve(strict=True) == policy, "DESKTOP_POLICY")
    require(NETWORK in inspect("codex-web-guacd")["NetworkSettings"]["Networks"], "GATEWAY_NETWORK")
    return [
        "docker",
        "run",
        "--name",
        name,
        "--init",
        "--user",
        "1000:1000",
        "--network",
        NETWORK,
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges=true",
        "--security-opt",
        "seccomp=" + str(policy),
        "--read-only",
        "--pids-limit",
        "512",
        "--memory",
        "2304m",
        "--memory-swap",
        "2560m",
        "--cpus",
        "2",
        "--shm-size",
        "256m",
        "--tmpfs",
        "/tmp:size=256m,mode=1777",
        "--tmpfs",
        "/run/user/1000:size=32m,mode=0700,uid=1000,gid=1000",
        "--mount",
        f"type=bind,src={root}/Desktop,dst=/home/desktop",
        "--mount",
        f"type=bind,src={root}/Projects,dst=/home/desktop/Projects",
        "--mount",
        f"type=bind,src={key},dst=/run/vnc-access,readonly",
        image,
    ]


def installed():
    cfg = json.loads((BASE / "storage.json").read_text())
    root = ensure(Path(cfg["mount"]), cfg["uuid"])
    setting = json.loads(SETTINGS.read_text())
    identity = image_id(setting["tag"])
    require(setting["image"] == identity, "DESKTOP_IMAGE_CHANGED")
    return command(NAME, identity, root, SECRET, POLICY)


def ready(identity):
    for _ in range(45):
        if not inspect(identity)["State"]["Running"]:
            break
        check = subprocess.run(
            ["docker", "exec", identity, "test", "-f", "/run/user/1000/session-ready"],
            stderr=subprocess.DEVNULL,
        )
        if not check.returncode:
            time.sleep(1)
            return inspect(identity)["State"]["Running"]
        time.sleep(0.35)
    return False


def probe(tag, qa):
    image = image_id(tag)
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for name in ("Desktop", "Projects"):
            (root / name).mkdir(mode=0o700)
        key = root / "key"
        key.write_text(secrets.token_urlsafe(6) + "\n")
        name = NAME + "-qa-" + secrets.token_hex(4)
        args = command(name, image, root, key, Path.cwd() / "ops/gpt-native/seccomp.json")
        identity = subprocess.check_output(args[:2] + ["-d"] + args[2:], text=True).strip()
        require(re.fullmatch("[a-f0-9]{64}", identity), "DESKTOP_TEST_ID")
        try:
            require(ready(identity), "DESKTOP_NOT_READY")
            print("Private display ready", flush=True)
            if qa:
                subprocess.run(["python3", "-B", qa, identity, name, str(key)], check=True)
        except Exception:
            # This is an empty test desktop with no real data or account.
            logs = subprocess.run(
                ["docker", "logs", "--tail", "18", identity], text=True, capture_output=True
            )
            print((logs.stdout + logs.stderr).replace(key.read_text().strip(), "***")[:1700])
            raise
        finally:
            subprocess.run(["docker", "rm", "-f", identity], stdout=subprocess.DEVNULL, check=True)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["probe", "prepare", "run", "check"])
    parser.add_argument("--tag")
    parser.add_argument("--qa")
    args = parser.parse_args()
    if args.operation == "probe":
        probe(args.tag, args.qa)
    elif args.operation == "prepare":
        private_folder(BASE, False)
        config = dict(image=image_id(args.tag), tag=args.tag)
        if SETTINGS.exists():
            require(json.loads(SETTINGS.read_text()) == config, "EXISTING_DESKTOP")
        else:
            with SETTINGS.open("x") as out:
                json.dump(config, out)
        secret()
        installed()
    elif args.operation == "run":
        cmd = installed()
        os.execvp("docker", cmd[:2] + ["--rm"] + cmd[2:])
    else:
        cmd = installed()
        info = inspect(NAME)
        require(info["Image"] == cmd[-1] and info["State"]["Running"], "DESKTOP_UNAVAILABLE")
        require(
            not info["HostConfig"]["PortBindings"]
            and not info["HostConfig"]["Privileged"]
            and info["HostConfig"]["ReadonlyRootfs"]
            and info["HostConfig"]["CapDrop"] == ["ALL"]
            and set(info["NetworkSettings"]["Networks"]) == {NETWORK}
            and {m["Source"] for m in info["Mounts"] if m["Type"] == "bind"}
            == {c.split(",")[1][4:] for c in cmd if c.startswith("type=bind,src=")},
            "DESKTOP_ISOLATION",
        )
        require(ready(info["Id"]), "DESKTOP_NOT_READY")
        print("Private server desktop ready")
