"""Offline checks. No bus, display, credentials or live Codex required."""

import random
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import Mock, patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ops/linux/desktop"))
import common
import desktop
import mcp
import register


class Contracts(unittest.TestCase):
    def test_wayland_order_only_for_installed_services(self):
        source = Path(__file__).resolve().parents[1] / "ops/linux/desktop"
        with tempfile.TemporaryDirectory() as home:
            units = Path(home) / ".config/systemd/user"
            units.mkdir(parents=True)
            names = ["abyssdeck-monitor", "abyssdeck-rdp", "abyssdeck-rdp-hub"]
            for name in names:
                unit = units / (name + ".service")
                unit.write_text("[Unit]\nConditionEnvironment=WAYLAND_DISPLAY\n")
                subprocess.run(
                    ["bash", str(source / "install-wayland-order.sh")],
                    env={"HOME": home, "PATH": "/usr/bin:/bin"},
                    check=True,
                )
                self.assertIn("ConditionEnvironment=WAYLAND_DISPLAY", unit.read_text())
                for other in names:
                    dropin = units / (other + ".service.d/50-abyssdeck-wayland.conf")
                    self.assertEqual(dropin.exists(), (units / (other + ".service")).exists())
                    if dropin.exists():
                        self.assertIn("After=gnome-session-initialized.target", dropin.read_text())
            self.assertFalse(list(units.glob("*.wants")))

    def test_single_use_replacement_and_expiry(self):
        observations = common.Observations()
        first = observations.issue("A")
        observations.issue("B")
        with self.assertRaises(common.Refused):
            observations.take(first)
        valid = observations.issue("C")
        self.assertEqual(observations.take(valid), "C")
        with self.assertRaises(common.Refused):
            observations.take(valid)
        with patch("common.time.monotonic", side_effect=[100, 145]):
            expired = observations.issue("D")
            with self.assertRaises(common.Refused):
                observations.take(expired)

    def test_schema_and_boundary(self):
        for channel, count in [("browser", 4), ("computer_use", 5)]:
            self.assertEqual(len(mcp.handle(channel, {"method": "tools/list"})["tools"]), count)
        for name, args in [
            ("launch", {"app": "ok.desktop", "argv": ["extra"]}),
            ("observe", {"window": 5}),
            ("act", {"observation": "abc", "action": "click", "x": True}),
            ("act", {"observation": "abc", "action": "scroll", "dy": 21}),
            ("act", {"observation": "abc", "action": "type", "text": "a\0b"}),
            ("shell", {}),
        ]:
            with self.assertRaises(common.Refused):
                common.validate(common.desktop_tools, name, args)
        with self.assertRaises(common.Refused):
            common.validate(
                common.browser_tools, "act", {"observation": "token", "tab": "A", "action": "eval"}
            )

    def test_no_input_after_lock(self):
        with patch("desktop.unlocked", side_effect=common.Refused("locked")), patch(
            "desktop.capture"
        ) as capture:
            with self.assertRaises(common.Refused):
                desktop.call("act", {"observation": "abc", "action": "click"})
            capture.assert_not_called()
        self.assertTrue(desktop.restricted("io.elementary.polkit-agent"))
        self.assertTrue(desktop.restricted("org.gnome.ScreenSaver"))

    def test_closed_browser_does_not_launch_or_replay(self):
        with patch("mcp.runtime") as runtime, patch("mcp.unlocked"), patch(
            "mcp.socket.socket"
        ) as sock, patch("mcp.start_browser") as start:
            runtime.return_value.__truediv__.return_value.is_socket.return_value = True
            conn = sock.return_value.__enter__.return_value
            conn.connect.side_effect = ConnectionRefusedError()
            self.assertEqual(mcp.browser("tabs", {}), {"tabs": []})
            with self.assertRaises(common.Refused):
                mcp.browser("act", {})
            conn.sendall.assert_not_called()
            start.assert_not_called()

    def test_preserves_existing_registration(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            root = home / ".local/share/abyssdeck/desktop"
            root.mkdir(mode=0o700, parents=True)
            (root / "mcp.py").touch()
            config = home / ".codex/config.toml"
            config.parent.mkdir()
            original = b'# user\n[mcp_servers.untouched]\ncommand="example"\n'
            config.write_bytes(original)
            register.register(home)
            new = config.read_bytes()
            self.assertTrue(new.startswith(original))
            self.assertEqual(len(tomllib.loads(new.decode())["mcp_servers"]), 3)
            register.register(home)
            self.assertEqual(config.read_bytes(), new)
            self.assertEqual([f.read_bytes() for f in root.glob("before*")], [original])
            conflict = original + b'[mcp_servers.codexweb_browser]\ncommand="other"\n'
            config.write_bytes(conflict)
            with self.assertRaises(ValueError):
                register.register(home)
            self.assertEqual(config.read_bytes(), conflict)


class Visibility(unittest.TestCase):
    def setUp(self):
        self.layer = Image.frombytes(
            "RGB", (120, 90), random.Random(42).randbytes(120 * 90 * 3)
        ).convert("RGBA")
        self.screen = Image.new("RGBA", (320, 180), "black")
        self.screen.paste(self.layer, (20, 35))

    def test_partial_overlap(self):
        self.screen.paste("red", (40, 60, 75, 95))
        box, pixels, visible = desktop.locate(self.screen, self.layer)
        self.assertEqual(box, (20, 35, 140, 125))
        self.assertEqual(visible.getpixel((10, 10)), 255)
        self.assertEqual(visible.getpixel((30, 40)), 0)
        self.assertEqual(pixels.getpixel((30, 40)), (51, 51, 51))
        rd = Mock()
        for action in [
            dict(action="click", x=30, y=40),
            dict(action="drag", x=10, y=10, toX=30, toY=40),
        ]:
            with self.assertRaises(common.Refused):
                desktop.send(rd, None, action, box, visible, {})
        self.assertFalse(rd.mock_calls)

    def test_no_guess_on_two_identical_windows(self):
        self.screen.paste(self.layer, (160, 35))
        with self.assertRaises(common.Refused):
            desktop.locate(self.screen, self.layer)

    def test_modified_control_or_modal(self):
        old = self.layer.convert("RGB")
        new = old.copy()
        new.paste("white", (45, 45, 46, 55))
        desktop.verify_target(dict(action="type"), old, new)
        new.paste("white", (40, 40, 60, 60))
        desktop.verify_target(dict(action="click", x=10, y=10), old, new)
        for args in [
            dict(action="key"),
            dict(action="click", x=45, y=45),
            dict(action="drag", x=10, y=10, toX=45, toY=45),
        ]:
            with self.assertRaises(common.Refused):
                desktop.verify_target(args, old, new)


if __name__ == "__main__":
    unittest.main()
