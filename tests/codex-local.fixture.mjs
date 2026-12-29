import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { CodexClient } from "../packages/codex/dist/index.js";

// Opt-in tests only. The process gets a fresh home, no credentials, no
// inherited project configuration and an exclusively loopback provider.
export async function localCodex(home, project, port = 1) {
  const cli = process.env.ABYSSDECK_TEST_CODEX;
  if (!cli || !isAbsolute(cli)) throw Error("Set ABYSSDECK_TEST_CODEX to a local Codex executable");
  const profile = join(home, ".codex");
  await mkdir(profile, { recursive: true });
  await writeFile(
    join(profile, "config.toml"),
    [
      'model_provider = "fixture"',
      'model = "gpt-5.4"',
      'approval_policy = "on-request"',
      'sandbox_mode = "workspace-write"',
      "[model_providers.fixture]",
      'name = "fixture"',
      'base_url = "http://127.0.0.1:' + port + '/v1"',
      'wire_api = "responses"',
      "requires_openai_auth = false",
      "request_max_retries = 0",
      "stream_max_retries = 0",
      "",
    ].join("\n"),
  );
  const disabled = "http://127.0.0.1:1";
  const child = spawn(cli, ["app-server", "--listen", "stdio://"], {
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
    cwd: project,
    env: {
      HOME: home,
      CODEX_HOME: profile,
      PATH: "/usr/bin:/bin",
      LANG: "C.UTF-8",
      http_proxy: disabled,
      https_proxy: disabled,
      no_proxy: "127.0.0.1,localhost",
    },
  });
  const client = new CodexClient(child, 15000);
  try {
    await client.initialize();
    return client;
  } catch (error) {
    client.close();
    throw error;
  }
}
