#!/bin/bash
# First, explicit server desktop installation. Preserve existing remotes and live desktops.
set -euo pipefail
umask 077
test "$#" -eq 1
cd "$(dirname "$0")"
dest="$HOME/.local/share/abyssdeck/server"
test ! -L "$dest"
test "$(id -u):$(id -g)" = 1000:1000
test "$(loginctl show-user "$USER" -p Linger --value)" = yes
exec 9>>"$HOME/services/codex-web/send-handoff-deploy.lock"
flock -n 9
if systemctl --user is-active --quiet abyssdeck-server-desktop.service ||
    docker container inspect abyssdeck-owner-desktop >/dev/null 2>&1; then
  echo 'A desktop already exists. No changes made.'
  exit 1
fi
python3 -B "$dest/storage.py" check >/dev/null
install -m 600 desktop_host.py "$dest/"
install -m 600 ../../gpt-native/seccomp.json "$dest/desktop-seccomp.json"
install -m 600 abyssdeck-server-desktop.service "$HOME/.config/systemd/user/"
python3 -B "$dest/desktop_host.py" prepare --tag "$1"
systemctl --user daemon-reload
systemctl --user enable --now abyssdeck-server-desktop.service
for i in {1..100}; do
    if docker exec abyssdeck-owner-desktop test -f /run/user/1000/session-ready >/dev/null 2>&1; then
        break
    fi
    sleep .2
done
python3 -B "$dest/desktop_host.py" check
