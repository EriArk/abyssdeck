"""Check the existing owner session. Never initiate a second authorization."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


def run(idle=False, tools=False):
    child = subprocess.Popen(
        [
            "/usr/bin/node",
            Path(__file__).with_name("codex-socket-bridge.mjs"),
            f"/run/user/{os.getuid()}/abyssdeck-server/codex.sock",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )

    def write(method, params, number=None):
        body = dict(method=method, params=params, jsonrpc="2.0")
        if number is not None:
            body["id"] = number
        print(json.dumps(body), file=child.stdin, flush=True)

    def response(method, params, number):
        write(method, params, number)
        for line in child.stdout:
            item = json.loads(line)
            if item.get("id") == number and "method" not in item:
                if "error" in item:
                    sys.exit(
                        "Codex не подтвердил запрос. Проверь доступность службы и профиль GPT."
                    )
                return item["result"]
        sys.exit("Соединение с Codex закрылось.")

    try:
        response("initialize", dict(clientInfo=dict(name="abyssdeck_server", version="1.0"), capabilities=dict(experimentalApi=True)), 1)
        write("initialized", {})
        account = response("account/read", dict(refreshToken=False), 2)
        if (account.get("account") or {}).get("type") != "chatgpt":
            sys.exit("Нет активного входа ChatGPT. Проверь профиль GPT на сервере.")
        models = response("model/list", {"limit": 50}, 3).get("data", [])
        if not models:
            sys.exit("Сервер отвечает, но не вернул доступных моделей.")
        print(
            f"Сервер подключён через существующий вход ChatGPT. Доступно моделей — {len(models)}."
        )
        if idle:
            loaded=response("thread/loaded/list",dict(limit=1),4)
            if loaded.get("data") != [] or loaded.get("nextCursor"):
                sys.exit("Codex удерживает загруженные диалоги.")
            print("Загруженных диалогов нет.")
        if tools:
            projects=response("project/list",dict(limit=1),5)
            if not isinstance(projects.get("data"),list):
                sys.exit("Не удалось проверить каталог проектов.")
            cfg=json.loads(Path(__file__).with_name("storage.json").read_text())
            cwd=Path(cfg["mount"])/"abyssdeck-server/Projects/Workspace"
            if not response("fs/getMetadata",{"path":str(cwd)},6).get("isDirectory"):
                sys.exit("Нет доступа к рабочей папке.")
            print("Проекты и рабочая папка доступны.")
            items=response("mcpServerStatus/list",dict(limit=100,detail="toolsAndAuthOnly"),7).get("data",[])
            desktop={s["name"]:len(s.get("tools") or {}) for s in items if s["name"] in ("codexweb_browser","codexweb_computer_use")}
            print("Инструменты рабочего стола", desktop)
            if desktop!={"codexweb_browser":4,"codexweb_computer_use":5}:
                sys.exit("Не все инструменты доступны.")
    finally:
        child.stdin.close()
        try:
            child.wait(timeout=6)
        except subprocess.TimeoutExpired:
            child.terminate()
            child.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--idle",action="store_true")
    parser.add_argument("--tools",action="store_true")
    args=parser.parse_args()
    run(args.idle,args.tools)
