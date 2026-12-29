"""Check the whole Guacamole handshake and both MCPs on an empty test display."""

from pathlib import Path
import re
import socket
import subprocess
import sys
import time


def send(conn, *parts):
    conn.sendall((",".join(str(len(p)) + "." + p for p in parts) + ";").encode())


def receive(stream):
    parts = []
    while True:
        number = b""
        while True:
            ch = stream.read(1)
            if ch == b".":
                break
            if not ch or not ch.isdigit() or len(number) > 8:
                raise RuntimeError("Gateway handshake unavailable")
            number += ch
        parts.append(stream.read(int(number)).decode())
        if stream.read(1) == b";":
            return parts


def gateway(name, key):
    params = dict(
        hostname=name, port="5900", password=key.read_text().strip(), cursor="local", autoretry="0"
    )
    params.update(
        {
            "disable-copy": "true",
            "disable-paste": "true",
            "color-depth": "24",
            "quality-level": "6",
            "compress-level": "6",
        }
    )
    with socket.create_connection(("127.0.0.1", 4822), timeout=15) as conn, conn.makefile(
        "rb"
    ) as stream:
        send(conn, "select", "vnc")
        args = receive(stream)
        assert args[0] == "args"
        send(conn, "size", "844", "390", "96")
        for v in ["audio", "video"]:
            send(conn, v)
        send(conn, "image", "image/png", "image/jpeg")
        send(conn, "name", "AbyssDeck")
        send(
            conn,
            "connect",
            *["VERSION_1_5_0" if x.startswith("VERSION_") else params.get(x, "") for x in args[1:]],
        )
        floor = time.monotonic() + 20
        ready = pixels = size = False
        while time.monotonic() < floor:
            fields = receive(stream)
            if fields[0] == "error":
                raise RuntimeError("Gateway did not accept private display")
            if fields[0] == "ready":
                ready = True
            if fields[0] == "size" and fields[1:4] == ["0", "1600", "900"]:
                size = True
            if fields[0] == "blob" and len(fields[-1]) > 100:
                pixels = True
            if fields[0] == "sync":
                send(conn, *fields)
            if ready and size and pixels:
                send(conn, "disconnect")
                print("Guacamole VNC ready, 1600 by 900, pixels received", flush=True)
                return
        raise RuntimeError("Missing image")


if __name__ == "__main__":
    identity, name, key = sys.argv[1:]
    assert re.fullmatch("[a-f0-9]{64}", identity) and re.fullmatch(
        "abyssdeck-owner-desktop-qa-[a-f0-9]{8}", name
    )
    assert (
        subprocess.check_output(
            ["docker", "inspect", identity, "--format", "{{.Name}}"], text=True
        ).strip()
        == "/" + name
    )
    gateway(name, Path(key))
    script = (
        Path(__file__)
        .with_name("linux-desktop-installed.py")
        .read_text()
        .replace('Path.home() / ".local/share/abyssdeck/desktop"', 'Path("/opt/desktop")')
    )
    run = ["docker", "exec", "-i", identity, "python3", "-B", "-u","-"]
    subprocess.run(run,input=script,text=True,check=True,timeout=85)
