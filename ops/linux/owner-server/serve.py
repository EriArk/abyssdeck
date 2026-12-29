"""Run the host client with desktop integrations scoped to this process."""

import json
import os
from pathlib import Path
import tomllib


def command(home, run, cfg, graphical):
    base=home/".local/share/abyssdeck/server"
    cli=base/"node_modules/.bin/codex"
    argv=[str(cli),"app-server","--listen","unix://"+str(run/"codex.sock")]
    servers=cfg.get("mcp_servers",{})
    # The Electron-only native pipe is not present on the host. Never change
    # the GUI client's own configuration or impersonate that pipe.
    node=servers.get("node_repl",{}).get("command","")
    if node.startswith("/") and not Path(node).is_file():
        argv+=["-c","mcp_servers.node_repl.enabled=false"]
    if graphical:
        for channel in ("browser","computer_use"):
            key="codexweb_"+channel
            if key in servers:
                raise RuntimeError("Unexpected MCP registration")
            fixed=["exec","-i","--user","1000:1000","abyssdeck-owner-desktop",
                   "/usr/bin/python3","-B","/opt/desktop/mcp.py",channel]
            argv+=["-c",f'mcp_servers.{key}={{command="/usr/bin/docker",args={json.dumps(fixed)},enabled=true,startup_timeout_sec=15,tool_timeout_sec=60}}']
    return argv


if __name__=="__main__":
    home=Path.home()
    base=Path(__file__).parent
    cfg=Path(os.environ["CODEX_HOME"])/"config.toml"
    args=command(home,Path("/run/user")/str(os.getuid())/"abyssdeck-server",
                 tomllib.loads(cfg.read_text()) if cfg.is_file() else {},(base/"desktop.json").is_file())
    os.execv(args[0],args)
