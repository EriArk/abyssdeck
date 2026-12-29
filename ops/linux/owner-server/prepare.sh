#!/bin/bash
# Run only on the owner's server. Does not change the Hub, the account or a live writer.
set -euo pipefail
umask 077
test "$(id -u)" -ne 0
test "$#" -eq 2 || { echo 'usage: bash prepare.sh MOUNT UUID'; exit 2; }
cd "$(dirname "$0")"
dest="$HOME/.local/share/abyssdeck/server"
test ! -L "$dest"
test -d "$HOME/codex-web-native-lab/state/.codex"
test "$(loginctl show-user "$USER" -p Linger --value)" = yes
if systemctl --user is-active --quiet abyssdeck-server-codex.service; then
    echo 'Already running. No changes made.'
    exit 1
fi
mkdir -p "$HOME/.config/systemd/user" "$dest"
mkdir -p "$dest/state"
install -m 600 storage.py login.py serve.py ../codex-socket-bridge.mjs "$dest/"
python3 -B "$dest/storage.py" init --mount "$1" --uuid "$2"
npm install --prefix "$dest" --no-fund --no-audit --ignore-scripts --save-exact @openai/codex@0.180.0 ws@8.21.3
"$dest/node_modules/.bin/codex" --version | grep -Fx 'codex-cli 0.180.0'
install -m 600 abyssdeck-server-codex.service "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable --now abyssdeck-server-codex.service
systemctl --user is-active abyssdeck-server-codex.service
