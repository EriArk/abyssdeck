"""Explicit smoke test for an installed, unlocked elementary OS desktop. Uses two QA windows."""

import http.server
import json
from pathlib import Path
import secrets
import subprocess
import threading
import time
from contextlib import contextmanager


class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(
            b"""<title>AbyssDeck QA</title>
        <body><input type=text placeholder="Test">
        <button onclick="this.innerText=document.querySelector('input').value">Test click</button>
        <input type=password value="qa-secret"></body>"""
        )

    def log_message(self, *args):
        pass


@contextmanager
def client(channel):
    root = Path.home() / ".local/share/abyssdeck/desktop"
    with subprocess.Popen(
        ["/usr/bin/python3", "-B", root / "mcp.py", channel],
        stdout=subprocess.PIPE,
        stdin=subprocess.PIPE,
        text=True,
    ) as child:

        def call(name, **args):
            request = dict(
                jsonrpc="2.0", method="tools/call", id=1, params=dict(name=name, arguments=args)
            )
            print(json.dumps(request), file=child.stdin, flush=True)
            result = json.loads(child.stdout.readline())["result"]
            if result.get("isError"):
                raise RuntimeError(result["content"][0]["text"])
            if name == "observe":
                image = result["content"][1]
                assert image["mimeType"] == "image/jpeg" and len(image["data"]) > 500
            return json.loads(result["content"][0]["text"])

        try:
            yield call
        finally:
            child.stdin.close()


def refused(call, reason, **args):
    try:
        call("act", **args)
    except RuntimeError as error:
        assert reason in str(error), error
    else:
        raise AssertionError("Expected a refusal")


def browser(call):
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        tab = call("open", url=f"http://127.0.0.1:{server.server_port}/")["tab"]

        def observe():
            info = call("observe", tab=tab)
            assert info["title"] == "AbyssDeck QA" and "qa-secret" not in str(info)
            return info

        try:
            for _ in range(40):
                if any(
                    t["tab"] == tab and not t["loading"] and t["title"] == "AbyssDeck QA"
                    for t in call("tabs")["tabs"]
                ):
                    break
                time.sleep(0.3)
            proof = observe()["observation"]
            call("act", tab=tab, observation=proof, action="fill", element=0, text="Привет QA")
            refused(call, "used observation", tab=tab, observation=proof, action="click", element=1)
            refused(
                call,
                "manual",
                tab=tab,
                observation=observe()["observation"],
                action="fill",
                element=2,
                text="forbidden",
            )
            call("act", tab=tab, observation=observe()["observation"], action="click", element=1)
            assert "Привет QA" in observe()["text"]
        finally:
            server.shutdown()
            call("act", tab=tab, observation=observe()["observation"], action="close")
        assert all(t["tab"] != tab for t in call("tabs")["tabs"])
        print("Browser snapshot, Unicode, click, stale and password checks passed")


FIXTURE = """
import sys, gi
gi.require_version("Gtk","3.0")
from gi.repository import Gtk, GLib
windows = []
for i in ("A","B"):
    window = Gtk.Window(title=sys.argv[1]+i)
    window.set_default_size(480,320)
    entry = Gtk.Entry()
    entry.set_placeholder_text(sys.argv[1]+i)
    entry.connect("activate",lambda e:print(e.get_text()=="Test Ок",flush=True))
    window.add(entry)
    window.show_all()
    windows.append(window)
GLib.timeout_add_seconds(60,Gtk.main_quit)
Gtk.main()
"""


def desktop(call):
    import select

    title = "AbyssDeck QA " + secrets.token_hex(5)
    with subprocess.Popen(
        ["/usr/bin/python3", "-B", "-c", FIXTURE, title], stdout=subprocess.PIPE, text=True
    ) as app:
        try:
            for _ in range(30):
                windows = {w["title"]: w["id"] for w in call("windows")["windows"]}
                if all(title + i in windows for i in "AB"):
                    break
                time.sleep(0.2)

            def observe(i):
                target = windows[title + i]
                info = call("observe", window=target)
                assert info["window"]["id"] == target and info["window"]["title"] == title + i
                return info

            first = observe("A")
            observe("B")
            refused(
                call, "used observation", observation=first["observation"], action="move", x=5, y=5
            )
            frame = observe("A")
            call(
                "act",
                observation=frame["observation"],
                action="click",
                x=frame["width"] // 2,
                y=frame["height"] // 2,
            )
            call("act", observation=observe("A")["observation"], action="type", text="Test Ок")
            call("act", observation=observe("A")["observation"], action="key", key="Enter")
            assert (
                select.select([app.stdout], [], [], 3)[0]
                and app.stdout.readline().strip() == "True"
            )
            print("Two-window focus, target binding, click, mixed layouts and Enter passed")
        finally:
            app.terminate()


if __name__ == "__main__":
    with client("browser") as call:
        browser(call)
    with client("computer_use") as call:
        desktop(call)
