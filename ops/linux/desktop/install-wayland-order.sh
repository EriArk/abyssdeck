#!/bin/bash
# Only order existing units. Keep their enablement, access rules and sessions.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
units="$HOME/.config/systemd/user"
for unit in abyssdeck-monitor abyssdeck-rdp abyssdeck-rdp-hub; do
    [[ -f "$units/$unit.service" ]] || continue
    install -D -m 600 wayland-ready.conf "$units/$unit.service.d/50-abyssdeck-wayland.conf"
done
