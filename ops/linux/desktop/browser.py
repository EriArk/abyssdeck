"""Private, visible WebKit windows. Only same-UID, fixed browser operations."""

import base64
import io
import json
import os
from pathlib import Path
import secrets
import socket
import struct
import threading
import time
from urllib.parse import urlsplit

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, GLib, WebKit2 as Web, Gio
from PIL import Image
from common import (
    Refused,
    Observations,
    browser_tools,
    require,
    runtime,
    unlocked,
    validate,
    safe_url,
)

PAGE = Path(__file__).with_name("page.js").read_text()
tabs = {}
context = None


def run_async(start, finish):
    loop = GLib.MainLoop()
    results = []
    cancel = Gio.Cancellable()

    def complete(_, result, *unused):
        results.append(result)
        loop.quit()

    def timeout():
        cancel.cancel()
        loop.quit()
        return False

    start(cancel, complete)
    timer = GLib.timeout_add_seconds(6, timeout)
    loop.run()
    require(results, "Browser did not confirm the operation")
    GLib.source_remove(timer)
    return finish(results[0])


class Tab:
    def __init__(self, parent=None):
        self.id = secrets.token_hex(10)
        self.proofs = Observations()
        self.window = Gtk.Window(title="AbyssDeck Browser")
        self.window.set_default_size(1180, 900)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        bar = Gtk.Box(spacing=6)
        self.view = (
            Web.WebView.new_with_related_view(parent)
            if parent
            else Web.WebView.new_with_context(context)
        )
        # Keep the isolated world alive for the lifetime of this document.
        self.view.get_user_content_manager().add_script(
            Web.UserScript.new_for_world(
                'window.addEventListener("pagehide",()=>{delete globalThis.__abyss})',
                Web.UserContentInjectedFrames.TOP_FRAME,
                Web.UserScriptInjectionTime.START,
                "AbyssDeckControls",
                None,
                None,
            )
        )
        self.view.get_settings().set_enable_developer_extras(False)
        self.view.connect("permission-request", self.deny)
        self.view.connect("decide-policy", self.policy)
        self.view.connect("create", lambda view, _: Tab(view).view)
        self.view.connect("load-changed", self.changed)
        self.entry = Gtk.Entry()
        self.entry.connect(
            "activate",
            lambda e: self.view.load_uri(e.get_text()) if safe_url(e.get_text()) else None,
        )
        for label, cb in [
            ("←", self.view.go_back),
            ("→", self.view.go_forward),
            ("↻", self.view.reload),
        ]:
            btn = Gtk.Button(label=label)
            btn.connect("clicked", lambda _, action=cb: action())
            bar.pack_start(btn, False, False, 0)
        bar.pack_start(self.entry, True, True, 0)
        box.pack_start(bar, False, False, 0)
        box.pack_start(self.view, True, True, 0)
        self.window.add(box)
        self.window.connect("destroy", lambda *_: tabs.pop(self.id, None))
        tabs[self.id] = self
        self.window.show_all()

    def deny(self, _, request):
        request.deny()
        return True

    def policy(self, view, decision, kind):
        if kind in (
            Web.PolicyDecisionType.NAVIGATION_ACTION,
            Web.PolicyDecisionType.NEW_WINDOW_ACTION,
        ):
            url = decision.get_navigation_action().get_request().get_uri()
            if url != "about:blank" and not safe_url(url):
                decision.ignore()
                return True
        return False

    def changed(self, view, event):
        self.proofs.current = None
        self.entry.set_text(view.get_uri() or "")
        self.window.set_title(
            "AbyssDeck Browser · " + (urlsplit(view.get_uri() or "").hostname or "")
        )

    def info(self):
        u = urlsplit(self.view.get_uri() or "")
        return dict(
            tab=self.id,
            title=(self.view.get_title() or "")[:150],
            origin=u.scheme + "://" + u.netloc,
            loading=self.view.is_loading(),
        )

    def evaluate(self, req):
        script = PAGE + "(" + json.dumps(req) + ")"
        value = run_async(
            lambda c, cb: self.view.evaluate_javascript(
                script, -1, "AbyssDeckControls", None, c, cb, None
            ),
            self.view.evaluate_javascript_finish,
        )
        return value.to_string()

    def observe(self):
        proof = secrets.token_hex(16)
        self.proofs.current = None
        require(not self.view.is_loading(), "Page loading")
        uri = self.view.get_uri()
        details = json.loads(self.evaluate(dict(action="observe", proof=proof)))
        surface = run_async(
            lambda c, cb: self.view.get_snapshot(
                Web.SnapshotRegion.VISIBLE, Web.SnapshotOptions.NONE, c, cb, None
            ),
            self.view.get_snapshot_finish,
        )
        require(
            self.id in tabs and uri == self.view.get_uri() and not self.view.is_loading(),
            "Page changed",
        )
        out = io.BytesIO()
        surface.write_to_png(out)
        image = Image.open(out).convert("RGB")
        image.thumbnail((1600, 1200))
        data = io.BytesIO()
        image.save(data, "JPEG", quality=85)
        unlocked()
        return dict(
            self.info(),
            **{k: v for k, v in details.items() if k != "title"},
            observation=self.proofs.issue((uri, proof)),
            jpeg=base64.b64encode(data.getvalue()).decode()
        )

    def act(self, args):
        uri, proof = self.proofs.take(args["observation"])
        require(uri == self.view.get_uri() and not self.view.is_loading(), "Tab changed")
        op = args["action"]
        actions = {
            "focus": self.window.present,
            "close": self.window.close,
            "back": self.view.go_back,
            "forward": self.view.go_forward,
            "reload": self.view.reload,
        }
        if op in actions:
            actions[op]()
        else:
            require(op != "fill" or "text" in args, "Text required")
            require(op != "scroll" or args.get("dy"), "Scroll amount required")
            result = self.evaluate(dict(args, proof=proof))
            require(
                result == "ok",
                "Control changed, covered or requires manual entry: "
                + (
                    result
                    if result
                    in ("manual", "stale", "obscured", "unsupported", "missing", "changed")
                    else "unknown"
                ),
            )
        return dict(tab=self.id, dispatched=True)


def call(name, args):
    validate(browser_tools, name, args)
    unlocked()
    if name == "tabs":
        return {"tabs": [t.info() for t in tabs.values()]}
    if name == "open":
        require(safe_url(args["url"]), "Expected HTTP(S) without credentials")
        tab = Tab()
        tab.view.load_uri(args["url"])
        return {"tab": tab.id}
    tab = tabs.get(args["tab"])
    require(tab, "Unknown or closed tab")
    return tab.observe() if name == "observe" else tab.act(args)


def serve(listener):
    while True:
        conn, _ = listener.accept()
        with conn:
            try:
                conn.settimeout(20)
                _, uid, _ = struct.unpack(
                    "3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
                )
                if uid != os.getuid():
                    continue
                name, args = json.loads(conn.makefile("rb").readline(65536))
                done = threading.Event()
                response = {}
                deadline = time.monotonic() + 17

                def execute(name=name, args=args, done=done, response=response, deadline=deadline):
                    try:
                        require(time.monotonic() < deadline, "Browser busy")
                        response.update(call(name, args))
                    except Exception as e:
                        response["error"] = (
                            str(e) if isinstance(e, Refused) else "Browser result unavailable"
                        )
                    finally:
                        done.set()
                    return False

                GLib.idle_add(execute)
                if not done.wait(23):
                    continue
                conn.sendall(json.dumps(response).encode() + b"\n")
            except (OSError, ValueError):
                pass


def main():
    global context
    profile = Path.home() / ".local/share/abyssdeck/browser"
    profile.mkdir(mode=0o700, parents=True, exist_ok=True)
    require(
        not profile.is_symlink()
        and profile.stat().st_uid == os.getuid()
        and not profile.stat().st_mode & 0o077,
        "Private browser profile required",
    )
    manager = Web.WebsiteDataManager(
        base_data_directory=str(profile / "data"), base_cache_directory=str(profile / "cache")
    )
    context = Web.WebContext.new_with_website_data_manager(manager)
    context.set_sandbox_enabled(True)
    require(context.get_sandbox_enabled(), "WebKit sandbox required")
    context.get_cookie_manager().set_persistent_storage(
        str(profile / "cookies.sqlite"), Web.CookiePersistentStorage.SQLITE
    )
    context.connect("download-started", lambda _, download: download.cancel())
    sock = runtime() / "browser.sock"
    sock.unlink(missing_ok=True)
    listener = socket.socket(socket.AF_UNIX)
    listener.bind(str(sock))
    os.chmod(sock, 0o600)
    listener.listen(5)
    threading.Thread(target=serve, args=(listener,), daemon=True).start()
    if os.environ.get("NOTIFY_SOCKET"):
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as notify:
            notify.sendto(b"READY=1", os.environ["NOTIFY_SOCKET"].replace("@", "\0", 1))
    Gtk.main()


if __name__ == "__main__":
    main()
