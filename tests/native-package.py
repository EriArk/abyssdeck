"""Offline update and host service checks. No real user data or Docker required."""

from contextlib import ExitStack
import fcntl
import importlib.util
import os
from pathlib import Path
import socket
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1] / "ops" / "linux"


def module(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


package = module(ROOT / "native_package.py")
storage = module(ROOT / "owner-server" / "storage.py")


class Updates(unittest.TestCase):
    def setUp(self):
        space = tempfile.TemporaryDirectory()
        self.addCleanup(space.cleanup)
        self.home = Path(space.name)
        self.profile = self.home / "codex-web-native-lab/state"
        self.server = self.home / ".local/share/abyssdeck/server"
        for path in [self.profile, self.server]:
            path.mkdir(parents=True, mode=0o700)

    def test_copy_integrity_with_ephemeral_sockets_and_external_symlinks(self):
        (self.profile / "file").write_text("content")
        (self.profile / "link").symlink_to(self.home / "unavailable")
        with socket.socket(socket.AF_UNIX) as sock:
            sock.bind(str(self.profile / "test.sock"))
            backup = self.home / "backup"
            package.copy_profile(self.profile, backup)
            self.assertFalse((backup / "test.sock").exists())
            self.assertTrue((backup / "link").is_symlink())
            self.assertEqual(package.manifest(self.profile), package.manifest(backup))
            (backup / "file").write_text("changed")
            self.assertNotEqual(package.manifest(self.profile), package.manifest(backup))
            with self.assertRaises(RuntimeError):
                package.copy_profile(self.profile, backup)

    def test_only_verified_owner_and_private_credentials(self):
        state = self.server / "state"
        for path in [self.profile / ".codex", self.profile / "native-adapter", state]:
            path.mkdir(mode=0o700)
        auth = self.profile / ".codex/auth.json"
        binding = self.profile / "native-adapter/binding.json"
        for path in [auth, binding]:
            path.touch(mode=0o600)
        storage.owner_profile(self.profile, state)
        auth.chmod(0o644)
        with self.assertRaises(RuntimeError):
            storage.owner_profile(self.profile, state)
        auth.unlink()
        auth.symlink_to(binding)
        with self.assertRaises(RuntimeError):
            storage.owner_profile(self.profile, state)

    def test_running_cli_vetoes_profile_copy_and_racing_start_is_excluded(self):
        with patch.object(Path, "home", return_value=self.home), ExitStack() as locks:
            with (self.server / "profile.use.lock").open("a") as live:
                fcntl.flock(live, fcntl.LOCK_SH)
                self.assertFalse(package.profile_available(self.profile, locks))
                self.assertTrue(package.profile_available(self.home / "other", locks))
            self.assertTrue(package.profile_available(self.profile, locks))
            with (self.server / "profile.use.lock").open("a") as other:
                with self.assertRaises(BlockingIOError):
                    fcntl.flock(other, fcntl.LOCK_SH | fcntl.LOCK_NB)

    def test_report_strips_private_data_and_requires_prepare_and_history(self):
        report = dict(
            compatible=True,
            build=package.BUILD,
            checks=dict(account=True, actions=True, completion=True, prepared=True),
            models=dict(count=4),
            catalog=dict(count=20),
            history=[dict(nodes=45, current=True, text="private")],
            identity="private",
        )
        self.assertNotIn("private", str(package.public_report(report)))
        self.assertTrue(package.accepted(package.public_report(report)))
        for key in report["checks"]:
            self.assertFalse(
                package.accepted(
                    package.public_report({**report, "checks": {**report["checks"], key: False}})
                )
            )
        for k, v in [
            ("history", []),
            ("build", "other"),
            ("models", {"count": True}),
            ("catalog", {"count": 0}),
            ("error", "NATIVE_PROFILE_UNAVAILABLE"),
        ]:
            self.assertFalse(package.accepted(package.public_report({**report, k: v})))


if __name__ == "__main__":
    unittest.main()
