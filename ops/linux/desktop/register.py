"""Register private stdio servers for the current Codex user, preserving other config."""

import json
import os
from pathlib import Path
import tempfile
import time
import tomllib


def register(home):
    base = home / ".local/share/abyssdeck/desktop"
    script = base / "mcp.py"
    if not script.is_file() or base.stat().st_uid != os.getuid() or base.stat().st_mode & 0o077:
        raise ValueError("Private installation required")
    path = home / ".codex/config.toml"
    if path.is_symlink() or not path.is_file() or path.stat().st_uid != os.getuid():
        raise ValueError("Expected an existing, user-owned config")
    old = path.read_bytes()
    config = tomllib.loads(old.decode())
    new = old
    for key in ("browser", "computer_use"):
        name = "codexweb_" + key
        record = dict(
            command="/usr/bin/python3",
            args=["-B", str(script), key],
            enabled=True,
            startup_timeout_sec=12,
            tool_timeout_sec=60,
        )
        previous = config.get("mcp_servers", {}).get(name)
        if previous == record:
            continue
        if previous is not None:
            raise ValueError("Existing server conflict: " + name)
        block = "\n[mcp_servers." + name + "]\n"
        new += (block + "".join(f"{k} = {json.dumps(v)}\n" for k, v in record.items())).encode()
        config.setdefault("mcp_servers", {})[name] = record
    if new == old:
        return
    if tomllib.loads(new.decode()) != config:
        raise ValueError("Config validation failed")
    backup = base / ("before-" + str(time.time_ns()) + ".toml")
    with backup.open("xb") as f:
        os.fchmod(f.fileno(), 0o600)
        f.write(old)
        f.flush()
        os.fsync(f.fileno())
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(new)
        f.flush()
        os.fsync(f.fileno())
    if path.read_bytes() != old:
        Path(f.name).unlink()
        raise ValueError("Config changed during registration")
    os.replace(f.name, path)
    print("Config backup:", backup)


if __name__ == "__main__":
    register(Path.home())
