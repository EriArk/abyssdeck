"""Checks for the physical, unlocked elementary OS session."""

import os
from pathlib import Path
import subprocess
from common import runtime, require

BASE = Path(__file__).resolve().parent


def environment():
    # Codex starts stdio servers with a minimal environment, including when
    # its lingering service originally started before graphical login.
    run = runtime().parent
    os.environ["XDG_RUNTIME_DIR"] = str(run)
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=" + str(run / "bus")
    conf = subprocess.check_output(
        ["systemctl", "--user", "show-environment"], text=True, timeout=5
    )
    for line in conf.splitlines():
        name, _, value = line.partition("=")
        if name in (
            "DISPLAY",
            "WAYLAND_DISPLAY",
            "XAUTHORITY",
            "XDG_SESSION_TYPE",
            "DBUS_SESSION_BUS_ADDRESS",
            "XDG_CURRENT_DESKTOP",
            "XDG_RUNTIME_DIR",
        ):
            os.environ[name] = value
    os.environ["GST_PLUGIN_PATH"] = str(BASE / "lib/gstreamer-1.0")


def unlocked():
    import dbus

    system = dbus.SystemBus()
    manager = dbus.Interface(
        system.get_object("org.freedesktop.login1", "/org/freedesktop/login1"),
        "org.freedesktop.login1.Manager",
    )
    sessions = [s for s in manager.ListSessions() if s[1] == os.getuid() and s[3] == "seat0"]
    require(len(sessions) == 1, "One local session required")
    props = dbus.Interface(
        system.get_object("org.freedesktop.login1", sessions[0][4]),
        "org.freedesktop.DBus.Properties",
    ).GetAll("org.freedesktop.login1.Session")
    require(
        props["Active"]
        and not props["LockedHint"]
        and props["Type"] == "wayland"
        and props["Class"] == "user"
        and not props["Remote"],
        "Unlock the local desktop first",
    )
    saver = dbus.SessionBus().get_object("org.gnome.ScreenSaver", "/org/gnome/ScreenSaver")
    require(not saver.GetActive(dbus_interface="org.gnome.ScreenSaver"), "Desktop locked")


def start_browser():
    subprocess.run(
        ["systemctl", "--user", "start", "abyssdeck-browser.service"],
        check=True,
        stdout=subprocess.DEVNULL,
        timeout=15,
    )
