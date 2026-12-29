"""Exact first activation of the original owner's direct server connection."""

import json
import os
from pathlib import Path
import subprocess
import sys

MACHINE="hub-host"
PROJECT="owner-server-workspace"


def require(value, code):
    if not value:
        raise RuntimeError(code)


def candidate(state, original, root):
    """Preserve every device, client and project. Never create a second host credential."""
    home=state.parent.parent
    base=home/".local/share/abyssdeck/server"
    require(original.get("team",{}).get("enabled") and original.get("nativeGpt"),"OWNER_TEAM_REQUIRED")
    require(state==home/"services/codex-web" and root.is_absolute()
            and root.name=="abyssdeck-server" and ".." not in root.parts,"OWNER_STORAGE")
    devices=[d for d in original["devices"] if d["id"]==MACHINE]
    require(len(devices)==1 and devices[0].get("platform")=="linux"
            and not devices[0].get("workspaceMachineId") and
            devices[0].get("ssh")==dict(target=MACHINE,configFile=str(state/"ssh/config")),
            "DIRECT_OWNER_DEVICE_REQUIRED")
    require(not any(m["id"]==MACHINE or m.get("ownerServer") or m.get("ssh",{}).get("target")==MACHINE
                    for m in original["machines"]),"OWNER_MACHINE_EXISTS")
    require(not any(p["id"]==PROJECT or p["machineId"]==MACHINE for p in original["projects"]),"OWNER_PROJECT_EXISTS")
    machine=dict(id=MACHINE,name=devices[0]["name"],type="ssh-linux",ownerServer=True,
                 ssh=devices[0]["ssh"].copy(),allowedProjectRoots=[str(root/"Projects")],
                 codex=dict(command=str(base/"node_modules/.bin/codex"),persistent=True,
                            launcher=str(base/"codex-socket-bridge.mjs"),activityNode="/usr/bin/node",
                            sqliteHome=str(base/"state"),
                            appServerSocket="/run/user/1000/abyssdeck-server/codex.sock"),
                 remote=dict(provider="vnc",host="abyssdeck-owner-desktop",port=5900,
                             passwordSecret="ABYSSDECK_OWNER_VNC"))
    project=dict(id=PROJECT,machineId=MACHINE,name="Рабочая папка",
                 workingDirectory=str(root/"Projects/Workspace"),enabled=True)
    return dict(original,machines=original["machines"]+[machine],projects=original["projects"]+[project])


def verify_host(state,config,layout):
    home=Path.home()
    require(os.getuid()==1000 and home/"services/codex-web"==state,"OWNER_INSTALLATION")
    base=home/".local/share/abyssdeck/server"
    def local(command):
        return subprocess.check_output(command,text=True,timeout=70).strip()
    root=Path(local([sys.executable,"-B",str(base/"storage.py"),"check"]))
    require(root.resolve(strict=True)==root,"OWNER_STORAGE_CHANGED")
    candidate(state,config,root)
    profile=home/"codex-web-native-lab/state/native-adapter/binding.json"
    binding=json.loads(profile.read_text())
    native=config["nativeGpt"]
    require(binding["userId"]==native["userId"]==layout["ownerId"] and
            binding["accountFingerprint"]==native["accountFingerprint"],"OWNER_BINDING_MISMATCH")
    for service in ["abyssdeck-server-codex.service","abyssdeck-server-desktop.service"]:
        for op,expected in [("is-enabled","enabled"),("is-active","active")]:
            require(local(["systemctl","--user",op,service])==expected,"OWNER_SERVICE_NOT_READY")
    local([sys.executable,"-B",str(base/"desktop_host.py"),"check"])
    env=(state/"remote.env").read_text().splitlines()
    key=(base/"desktop.access").read_text().strip()
    require([l for l in env if l.startswith("ABYSSDECK_OWNER_VNC=")]==["ABYSSDECK_OWNER_VNC="+key]
            and len(key)==8,"OWNER_DISPLAY_ACCESS")
    local(["docker","exec","codex-web-engine","ssh","-F",str(state/"ssh/config"),"-T",
           "-o","BatchMode=yes","-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=8",
           MACHINE,'python3 -B "$HOME/.local/share/abyssdeck/server/login.py" --check --tools'])
    return root
