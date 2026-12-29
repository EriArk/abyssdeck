import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { localCodex } from "./codex-local.fixture.mjs";
import { handoffFixture } from "./handoff-fixture.mjs";

// A real app-server exercises the same generated types, file system and event
// order as the desktop. Only the provider and user login are fixtures.
export async function controlsLab() {
  const home = await mkdtemp(join(tmpdir(), "deck-native-"));
  const cwd = join(home, "project"),
    requests = [];
  const server = createServer((req, res) => {
    req.resume();
    const id = randomUUID().replaceAll("-", "");
    requests.push(req.url);
    if (req.url === "/v1/responses/compact") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: "Local summary" }],
            },
          ],
        }),
      );
      return;
    }
    if (req.url !== "/v1/responses") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const event of [
      { type: "response.created", response: { id } },
      {
        type: "response.output_item.done",
        item: {
          type: "message",
          id: "msg_" + id,
          role: "assistant",
          phase: "final_answer",
          content: [{ type: "output_text", text: "Fixture answer " + requests.length }],
        },
      },
      {
        type: "response.completed",
        response: {
          id,
          status: "completed",
          output: [],
          usage: { input_tokens: 20, output_tokens: 4, total_tokens: 24 },
        },
      },
    ])
      res.write("data: " + JSON.stringify(event) + "\n\n");
    res.end();
  });
  let native, f;
  const close = async () => {
    native?.close();
    await f?.close();
    server.closeAllConnections();
    server.close();
    await rm(home, { recursive: true, force: true });
  };
  try {
    await mkdir(cwd);
    execFileSync("git", ["init", "--quiet"], { cwd });
    await writeFile(join(cwd, "README.md"), "# Fixture");
    await new Promise((resolve, reject) =>
      server.once("error", reject).listen(0, "127.0.0.1", resolve),
    );
    const launch = () => localCodex(home, cwd, server.address().port);
    native = await launch();
    const { thread } = await native.request("thread/start", {
      cwd,
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
      historyMode: "paginated",
    });
    const threadId = thread.id;
    const read = async (id = threadId) =>
      (await native.request("thread/read", { threadId: id, includeTurns: true })).thread;
    const until = async (fn) => {
      for (let step = 0; step < 150; step++) {
        if (await fn()) return;
        await delay(100);
      }
      throw Error("Local completion missing");
    };
    for (let turn = 0; turn < 2; turn++) {
      await native.request("turn/start", {
        threadId,
        input: [{ type: "text", text: "local test " + turn }],
      });
      await until(async () => {
        const { turns } = await read();
        return turns[turn]?.status === "completed";
      });
    }
    // Start cold to test non-acquiring reads and disk-only branches.
    native.close();
    native = await launch();
    f = await handoffFixture(undefined, undefined, {
      configure(config) {
        config.machines[0].type = "local-linux";
        config.machines[0].allowedProjectRoots = [cwd];
        config.projects[0].workingDirectory = cwd;
      },
    });
    const id = f.thread.id;
    f.store.db
      .prepare(
        "UPDATE threads SET origin='web',codexThreadId=?,workingDirectory=?,historyMode='paginated' WHERE id=?",
      )
      .run(threadId, cwd, id);
    f.store.setPreferences({
      machineClients: { pc: "web" },
      projectId: "project",
      threadId: id,
      view: "chat",
    });
    const methods = [];
    const original = f.rpc.request.bind(f.rpc);
    f.rpc.request = async (method, params) => {
      methods.push(method);
      if (method === "account/read") return original(method, params);
      return native.request(method, params);
    };
    const events = [];
    native.on("notification", (m, p) => {
      if (p?.threadId === threadId) events.push(m);
      f.rpc.emit("notification", m, p);
    });
    const http = (url, body) =>
      f.app.inject({
        url: "/api/" + url,
        headers: { ...f.headers, "idempotency-key": randomUUID() },
        ...(body ? { method: "POST", payload: body } : {}),
      });
    const request = async (...args) => {
      const response = await http(...args);
      if (response.statusCode !== 200)
        throw Error(args[0] + " " + response.statusCode + " " + response.body);
      return response.json();
    };
    return {
      f,
      id,
      cwd,
      home,
      threadId,
      methods,
      events,
      native,
      http,
      request,
      requests,
      read,
      close,
      until,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
