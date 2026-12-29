"""Create a primary Wayland output only for an otherwise headless desktop."""

import os
import signal
import subprocess
import sys
import dbus
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
cast = "org.gnome.Mutter.ScreenCast"
config = "org.gnome.Mutter.DisplayConfig"
display = dbus.Interface(bus.get_object(config, "/org/gnome/Mutter/DisplayConfig"), config)
loop = GLib.MainLoop()
child = session = None


def stop(*_):
    loop.quit()


def stream_ready(node):
    global child
    child = subprocess.Popen(
        [
            "gst-launch-1.0",
            "-q",
            "pipewiresrc",
            "path=" + str(node),
            "!",
            "video/x-raw,width=2560,height=1440,max-framerate=30/1",
            "!",
            "fakesink",
            "sync=false",
        ]
    )


def ensure_monitor():
    global session
    try:
        if child and child.poll() is not None:
            stop()
        elif not session and not display.GetCurrentState()[2]:
            service = dbus.Interface(bus.get_object(cast, "/org/gnome/Mutter/ScreenCast"), cast)
            session = dbus.Interface(
                bus.get_object(cast, service.CreateSession({})), cast + ".Session"
            )
            stream = bus.get_object(
                cast, session.RecordVirtual({"is-platform": dbus.Boolean(True)})
            )
            stream.connect_to_signal(
                "PipeWireStreamAdded", stream_ready, dbus_interface=cast + ".Stream"
            )
            session.Start()
    except dbus.DBusException:
        stop()
    return True


GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGTERM, stop)
GLib.timeout_add_seconds(4, ensure_monitor)
ensure_monitor()
try:
    loop.run()
finally:
    if child and child.poll() is None:
        child.terminate()
        child.wait(timeout=5)
    if session:
        session.Stop()
