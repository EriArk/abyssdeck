"""Visible private Chromium profile with a child-only debugging pipe.

The Unix socket accepts the four validated browser operations. Neither
protocol methods nor scripts come from callers, browser content or files in
Projects. Only HTTP(S) tabs from this dedicated profile are addressable.
"""

from contextlib import suppress
import fcntl
import json
import os
from pathlib import Path
import secrets
import select
import socket
import struct
import time
from urllib.parse import urlsplit

from common import (
    browser_tools,
    validate,
    runtime,
    Observations,
    Refused,
    require,
    unlocked,
    safe_url,
)

PAGE = Path(__file__).with_name("page.js").read_text()
PROFILE = Path.home() / ".local/share/abyssdeck/browser"


class Pipe:
    def __init__(self):
        PROFILE.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(
            PROFILE.resolve(strict=True) == PROFILE
            and PROFILE.stat().st_uid == os.getuid()
            and not PROFILE.stat().st_mode & 0o077,
            "Private profile required",
        )
        incoming, self.write = os.pipe()
        self.read, outgoing = os.pipe()
        # Keep both ends clear of the child's reserved pipe descriptors.
        rx = fcntl.fcntl(incoming, fcntl.F_DUPFD_CLOEXEC, 10)
        tx = fcntl.fcntl(outgoing, fcntl.F_DUPFD_CLOEXEC, 10)
        try:
            argv = [
                "/usr/bin/chromium",
                "--remote-debugging-pipe",
                "--user-data-dir=" + str(PROFILE),
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-sync",
                "--disable-gpu",
                "--disable-background-networking",
                "--disable-extensions",
                "--disable-session-crashed-bubble",
                "--window-size=1200,760",
                "about:blank",
            ]
            self.pid = os.posix_spawn(
                argv[0],
                argv,
                os.environ,
                file_actions=[(os.POSIX_SPAWN_DUP2, rx, 3), (os.POSIX_SPAWN_DUP2, tx, 4)],
            )
        finally:
            for fd in (incoming, outgoing, rx, tx):
                os.close(fd)
        self.seq = 0
        self.buffer = b""
        self.call("Browser.setDownloadBehavior", {"behavior": "deny"})
        self.sessions = {}
        self.proofs = {}

    def call(self, method, params=None, session=None):
        self.seq += 1
        data = dict(id=self.seq, method=method, params=params or {})
        if session:
            data["sessionId"] = session
        packet = json.dumps(data).encode() + b"\0"
        while packet:
            packet = packet[os.write(self.write, packet) :]
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            while b"\0" not in self.buffer:
                if not select.select([self.read], [], [], max(0, deadline - time.monotonic()))[0]:
                    raise Refused("Browser busy")
                chunk = os.read(self.read, 65536)
                if not chunk or len(self.buffer) > 16000000:
                    raise EOFError
                self.buffer += chunk
            raw, self.buffer = self.buffer.split(b"\0", 1)
            result = json.loads(raw)
            if result.get("id") == self.seq:
                require("result" in result, "Page changed or unavailable")
                return result["result"]
        raise Refused("Browser busy")

    def pages(self):
        infos = self.call("Target.getTargets")["targetInfos"]
        pages = {p["targetId"]: p for p in infos if p["type"] == "page" and safe_url(p["url"])}
        for stale in set(self.sessions) - pages.keys():
            self.sessions.pop(stale, None)
            self.proofs.pop(stale, None)
        return pages

    def info(self, tab, p):
        u = urlsplit(p["url"])
        return dict(
            tab=tab,
            title=p["title"][:150],
            origin=u.scheme + "://" + u.netloc,
            loading=not bool(p["title"]),
        )

    def session(self, tab):
        if tab not in self.sessions:
            self.sessions[tab] = self.call(
                "Target.attachToTarget", dict(targetId=tab, flatten=True)
            )["sessionId"]
            self.proofs[tab] = Observations()
        return self.sessions[tab]

    def frame(self, sid):
        frame = self.call("Page.getFrameTree", session=sid)["frameTree"]["frame"]
        require(safe_url(frame["url"]), "Manual navigation required")
        return (frame["id"], frame["loaderId"], frame["url"])

    def evaluate(self, sid, context, request):
        # Serialize only validated arguments into a fixed script in a private JS world.
        expression = PAGE + "(" + json.dumps(request) + ")"
        reply = self.call(
            "Runtime.evaluate",
            dict(expression=expression, contextId=context, returnByValue=True),
            sid,
        )
        require("exceptionDetails" not in reply, "Page changed")
        return reply["result"].get("value")

    def handle(self, name, args):
        validate(browser_tools, name, args)
        unlocked()
        if name == "open":
            require(safe_url(args["url"]), "Expected HTTP(S) without credentials")
            tab = self.call("Target.createTarget", dict(url=args["url"]))["targetId"]
            return {"tab": tab}
        pages = self.pages()
        if name == "tabs":
            return {"tabs": [self.info(key, p) for key, p in pages.items()]}
        tab = args["tab"]
        require(tab in pages, "Unknown or closed tab")
        sid = self.session(tab)
        proofs = self.proofs[tab]
        if name == "observe":
            proofs.current = None
            frame = self.frame(sid)
            context = self.call(
                "Page.createIsolatedWorld",
                dict(frameId=frame[0], worldName="AbyssDeckControls"),
                sid,
            )["executionContextId"]
            secret = secrets.token_urlsafe(24)
            details = json.loads(self.evaluate(sid, context, dict(action="observe", proof=secret)))
            shot = self.call("Page.captureScreenshot", dict(format="jpeg", quality=85), sid)["data"]
            require(self.frame(sid) == frame and len(shot) < 12000000, "Page changed")
            unlocked()
            info = self.info(tab, pages[tab])
            info.update(details)
            return dict(info, observation=proofs.issue((frame, context, secret)), jpeg=shot)
        frame, context, proof = proofs.take(args["observation"])
        require(frame == self.frame(sid), "Page changed")
        op = args["action"]
        if op == "close":
            self.call("Target.closeTarget", dict(targetId=tab))
        elif op == "focus":
            self.call("Target.activateTarget", dict(targetId=tab))
        elif op == "reload":
            self.call("Page.reload", session=sid)
        elif op in ("back", "forward"):
            history = self.call("Page.getNavigationHistory", session=sid)
            index = history["currentIndex"] + (1 if op == "forward" else -1)
            require(0 <= index < len(history["entries"]), "History unavailable")
            entry = history["entries"][index]
            require(safe_url(entry["url"]), "Manual navigation required")
            self.call("Page.navigateToHistoryEntry", dict(entryId=entry["id"]), sid)
        else:
            require(op != "fill" or "text" in args, "Text required")
            require(op != "scroll" or args.get("dy"), "Scroll amount required")
            result = self.evaluate(sid, context, dict(args, proof=proof))
            require(result == "ok", "Control changed, covered or requires manual entry")
        return dict(tab=tab, dispatched=True)


def main():
    os.umask(0o077)
    unlocked()
    browser = Pipe()
    path = runtime() / "browser.sock"
    with socket.socket(socket.AF_UNIX) as listener:
        path.unlink(missing_ok=True)
        listener.bind(str(path))
        listener.listen(5)
        listener.settimeout(1)
        try:
            while not os.waitpid(browser.pid, os.WNOHANG)[0]:
                try:
                    conn, _ = listener.accept()
                except socket.timeout:
                    continue
                with conn:
                    conn.settimeout(20)
                    if (
                        struct.unpack(
                            "3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
                        )[1]
                        != os.getuid()
                    ):
                        continue
                    try:
                        name, args = json.loads(conn.makefile("rb").readline(65536))
                        result = browser.handle(name, args)
                    except Refused as e:
                        result = dict(error=str(e))
                    except (BrokenPipeError, EOFError):
                        break
                    except Exception:
                        result = dict(error="Browser result unavailable")
                    with suppress(OSError):
                        conn.sendall(json.dumps(result).encode() + b"\n")
        finally:
            path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
