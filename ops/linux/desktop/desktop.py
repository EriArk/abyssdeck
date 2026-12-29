"""Pantheon/Mutter adapter. All pixel data stays in memory."""

import base64
import io
import subprocess
import time
from collections import Counter
from contextlib import contextmanager
from functools import cache

import dbus
from dbus.mainloop.glib import DBusGMainLoop
import gi

gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gio, GLib
from PIL import Image, ImageChops
from desktop_input import keyseq, verify_target
from common import Observations, Refused, require, unlocked

DBusGMainLoop(set_as_default=True)


@cache
def gala():
    return dbus.Interface(
        dbus.SessionBus().get_object("org.pantheon.gala", "/org/pantheon/gala/DesktopInterface"),
        "org.pantheon.gala.DesktopIntegration",
    )


observations = Observations()


def restricted(value):
    return any(
        word in str(value).lower()
        for word in (
            "polkit",
            "policykit",
            "screensaver",
            "greeter",
            "gcr-prompter",
            "pinentry",
            "keyring-prompt",
            "screenlock",
        )
    )


def windows():
    return [
        dict(
            id=str(i),
            app=str(v["app-id"]),
            title=str(v.get("title", ""))[:180],
            focused=bool(v["has-focus"]),
            hidden=bool(v["is-hidden"]),
            width=int(v["width"]),
            height=int(v["height"]),
        )
        for i, v in gala().GetWindows()
        if not any(restricted(v.get(k, "")) for k in ("app-id", "wm-class", "sandboxed-app-id"))
    ]


def focused():
    active = [w for w in windows() if w["focused"] and not w["hidden"]]
    require(len(active) == 1, "No single focused app. List windows and select a target.")
    return active[0]


def interface(name, path=None, suffix=""):
    service = "org.gnome.Mutter." + name
    return dbus.Interface(
        dbus.SessionBus().get_object(service, path or "/org/gnome/Mutter/" + name), service + suffix
    )


def property_of(name, obj, prop):
    service = "org.gnome.Mutter." + name
    return dbus.Interface(
        dbus.SessionBus().get_object(service, obj.object_path), "org.freedesktop.DBus.Properties"
    ).Get(obj.dbus_interface, prop)


def grab(node):
    command = [
        "gst-launch-1.0",
        "-q",
        "pipewiresrc",
        "path=" + str(node),
        "num-buffers=1",
        "!",
        "videoconvert",
        "!",
        "video/x-raw,format=RGBA",
        "!",
        "pngenc",
        "compression-level=1",
        "!",
        "fdsink",
        "fd=1",
    ]
    return subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


@contextmanager
def capture(win):
    require(focused() == win, "Focus changed. Observe again.")
    r, s = "RemoteDesktop", "ScreenCast"
    rd = interface(r, interface(r).CreateSession(), ".Session")
    started = False
    processes = []
    handlers = []
    try:
        sid = property_of(r, rd, "SessionId")
        sc = interface(
            s, interface(s).CreateSession({"remote-desktop-session-id": sid}), ".Session"
        )
        monitor = sc.RecordMonitor("", {})
        window = sc.RecordWindow({"window-id": dbus.UInt64(int(win["id"]))})
        nodes = {}
        for key, stream in enumerate([monitor, window]):
            handlers.append(
                interface(s, stream, ".Stream").connect_to_signal(
                    "PipeWireStreamAdded", lambda node, k=key: nodes.update({k: node})
                )
            )
        rd.Start()
        started = True
        until = time.monotonic() + 4
        while len(nodes) < 2 and time.monotonic() < until:
            GLib.MainContext.default().iteration(False)
            time.sleep(0.005)
        require(len(nodes) == 2, "No screen stream")
        for k in range(2):
            processes.append(grab(nodes[k]))
        images = []
        for process in processes:
            data = process.communicate(timeout=5)[0]
            require(data and not process.returncode, "No PipeWire frame")
            images.append(Image.open(io.BytesIO(data)).convert("RGBA"))
        params = property_of(s, interface(s, monitor, ".Stream"), "Parameters")
        require(tuple(params["size"]) == images[0].size, "Unsupported monitor scale")
        require(focused() == win, "Focus changed. Observe again.")
        yield rd, monitor, images
    finally:
        for h in handlers:
            h.remove()
        for p in processes:
            if p.poll() is None:
                p.kill()
                p.wait()
        if started:
            rd.Stop()


def locate(screen, layer):
    # Match textured, opaque window scanlines in the actual monitor. Never
    # substitute a whole-screen click when a window cannot be located.
    alpha = layer.getchannel("A").point(lambda x: 255 if x == 255 else 0)
    rect = alpha.getbbox()
    require(rect, "No opaque foreground")
    x0, y0, x1, y1 = rect
    window = layer.crop(rect).convert("RGB")
    w, h = window.size
    require(w >= 24 and h >= 16, "Window too small")
    rgb = screen.convert("RGB")
    raw = rgb.tobytes()
    # Bound full-frame searches even on large, repetitive or mostly hidden windows.
    votes = Counter()
    seen = set()
    for y in range(1, h, max(1, h // 60)):
        row = window.crop((0, y, w, y + 1)).tobytes()
        for x in range(0, w - 23, max(1, (w - 24) // 10)):
            line = row[x * 3 : (x + 24) * 3]
            if line in seen or line[:3] * 24 == line:
                continue
            if len(seen) >= 96:
                break
            seen.add(line)
            offset = raw.find(line)
            if offset < 0 or offset % 3 or raw.find(line, offset + 1) >= 0:
                continue
            sy, sx = divmod(offset // 3, rgb.width)
            votes[(sx - x, sy - y)] += 1
            if votes[(sx - x, sy - y)] >= 5:
                break
        if votes and votes.most_common(1)[0][1] >= 5:
            break
    require(votes, "No verified position. Bring the window to the primary display.")
    (left, top), count = votes.most_common(1)[0]
    require(
        count >= 2 and (len(votes) == 1 or count > votes.most_common(2)[1][1]),
        "Uncertain window position",
    )
    box = (left, top, left + w, top + h)
    actual = rgb.crop(box)
    diff = ImageChops.difference(window, actual)
    r, g, b = diff.split()
    match = ImageChops.lighter(ImageChops.lighter(r, g), b).point(lambda v: 255 if v <= 2 else 0)
    visible = ImageChops.darker(match, alpha.crop(rect))
    bounds = Image.new("L", rgb.size, 255).crop(box)
    visible = ImageChops.darker(visible, bounds)
    require(visible.histogram()[255] > w * h // 10, "Window obscured")
    return box, Image.composite(actual, Image.new("RGB", (w, h), "#333333"), visible), visible


@contextmanager
def layout_for(values):
    # Mutter drops keysyms absent from the current layout without an error.
    # Select an installed US/RU layout only for those keysyms. Preserve any
    # intervening manual change and never install or reorder keyboard layouts.
    settings = Gio.Settings.new("org.gnome.desktop.input-sources")
    sources = settings.get_value("sources").unpack()
    original = current = settings.get_uint("current")
    layouts = [source[1] if source[0] == "xkb" else None for source in sources]
    plan = []
    for value in values:
        char = chr(value) if value < 128 else chr(Gdk.keyval_to_unicode(value))
        if char.isascii() and char.isprintable() and not char.isdigit() and char != " ":
            lang = "us"
        elif "А" <= char <= "я" or char in "Ёё":
            lang = "ru"
        elif char.isprintable() and not char.isascii():
            raise Refused("Use browser fill for text outside the configured layouts")
        else:
            lang = None
        require(not lang or lang in layouts, "Required keyboard layout missing")
        plan.append(layouts.index(lang) if lang else None)

    def select(i):
        nonlocal current
        require(
            settings.get_uint("current") == current
            and settings.get_value("sources").unpack() == sources,
            "Keyboard layout changed",
        )
        target = plan[i]
        if target is not None and current != target:
            require(settings.set_uint("current", target), "Unable to select keyboard layout")
            current = target
            Gio.Settings.sync()
            time.sleep(0.15)

    try:
        yield select
    finally:
        if (
            current != original
            and settings.get_uint("current") == current
            and settings.get_value("sources").unpack() == sources
        ):
            settings.set_uint("current", original)
            Gio.Settings.sync()


def send(rd, monitor, args, box, visible, win):
    action = args["action"]
    deadline = time.monotonic() + 25

    def check():
        require(time.monotonic() < deadline, "Input interrupted. Check partial result.")
        unlocked()
        require(focused() == win, "Focus changed. Observe again.")

    if action in ("key", "type"):
        if action == "key":
            sequences = [keyseq(args.get("key", ""))]
        else:
            text = args.get("text", "")
            require(text and all(c.isprintable() for c in text), "Use key for control characters")
            sequences = [[Gdk.unicode_to_keyval(ord(c))] for c in text]
        with layout_for([seq[-1] for seq in sequences]) as select:
            for idx, seq in enumerate(sequences):
                select(idx)
                check()
                held = []
                try:
                    for k in seq:
                        rd.NotifyKeyboardKeysym(k, True)
                        held.append(k)
                finally:
                    for k in reversed(held):
                        rd.NotifyKeyboardKeysym(k, False)
        return

    def point(x, y):
        require(
            x is not None
            and y is not None
            and 2 <= x < visible.width - 2
            and 2 <= y < visible.height - 2,
            "Point outside target",
        )
        require(
            visible.crop((x - 2, y - 2, x + 3, y + 3)).getextrema()[0] == 255,
            "Point is obscured. Observe again.",
        )
        return box[0] + x, box[1] + y

    start = point(args.get("x"), args.get("y"))
    if action == "drag":
        end = point(args.get("toX"), args.get("toY"))
    check()
    rd.NotifyPointerMotionAbsolute(monitor, *start)
    time.sleep(0.04)
    check()
    if action == "move":
        return
    if action == "scroll":
        require(args.get("dy"), "Missing scroll amount")
        rd.NotifyPointerAxisDiscrete(0, args["dy"])
        return
    button = 273 if action == "rightClick" else 272
    for _ in range(2 if action == "doubleClick" else 1):
        check()
        rd.NotifyPointerButton(button, True)
        try:
            if action == "drag":
                for i in range(1, 13):
                    require(focused()["id"] == win["id"], "Drag interrupted")
                    rd.NotifyPointerMotionAbsolute(
                        monitor, *[a + (b - a) * i / 12 for a, b in zip(start, end)]
                    )
                    time.sleep(0.016)
        finally:
            rd.NotifyPointerButton(button, False)
        time.sleep(0.04)


def call(name, args):
    unlocked()
    if name == "windows":
        return {"windows": windows()[:150]}
    if name in ("apps", "launch"):
        apps = {
            app.get_id(): app
            for app in Gio.AppInfo.get_all()
            if app.get_id() and app.should_show() and isinstance(app, Gio.DesktopAppInfo)
        }
        if name == "apps":
            return {"apps": [dict(id=i, name=a.get_display_name()) for i, a in apps.items()][:300]}
        app = apps.get(args["app"])
        require(app, "Unknown graphical application")
        require(app.launch([], None), "Launch failed")
        return {"launched": args["app"]}
    if name == "observe":
        observations.current = None
        target = args.get("window", "active")
        if target != "active":
            selected = next((w for w in windows() if w["id"] == target), None)
            require(selected, "Window unavailable")
            if not selected["focused"]:
                gala().FocusWindow(dbus.UInt64(int(target)))
                time.sleep(0.35)
        win = focused()
        require(target in ("active", win["id"]), "Different window focused")
        with capture(win) as (_, __, images):
            box, pixels, _ = locate(*images)
            unlocked()
            out = io.BytesIO()
            pixels.save(out, format="JPEG", quality=87)
            return dict(
                window=win,
                width=pixels.width,
                height=pixels.height,
                observation=observations.issue((win, box, pixels)),
                jpeg=base64.b64encode(out.getvalue()).decode(),
            )
    win, box, old = observations.take(args["observation"])
    with capture(win) as (rd, monitor, images):
        current, pixels, visible = locate(*images)
        require(current == box, "Window moved")
        verify_target(args, old, pixels)
        send(rd, monitor, args, box, visible, win)
    return {"sent": True, "nextWindow": next((w["id"] for w in windows() if w["focused"]), None)}
