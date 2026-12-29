"""Session checks for the private, unprivileged single-user X server.
Only installed in the read-only desktop image, never on a physical desktop.
"""

import os
from pathlib import Path
import subprocess
import sys
import time
from common import require, runtime, Refused


def environment():
    # The image sets its display, Xauthority and bus. Never inherit a host display.
    require(
        os.getuid() == 1000
        and os.environ.get("DISPLAY") == ":91"
        and os.environ.get("XAUTHORITY") == "/run/user/1000/authority"
        and os.environ.get("DBUS_SESSION_BUS_ADDRESS") == "unix:path=/run/user/1000/bus"
        and Path("/.dockerenv").is_file(),
        "Private server display required",
    )


def unlocked():
    environment()
    ready = runtime().parent / "session-ready"
    require(
        ready.is_file()
        and not ready.is_symlink()
        and ready.stat().st_uid == os.getuid()
        and not ready.stat().st_mode & 0o077,
        "Desktop unavailable",
    )
    # No greeter, host system bus, shared seat or screen locker in this image.
    # Also refuse if a lock/security UI was started manually.
    for f in Path("/proc").glob("[0-9]*/comm"):
        try:
            name = f.read_text().strip().lower()
        except (PermissionError, FileNotFoundError, ProcessLookupError):
            continue
        require(
            not any(
                w in name
                for w in ("saver", "locker", "screenlock", "pinentry", "polkit", "greeter")
            )
            and name not in ("xlock", "slock", "i3lock"),
            "Desktop locked or protected",
        )


def start_browser():
    unlocked()
    ready = runtime() / "browser.sock"
    if ready.is_socket():
        # Do not restart after an uncertain call. The browser owns its socket.
        return
    proc = subprocess.Popen(
        [sys.executable, "-B", "/opt/desktop/browser.py"],
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(100):
        if proc.poll() is not None:
            break
        if ready.is_socket():
            return
        time.sleep(0.05)
    raise Refused("Browser unavailable")
