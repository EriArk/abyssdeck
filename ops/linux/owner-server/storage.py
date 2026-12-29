"""Prepare only the designated private project tree on an existing mounted disk."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def private_folder(path, create):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    require(
        path.is_dir()
        and path.resolve(strict=True) == path
        and path.stat().st_uid == os.getuid()
        and not path.stat().st_mode & 0o077,
        "Expected a private, real directory owned by this user",
    )


def ensure(mount, uuid, create=False):
    require(
        mount.is_absolute()
        and mount != Path("/")
        and mount.resolve(strict=True) == mount
        and re.fullmatch(r"[a-fA-F0-9-]{16,64}", uuid),
        "Invalid storage mount",
    )
    mount.stat()
    found = subprocess.check_output(
        ["findmnt", "-nr", "--mountpoint", str(mount), "-o", "UUID"], text=True
    )
    require(set(found.split()) == {uuid}, "Wrong project filesystem")
    root = mount / "abyssdeck-server"
    private_folder(root, create)
    for child in [root / "Projects", root / "Projects" / "Workspace", root / "Desktop"]:
        private_folder(child, create)
        require(child.stat().st_dev == mount.stat().st_dev, "Unexpected nested mount")
    return root


def owner_profile(profile, state):
    for path in [profile, profile / ".codex", state]:
        private_folder(path, False)
    for path in [profile / ".codex" / "auth.json", profile / "native-adapter" / "binding.json"]:
        require(
            path.is_file()
            and path.resolve(strict=True) == path
            and path.stat().st_uid == os.getuid()
            and not path.stat().st_mode & 0o077,
            "Expected the existing private, bound owner profile",
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=["init", "check"])
    parser.add_argument("--mount", type=Path)
    parser.add_argument("--uuid")
    args = parser.parse_args()
    owner_profile(Path.home() / "codex-web-native-lab/state", Path(__file__).parent / "state")
    settings = Path(__file__).with_name("storage.json")
    if args.operation == "init":
        value = {"mount": str(args.mount), "uuid": args.uuid}
        if settings.exists():
            require(json.loads(settings.read_text()) == value, "Existing storage differs")
        root = ensure(args.mount, args.uuid, True)
        if not settings.exists():
            with settings.open("x") as stream:
                os.fchmod(stream.fileno(), 0o600)
                json.dump(value, stream)
    else:
        value = json.loads(settings.read_text())
        root = ensure(Path(value["mount"]), value["uuid"])
    print(root)


if __name__ == "__main__":
    main()
