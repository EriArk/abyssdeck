#!/bin/bash
# Install for the signed-in owner on elementary OS. Never restart a session.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base="$HOME/.local/share/abyssdeck/desktop"
units="$HOME/.config/systemd/user"
test "$(id -u)" -ne 0
test ! -L "$base"
install -d -m 700 "$base"
mkdir -p "$units"
export GI_TYPELIB_PATH="$base/lib/girepository-1.0"
export GST_PLUGIN_PATH="$base/lib/gstreamer-1.0"
for element in pipewiresrc videoconvert pngenc fdsink fakesink; do
    gst-inspect-1.0 "$element" >/dev/null
done
/usr/bin/python3 -B -c 'import dbus, gi, cairo, tomllib, PIL.Image
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import WebKit2, Gtk'
install -m 600 desktop_input.py desktop_session.py common.py mcp.py desktop.py browser.py monitor.py page.js "$base/"
install -m 600 abyssdeck-{browser,monitor}.service "$units/"
bash install-wayland-order.sh
systemctl --user daemon-reload
/usr/bin/python3 -B register.py
systemctl --user enable --now abyssdeck-monitor.service
systemctl --user is-active abyssdeck-monitor.service
