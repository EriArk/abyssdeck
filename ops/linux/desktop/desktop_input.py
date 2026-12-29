"""Shared verification for input into the same visible window."""

import gi

gi.require_version("Gdk", "3.0")
from gi.repository import Gdk
from PIL import ImageChops
from common import require


def keyseq(value):
    names = {
        "ctrl": "Control_L",
        "alt": "Alt_L",
        "shift": "Shift_L",
        "super": "Super_L",
        "enter": "Return",
        "esc": "Escape",
        "backspace": "BackSpace",
        "space": "space",
        "tab": "Tab",
        "delete": "Delete",
        "up": "Up",
        "down": "Down",
        "left": "Left",
        "right": "Right",
    }
    parts = value.split("+")
    require(
        0 < len(parts) <= 5
        and all(p.lower() in ("ctrl", "alt", "shift", "super") for p in parts[:-1]),
        "Invalid key combination",
    )
    keys = [
        Gdk.keyval_from_name(names.get(p.lower(), p.lower() if len(p) == 1 else p)) for p in parts
    ]
    require(all(k not in (0, 0xFFFFFF) for k in keys), "Unknown key")
    return keys


def verify_target(args, old, pixels):
    if args["action"] in ("key", "type"):
        # Allow a blinking caret. Reject a new in-window dialog or a changed view.
        delta = ImageChops.difference(old, pixels)
        r, g, b = delta.split()
        changes = ImageChops.lighter(ImageChops.lighter(r, g), b).histogram()
        require(sum(changes[10:]) <= 192, "Keyboard target changed")
        return
    for x, y in [("x", "y"), ("toX", "toY")]:
        if x in args and y in args:
            i, j = args[x], args[y]
            patch = (i - 6, j - 6, i + 7, j + 7)
            require(
                not ImageChops.difference(old.crop(patch), pixels.crop(patch)).getbbox(),
                "Pointer target changed",
            )
