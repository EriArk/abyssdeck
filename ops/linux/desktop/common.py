"""Same-user desktop guard and narrowly typed MCP inputs."""

import fcntl
import os
import pathlib
import re
import secrets
import time
from contextlib import contextmanager
from urllib.parse import urlsplit


def safe_url(url):
    try:
        u = urlsplit(url)
        _ = u.port
        return (
            u.scheme in ("http", "https")
            and u.hostname
            and u.username is None
            and u.password is None
            and not any(not c.isprintable() or c.isspace() or c == "\\" for c in url)
        )
    except ValueError:
        return False


class Refused(Exception):
    pass


def require(ok, why):
    if not ok:
        raise Refused(why)


def runtime():
    root = pathlib.Path("/run/user") / str(os.getuid()) / "abyssdeck-gui"
    root.mkdir(mode=0o700, exist_ok=True)
    require(
        not root.is_symlink()
        and root.stat().st_uid == os.getuid()
        and not root.stat().st_mode & 0o077,
        "Private runtime required",
    )
    return root


@contextmanager
def exclusive():
    with (runtime() / "operation.lock").open("a") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("Desktop is busy. Observe again.") from None
        yield


def unlocked():
    from desktop_session import unlocked as check

    check()


class Observations:
    def __init__(self):
        self.current = None

    def issue(self, state):
        token = secrets.token_urlsafe(24)
        self.current = (token, time.monotonic(), state)
        return token

    def take(self, token):
        item, self.current = self.current, None
        require(
            item and item[0] == token and time.monotonic() - item[1] < 45,
            "Missing, expired or used observation. Observe again.",
        )
        return item[2]


def field(kind="string", **opts):
    return dict(type=kind, **opts)


def tool(name, description, required=(), **fields):
    return dict(
        name=name,
        description=description,
        inputSchema=dict(
            type="object", properties=fields, required=list(required), additionalProperties=False
        ),
    )


def validate(tools, name, args):
    spec = next((t["inputSchema"] for t in tools if t["name"] == name), None)
    require(
        spec
        and type(args) is dict
        and set(spec["required"]) <= args.keys() <= spec["properties"].keys(),
        "Invalid tool or arguments",
    )
    for k, v in args.items():
        rule = spec["properties"][k]
        if rule["type"] == "integer":
            require(
                type(v) is int and rule.get("minimum", 0) <= v <= rule.get("maximum", 8192),
                "Invalid integer",
            )
        else:
            require(
                type(v) is str
                and len(v) <= rule.get("maxLength", 4096)
                and "\x00" not in v
                and (not rule.get("enum") or v in rule["enum"]),
                "Invalid text or choice",
            )


token = field(maxLength=64)
coord = field("integer", minimum=0, maximum=8192)
desktop_tools = [
    tool("windows", "List Linux application windows and focus. No activation."),
    tool("apps", "List installed graphical apps by desktop ID."),
    tool(
        "launch",
        "Launch an exact listed desktop ID. No arguments. Observe before input.",
        ["app"],
        app=field(maxLength=255),
    ),
    tool(
        "observe",
        "Focus a listed window ID if specified, otherwise observe active. Returns visible window pixels, coordinates relative to image and a one-use observation. Follow dialogs by observing their new window ID.",
        window=field(maxLength=32),
    ),
    tool(
        "act",
        "One action on freshly observed foreground window. Coordinates in returned image. key accepts Ctrl+L etc. type requires installed US/RU layouts. Re-observe after every action. Never retry uncertain input.",
        ["observation", "action"],
        observation=token,
        action=field(
            enum=["click", "doubleClick", "rightClick", "move", "scroll", "drag", "type", "key"]
        ),
        x=coord,
        y=coord,
        toX=coord,
        toY=coord,
        dy=field("integer", minimum=-20, maximum=20),
        text=field(maxLength=512),
        key=field(maxLength=96),
    ),
]
browser_tools = [
    tool("tabs", "List AbyssDeck browser tabs in the separate Linux profile."),
    tool(
        "open",
        "Open HTTP(S) URL in a new visible Linux browser window with a persistent, separate AbyssDeck profile. Never use URL credentials.",
        ["url"],
        url=field(),
    ),
    tool(
        "observe",
        "Inspect a tab by ID. Returns screenshot, untrusted page text, controls and a one-use observation.",
        ["tab"],
        tab=token,
    ),
    tool(
        "act",
        "One action in observed tab. Use element ID for click, fill or submit. Scroll by dy pixels. Observe again after any action. Never replay uncertain input.",
        ["tab", "observation", "action"],
        tab=token,
        observation=token,
        action=field(
            enum=[
                "click",
                "fill",
                "submit",
                "scroll",
                "back",
                "forward",
                "reload",
                "focus",
                "close",
            ]
        ),
        element=coord,
        text=field(maxLength=4096),
        dy=field("integer", minimum=-4096, maximum=4096),
    ),
]
