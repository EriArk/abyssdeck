"""Foreground window adapter for the isolated single-UID Xfce image."""

import base64
from functools import cache
import io
import os
from pathlib import Path
import subprocess
import time
import gi

gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, Gio
from PIL import Image, ImageDraw
from Xlib import X, display
from common import Observations, Refused, require, unlocked
from desktop_input import keyseq, verify_target

observations = Observations()


@cache
def connection():
    return display.Display()


def prop(w, key):
    value = w.get_full_property(connection().intern_atom(key), X.AnyPropertyType)
    return value.value if value else []


def allowed(w):
    pid = prop(w, "_NET_WM_PID")
    if not len(pid):
        return False
    try:
        if Path(f"/proc/{int(pid[0])}").stat().st_uid != os.getuid():
            return False
    except (FileNotFoundError, ProcessLookupError):
        return False
    kind = " ".join(w.get_wm_class() or ()).lower()
    if any(k in kind for k in ("saver", "greeter", "polkit", "pinentry", "locker", "screenlock")):
        return False
    return w.get_attributes().map_state == X.IsViewable


def info(w, active):
    title = bytes(prop(w, "_NET_WM_NAME")).decode("utf-8", "replace")
    return dict(
        id=str(w.id),
        title=title[:180],
        app=(w.get_wm_class() or [""])[-1][:100],
        pid=int(prop(w, "_NET_WM_PID")[0]),
        focused=w.id == active,
    )


def active_id():
    values = prop(connection().screen().root, "_NET_ACTIVE_WINDOW")
    return int(values[0]) if len(values) else None


def window(wid):
    return connection().create_resource_object("window", int(wid))


def windows():
    root = connection().screen().root
    active = active_id()
    result = []
    for wid in reversed(prop(root, "_NET_CLIENT_LIST_STACKING")):
        w = window(wid)
        if allowed(w):
            result.append(info(w, active))
    return result[:150]


def check(win):
    unlocked()
    w = window(win["id"])
    require(active_id() == w.id and allowed(w) and info(w, w.id) == win, "Window changed")
    focus = connection().get_input_focus().focus
    for _ in range(20):
        if focus == w:
            return
        if not hasattr(focus, "query_tree"):
            break
        focus = focus.query_tree().parent
    raise Refused("Keyboard focus changed")


def capture(win):
    check(win)
    root = connection().screen().root
    w = window(win["id"])
    geo = w.get_geometry()
    origin = root.translate_coords(w, 0, 0)
    screen = root.get_geometry()
    x, y = max(0, origin.x), max(0, origin.y)
    width = min(screen.width, origin.x + geo.width) - x
    height = min(screen.height, origin.y + geo.height) - y
    require(width > 0 and height > 0, "Window off screen")
    frame = w
    while True:
        parent = frame.query_tree().parent
        if parent == root:
            break
        frame = parent
    stack = root.query_tree().children
    visible = Image.new("L", (width, height), 255)
    draw = ImageDraw.Draw(visible)
    for above in stack[stack.index(frame) + 1 :]:
        attrs = above.get_attributes()
        if attrs.map_state != X.IsViewable or attrs.win_class == X.InputOnly:
            continue
        g = above.get_geometry()
        draw.rectangle((g.x - x, g.y - y, g.x + g.width - x - 1, g.y + g.height - y - 1), fill=0)
    require(visible.histogram()[255] > width * height // 10, "Window obscured")
    image = root.get_image(x, y, width, height, X.ZPixmap, 0xFFFFFFFF)
    pixels = Image.frombytes("RGB", (width, height), image.data, "raw", "BGRX")
    check(win)
    return (
        (x, y, width, height),
        Image.composite(pixels, Image.new("RGB", (width, height), "#333333"), visible),
        visible,
    )


def send(args, win, box, visible):
    action = args["action"]

    def cmd(*parts):
        subprocess.run(
            ["xdotool", *map(str, parts)],
            check=True,
            timeout=15,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    def point(a, b):
        x, y = args.get(a), args.get(b)
        require(
            x is not None
            and y is not None
            and 0 <= x < box[2]
            and 0 <= y < box[3]
            and visible.getpixel((x, y)),
            "Pointer outside visible window",
        )
        return (x + box[0], y + box[1])

    def on_window():
        w = window(win["id"])
        pointer = w.query_pointer()
        require(
            w.translate_coords(
                connection().screen().root, pointer.root_x, pointer.root_y
            ).same_screen
            and 0 <= pointer.win_x < w.get_geometry().width
            and 0 <= pointer.win_y < w.get_geometry().height,
            "Pointer outside window",
        )
        root = connection().screen().root
        frame = w
        while frame.query_tree().parent != root:
            frame = frame.query_tree().parent
        require(root.query_pointer().child == frame, "Pointer obscured")

    check(win)
    if action == "key":
        cmd("key", "+".join(Gdk.keyval_name(k) for k in keyseq(args.get("key", ""))))
        return
    if action == "type":
        value = args.get("text", "")
        require(value and all(ch.isprintable() for ch in value), "Plain text required")
        for offset in range(0, len(value), 24):
            check(win)
            cmd("type", "--delay", 4, "--", value[offset : offset + 24])
        return
    start = point("x", "y")
    end = point("toX", "toY") if action == "drag" else None
    cmd("mousemove", *start)
    check(win)
    on_window()
    if action == "drag":
        for n in range(21):
            loc = tuple((a * (20 - n) + b * n) // 20 for a, b in zip(start, end))
            require(
                visible.getpixel((loc[0] - box[0], loc[1] - box[1])), "Drag crosses another window"
            )
        try:
            cmd("mousedown", 1)
            check(win)
            cmd("mousemove", *end)
        finally:
            cmd("mouseup", 1)
    elif action == "scroll":
        dy = args.get("dy", 0)
        require(dy, "Missing scroll amount")
        cmd("click", "--repeat", abs(dy), 4 if dy < 0 else 5)
    elif action != "move":
        cmd(
            "click",
            "--repeat",
            2 if action == "doubleClick" else 1,
            3 if action == "rightClick" else 1,
        )


def call(name, args):
    unlocked()
    if name == "windows":
        return {"windows": windows()}
    if name in ("apps", "launch"):
        apps = {
            app.get_id(): app
            for app in Gio.AppInfo.get_all()
            if app.get_id() and app.should_show() and isinstance(app, Gio.DesktopAppInfo)
        }
        if name == "apps":
            return {"apps": [dict(id=i, name=a.get_display_name()) for i, a in apps.items()][:300]}
        app = apps.get(args["app"])
        require(app and app.launch([], None), "Unknown or unavailable graphical application")
        return {"launched": args["app"]}
    if name == "observe":
        observations.current = None
        target = args.get("window", "active")
        candidates = windows()
        win = next(
            (w for w in candidates if (w["focused"] if target == "active" else w["id"] == target)),
            None,
        )
        require(win, "Select an available window")
        if not win["focused"]:
            subprocess.run(["wmctrl", "-i", "-a", hex(int(win["id"]))], timeout=3, check=True)
            time.sleep(0.22)
            win["focused"] = True
        box, pixels, _ = capture(win)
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
    current, pixels, visible = capture(win)
    require(current == box, "Window moved")
    verify_target(args, old, pixels)
    send(args, win, box, visible)
    return {"sent": True, "nextWindow": str(active_id()) if active_id() else None}
