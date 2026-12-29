# Build from a staging directory containing only these desktop files and the
# shared Linux MCP modules. No server profile, secrets or Docker socket.
FROM debian:bookworm-slim@sha256:96e378d7e6531ac9a15ad505478fcc2e69f371b10f5cdf87857c4b8188404716
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates dbus-x11 fonts-dejavu fonts-noto-color-emoji fonts-liberation chromium \
    xfce4-settings xfce4-panel xfwm4 xfdesktop4 xfce4-terminal mousepad thunar \
    adwaita-icon-theme elementary-xfce-icon-theme xdg-utils xauth x11-xkb-utils x11-utils \
    x11vnc xvfb xdotool wmctrl procps python3-gi python3-cairo python3-gi-cairo \
    gir1.2-gtk-3.0 python3-pil python3-xlib \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 desktop && useradd --uid 1000 --gid 1000 --no-create-home desktop \
    && install -d -m 700 -o 1000 -g 1000 /home/desktop /run/user/1000
COPY --chmod=0644 ops/linux/desktop/desktop_input.py ops/linux/desktop/common.py ops/linux/desktop/mcp.py ops/linux/desktop/page.js /opt/desktop/
COPY --chmod=0644 ops/linux/owner-server/desktop/*.py /opt/desktop/
COPY --chmod=0755 ops/linux/owner-server/desktop/session.sh /opt/desktop/
RUN chmod 755 /opt/desktop /opt/desktop/session.sh
ENV HOME=/home/desktop DISPLAY=:91 XDG_RUNTIME_DIR=/run/user/1000 XDG_CURRENT_DESKTOP=XFCE \
    DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus XAUTHORITY=/run/user/1000/authority \
    NO_AT_BRIDGE=1 LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1
USER 1000:1000
WORKDIR /home/desktop
RUN test -x /opt/desktop/session.sh && test -r /opt/desktop/mcp.py && test -f /etc/xdg/xfce4/panel/default.xml
ENTRYPOINT ["/opt/desktop/session.sh"]
