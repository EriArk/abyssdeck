"""Read local Codex inventory via the installed AbyssDeck bridge. No thread acquisition."""

import itertools
import json
import os
from pathlib import Path
import subprocess
import sys


def audit(request, cwd, thread):
    project = dict(cwds=[cwd])
    scope = dict(threadId=thread) if thread else {}
    print("Scope:", "current thread" if thread else "machine", flush=True)
    for method, params in [
        ("skills/list", dict(project, forceReload=False)),
        ("plugin/installed", project),
        ("app/installed", dict(scope, forceRefresh=False)),
        ("hooks/list", project),
        ("model/list", dict(limit=100)),
        ("permissionProfile/list", {}),
        ("mcpServerStatus/list", dict(scope, limit=100, detail="toolsAndAuthOnly")),
    ]:
        response = request(method, params)
        if response is None:
            continue
        data = response.get("data", [])
        try:
            if method == "skills/list":
                row = next(item for item in data if item["cwd"] == cwd)
                detail = dict(
                    enabled=sum(bool(s["enabled"]) for s in row["skills"]),
                    errors=len(row.get("errors", [])),
                )
            elif method == "plugin/installed":
                detail = {
                    m["name"]: sum(bool(p["installed"] and p["enabled"]) for p in m["plugins"])
                    for m in response["marketplaces"]
                }
            elif method == "app/installed":
                apps = response["apps"]
                detail = dict(
                    installed=len(apps),
                    enabled=sum(a["enabled"] for a in apps),
                    callable=sum(a["callable"] for a in apps),
                )
            elif method == "hooks/list":
                row = next(item for item in data if item["cwd"] == cwd)
                detail = dict(hooks=len(row["hooks"]), errors=len(row.get("errors", [])))
            elif method == "mcpServerStatus/list":
                detail = [
                    (s["name"], s.get("runtimeStatus"), len(s.get("tools") or {}))
                    for s in response["data"]
                ]
            else:
                detail = [v["id"] for v in response["data"] if not v.get("hidden")]
            print(
                method,
                json.dumps(detail, ensure_ascii=False),
                "(partial)" if response.get("nextCursor") else "",
                flush=True,
            )
        except (KeyError, TypeError, StopIteration):
            print(method, "unrecognized or missing project data", flush=True)


def main():
    bridge = Path.home() / ".local/share/abyssdeck/bridge/codex-socket-bridge.mjs"
    command = [
        "/usr/lib/chatgpt/resources/node",
        str(bridge),
        f"/run/user/{os.getuid()}/abyssdeck/codex.sock",
    ]
    child = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    ids = itertools.count(1)

    def request(method, params, notify=False):
        msg = dict(jsonrpc="2.0", method=method, params=params)
        if not notify:
            msg["id"] = next(ids)
        print(json.dumps(msg), file=child.stdin, flush=True)
        if notify:
            return
        for line in child.stdout:
            response = json.loads(line)
            if response.get("id") != msg["id"] or "method" in response:
                continue
            if "error" in response:
                print(method, "unavailable", response["error"]["code"], flush=True)
                return None
            return response["result"]
        sys.exit("Codex bridge disconnected")

    try:
        info = request(
            "initialize", dict(clientInfo=dict(name="abyssdeck_inventory", version="1.0"))
        )
        if info is None:
            sys.exit("Could not initialize")
        print(info.get("userAgent", "")[:80])
        request("initialized", {}, notify=True)
        audit(request, os.getcwd(), os.getenv("CODEX_THREAD_ID"))
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=6)
        except subprocess.TimeoutExpired:
            child.terminate()
            child.wait()


if __name__ == "__main__":
    main()
