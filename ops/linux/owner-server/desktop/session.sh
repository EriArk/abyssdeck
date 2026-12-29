#!/bin/bash
set -euo pipefail
umask 077
cd "$HOME"
test -d "$HOME/Projects"
test -r /run/vnc-access
test "$(id -u)" = 1000
mkdir -p Desktop .config/xfce4/xfconf/xfce-perchannel-xml
if ! test -e "$HOME/Desktop/Projects"; then ln -s "$HOME/Projects" "$HOME/Desktop/Projects"; fi
panel=.config/xfce4/xfconf/xfce-perchannel-xml/xfce4-panel.xml
if ! test -f "$panel"; then cp /etc/xdg/xfce4/panel/default.xml "$panel"; fi
touch "$XAUTHORITY"
python3 -c 'import secrets; print("add :91 .", secrets.token_hex(16))' | xauth -q
Xvfb "$DISPLAY" -screen 0 1600x900x24 -nolisten tcp -auth "$XAUTHORITY" -noreset &
xserver=$!
for n in {1..100}; do if xdpyinfo >/dev/null 2>&1; then break; fi; sleep .1; done
xdpyinfo >/dev/null
dbus-daemon --session --address="$DBUS_SESSION_BUS_ADDRESS" --fork
xfsettingsd --no-daemon &
xfwm4 --compositor=off &
manager=$!
for n in {1..80}; do if wmctrl -m >/dev/null 2>&1; then break; fi; sleep .1; done
wmctrl -m >/dev/null
setxkbmap -layout us,ru -option grp:alt_shift_toggle
if ! test -e .config/abyssdeck-layout; then
  xfconf-query -c xsettings -p /Net/ThemeName -n -t string -s Adwaita-dark
  xfconf-query -c xsettings -p /Net/IconThemeName -n -t string -s elementary-xfce
  xfconf-query -c xfwm4 -p /general/workspace_count -n -t int -s 2
  touch .config/abyssdeck-layout
fi
xfdesktop &
xfce4-panel &
# Only the remote desktop gateway shares this connection. Never publish 5900.
getent hosts codex-web-guacd >/dev/null
x11vnc -display "$DISPLAY" -auth "$XAUTHORITY" -rfbport 5900 -forever -shared \
  -allow codex-web-guacd -passwdfile /run/vnc-access -no6 -nosel -noxdamage -quiet &
vnc=$!
touch "$XDG_RUNTIME_DIR/session-ready"
wait -n "$xserver" "$manager" "$vnc"
exit 1
