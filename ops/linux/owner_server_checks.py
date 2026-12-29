"""Check an installed owner server from the networks its clients actually use.

The engine uses the host network. Only guacd shares the private desktop bridge.
Doctor's raw per-machine availability remains useful even when a PC is off.
"""

from contextlib import closing
import errno
import ipaddress
import json
from pathlib import Path
import re
import socket
import sqlite3
import subprocess

from owner_server_activation import MACHINE, require


def gateway_check(revision):
    # No password, desktop capture, bind mounts, input or shared engine session.
    require(re.fullmatch(r"[0-9a-f]{7,40}", revision), "DESKTOP_REVISION")
    script = r"""
        import {createConnection} from 'node:net';
        process.exitCode = 1;
        const s = createConnection(5900, 'abyssdeck-owner-desktop');
        const timer = setTimeout(() => s.destroy(), 5000);
        let banner = '';
        s.on('error', () => s.destroy());
        s.on('close', () => clearTimeout(timer));
        s.on('data', bytes => {
          banner += bytes.toString('latin1');
          if (banner.length < 12) return;
          if (/^RFB 003\.00[378]\n/.test(banner)) process.exitCode = 0;
          s.destroy();
        });
    """
    subprocess.run([
        "docker", "run", "--rm", "--network", "container:codex-web-guacd",
        "--user", "1000:1000", "--cap-drop", "ALL", "--read-only",
        "--security-opt", "no-new-privileges:true", "--memory=96m", "--cpus=0.4",
        "--pids-limit=32", "codex-web-hub:" + revision,
        "node", "--input-type=module", "-e", script,
    ], check=True, timeout=30, capture_output=True)


def check_inactive(config, computer):
    # Seed projects, generated Dialogs and dynamically registered projects all
    # participate. An unknown mapping is not proof that a machine is inactive.
    known = {p["id"]: p["machineId"] for p in config["projects"]}
    known.update({"unassigned-" + m["id"]: m["id"] for m in config["machines"]})
    path = Path(config["hub"]["databasePath"]).resolve(strict=True)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        for project, machine in db.execute(
            "SELECT t.projectId,p.machineId FROM threads t "
            "LEFT JOIN catalog_projects p ON p.id=t.projectId WHERE t.activeTurnId IS NOT NULL"
        ):
            ids = {v for v in (machine, known.get(project)) if v}
            require(len(ids) == 1 and computer not in ids, "PC_ACTIVE_OR_UNKNOWN")


def offline_check(config, machine):
    # ssh -G only resolves the existing route. Require two OS-level failures to
    # the same numeric host. Refusals, timeouts, DNS and key errors stay fatal.
    ssh = machine["ssh"]
    output = subprocess.check_output([
        "docker", "exec", "codex-web-engine", "ssh", "-F", ssh["configFile"],
        "-G", "-T", "-o", "BatchMode=yes", "--", ssh["target"],
    ], timeout=10, text=True, stderr=subprocess.DEVNULL)
    options = dict(line.split(" ", 1) for line in output.splitlines() if " " in line)
    address = ipaddress.ip_address(options["hostname"])
    remote = machine["remote"]
    require("proxycommand" not in options and "proxyjump" not in options
            and not address.is_loopback and address == ipaddress.ip_address(remote["host"]),
            "PC_ROUTE_UNPROVEN")
    ports = {int(options["port"]), int(remote["port"])}
    require(len(ports) == 2, "PC_ROUTE_UNPROVEN")
    for port in sorted(ports):
        try:
            with socket.create_connection((str(address), port), timeout=6):
                raise RuntimeError("PC_REACHABLE")
        except OSError as error:
            require(error.errno in (errno.EHOSTDOWN, errno.EHOSTUNREACH, errno.ENETUNREACH),
                    "PC_ROUTE_UNPROVEN")
    check_inactive(config, machine["id"])


def assess(report, revision, schema, original, config):
    machines = config["machines"]
    require(report["format"] == 1 and report["revision"] == revision
            and report["schemaVersion"] == schema and len(report["machines"]) == len(machines),
            "DOCTOR_RELEASE")
    checks = [(c["boundary"], c["state"], c["code"]) for c in report["checks"]]
    errors = [(key, code) for key, state, code in checks if state == "error"]
    require(report["ok"] is (not errors)
            and all(state in {"ok", "error", "skipped", "warning"} for _, state, _ in checks),
            "DOCTOR_REPORT")
    positive = {key for key, state, _ in checks if state == "ok"}
    require({"database", "database-file", "results-directory", "configuration-file",
             "hub-http", "public-https", "guacd"} <= positive, "DOCTOR_HUB")
    require([m["id"] for m in machines if m.get("ownerServer")] == [MACHINE], "DOCTOR_OWNER")
    offline = []
    for index, machine in enumerate(machines, 1):
        label = "machine-" + str(index)
        require(report["machines"][index-1]["id"] == label, "DOCTOR_MACHINE_ORDER")
        ssh = (label + "/ssh", "SSH_UNREACHABLE")
        tcp = (label + "/remote-tcp", "REMOTE_TCP")
        if machine.get("ownerServer"):
            require(machine["remote"] == dict(provider="vnc", host="abyssdeck-owner-desktop",
                    port=5900, passwordSecret="ABYSSDECK_OWNER_VNC"), "DOCTOR_DESKTOP_TARGET")
            require(all(label + "/" + name in positive for name in (
                "ssh", "codex-executable", "app-server-stdio", "codex-login", "models",
                "remote-secret")), "DOCTOR_SERVER")
            if tcp in errors:
                errors.remove(tcp)
            else:
                require(tcp[0] in positive, "DOCTOR_DESKTOP_CHECK")
        elif ssh in errors and tcp in errors:
            require(machine["type"] in ("ssh-linux", "ssh-windows")
                    and [m for m in original["machines"] if m["id"] == machine["id"]] == [machine],
                    "DOCTOR_PC_CHANGED")
            offline.append((label, machine))
            errors.remove(ssh)
            errors.remove(tcp)
    require(not errors, "DOCTOR_FAILURE")
    gateway_check(revision)
    for _, machine in offline:
        offline_check(config, machine)
    return dict(doctorOk=report["ok"], publicHealth=True, gatewayVnc=True,
                offlineComputers=[label for label, _ in offline],
                warnings=[code for _, state, code in checks if state == "warning"])


def verify(state, revision, schema, original):
    config = json.loads((state / "config.json").read_text())
    result = subprocess.run([
        "docker", "exec", "codex-web-engine", "node", "dist/doctor.js",
        "--config", "/config/config.json", "--json", "--public",
    ], capture_output=True)
    require(result.returncode in (0, 1), "DOCTOR_EXECUTION")
    report = json.loads(result.stdout)
    require(report["ok"] is (result.returncode == 0), "DOCTOR_EXIT")
    return assess(report, revision, schema, original, config)
