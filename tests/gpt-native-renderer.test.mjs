import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { nativeActivity } from "../ops/gpt-native/public-activity.mjs";
import { nativeRead } from "../ops/gpt-native/renderer-read.mjs";

const conversationId = "10000000-0000-4000-8000-000000000001";
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("exact receipt read tolerates the same slow history as the visible conversation", async (t) => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(1, "Parent", { end_turn: true });
  f.node(2, "prompt", { id: id(2), author: { role: "user" } });
  f.node(3, "Answer", { end_turn: true });
  const get = f.service.kWt.safeGet;
  let calls = 0;
  f.service.kWt.safeGet = async (...args) => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 350));
    return get(...args);
  };
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => timeout(ms / 100));
  const result = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(2),
    parentId: id(1),
    text: "prompt",
  });
  assert.equal(result.state, "completed");
  assert.equal(calls, 1);
});

test("failed public output survives and later canonical completion replaces its incomplete state", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(1, "Question", { author: { role: "user" } });
  f.node(2, "Available partial answer", { status: "finished_partial_completion", end_turn: true });
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  assert.equal(first.graph.mapping[id(2)].message.metadata.codex_incomplete, true);
  f.conversation.mapping[id(2)].message.status = "finished_successfully";
  f.conversation.mapping[id(2)].message.content.parts = ["Completed answer"];
  [...f.runtime[Symbol.for("codex-web.native-history")].values()][0].at -= 16000;
  const delta = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(delta.kind, "delta");
  assert.equal(delta.graph.mapping[id(2)].message.metadata.codex_incomplete, undefined);
  assert.equal(delta.graph.mapping[id(2)].message.metadata.is_complete, true);
  assert.deepEqual(Object.keys(delta.graph.mapping), [id(2)]);
});

test("a hidden error marks only its exact turn and never the preceding successful answer", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(1, "Previous final", { end_turn: true });
  f.node(2, "New question", { author: { role: "user" } });
  f.node(3, "Partial text", { status: "in_progress" });
  f.node(4, "PRIVATE", {
    author: { role: "system" },
    metadata: { is_error: true },
    content: { content_type: "error" },
  });
  const graph = await f.read({
    operation: "readConversationGraph",
    conversationId,
    accountFingerprint,
  });
  assert.equal(graph.mapping[id(1)].message.metadata.codex_incomplete, undefined);
  assert.equal(graph.mapping[id(3)].message.metadata.codex_incomplete, true);
  assert.equal(graph.mapping[id(4)].message, null);
});

test("slow history outlives the former 15-second deadline without a second request", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const original = f.service.kWt.safeGet;
  f.service.kWt.safeGet = async (...args) => {
    await new Promise((resolve) => setTimeout(resolve, 16000));
    assert.equal(args[1].signal.aborted, false);
    return original(...args);
  };
  const result = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint,
  });
  assert.equal(result.conversationId, conversationId);
  assert.equal(f.calls.length, 1);
});

test("updated native build retains account binding and reports its actual version", async () => {
  const f = fixture();
  const before = await f.binding();
  f.runtime.electronBridge.getSentryInitOptions = () => ({ appVersion: "26.928.31416" });
  const account = await f.read({ operation: "inspectAccount" });
  assert.equal(account.build, "26.928.31416");
  assert.equal(account.accountFingerprint, before);
  const result = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint: before,
  });
  assert.equal(result.conversationId, conversationId);
});
test("identical full upstream responses reuse projection while old edits invalidate it", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  for (let n = 2; n <= 300; n++) f.node(n, "Long public answer ".repeat(100));
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  const cache = f.runtime[Symbol.for("codex-web.native-history")];
  const entry = () => [...cache.values()][0];
  const prior = entry().value;
  entry().at -= 16000;
  const same = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(same.kind, "unchanged");
  assert.equal(entry().value, prior, "identical 200 keeps parsed graph and public projection");
  assert.equal(f.calls.length, 2, "no upstream bandwidth reduction is claimed");
  f.conversation.mapping[id(1)].message.content.parts = ["edited old message"];
  entry().at -= 16000;
  const changed = await f.read({ ...request, revision: first.revision }, true);
  assert.notEqual(entry().value, prior);
  assert.equal(changed.kind, "delta");
  assert.equal(changed.graph.mapping[id(1)].message.content.parts[0], "edited old message");
});
function fixture() {
  const account = { accountId: "account-a", userId: "user-a", authenticatedUserId: "user-a" };
  const runtime = {
    crypto: webcrypto,
    electronBridge: { getSentryInitOptions: () => ({ appVersion: "26.915.31945" }) },
  };
  const conversation = { conversation_id: conversationId, current_node: id(1), mapping: {} };
  const calls = [];
  const service = {
    M9: {
      accessInputs: { readAccountInfo: async () => ({ status: "ready", data: { ...account } }) },
    },
    kWt: {
      safeGet: async (route, options) => {
        calls.push({ route, options });
        return conversation;
      },
    },
  };
  let parameters;
  service.kWt.getRequestTarget = (route, options) => {
    parameters = options.parameters;
    return { url: route, headers: {} };
  };
  service.$rn = {
    getInstance: () => ({
      fetch: async (route, options) => {
        assert.equal(options.retry, false);
        assert.equal(
          Object.getPrototypeOf(options.headers),
          Object.prototype,
          "native bridge requires a serializable header record",
        );
        const value = await service.kWt.safeGet(route, {
          parameters,
          expectedIdentity: options.expectedIdentity,
          signal: options.signal,
        });
        return new Response(JSON.stringify(value));
      },
    }),
  };
  const load = async () => service;
  const read = (request, cached = false) => {
    if (!cached) runtime[Symbol.for("codex-web.native-history")]?.clear();
    return nativeRead(request, load, runtime, nativeActivity);
  };
  const node = (n, text, extra = {}) => {
    const message = {
      id: `message-${n}`,
      author: { role: "assistant" },
      recipient: "all",
      channel: "final",
      content: { content_type: "text", parts: [text] },
      status: "finished_successfully",
      ...extra,
    };
    conversation.mapping[id(n)] = { id: id(n), parent: n > 1 ? id(n - 1) : null, message };
    conversation.current_node = id(n);
  };
  const binding = async () => (await read({ operation: "inspectAccount" })).accountFingerprint;
  node(1, "visible");
  return { account, runtime, conversation, calls, service, read, node, binding };
}

test("multi-megabyte story history keeps the latest native turns and revision updates", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  for (let n = 2; n <= 100; n++) f.node(n, "Chapter text ".repeat(4000));
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) > 4 * 1024 ** 2);
  assert.equal(first.graph.current_node, id(100));
  const entry = [...f.runtime[Symbol.for("codex-web.native-history")].values()][0];
  entry.at -= 16000;
  f.node(101, "New native mobile answer");
  const next = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(next.kind, "delta");
  assert.equal(next.graph.current_node, id(101));
  assert.equal(next.graph.mapping[id(101)].message.content.parts[0], "New native mobile answer");
});

test("parallel readers share a still-pending history beyond cache expiry and preserve account checks", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const original = f.service.kWt.safeGet;
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  f.service.kWt.safeGet = async (...args) => {
    entered.resolve();
    await release.promise;
    return original(...args);
  };
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  const a = f.read(request, true);
  await entered.promise;
  for (const entry of f.runtime[Symbol.for("codex-web.native-history")].values())
    entry.at = Date.now() - 301000;
  const b = f.read(request, true);
  release.resolve();
  const values = await Promise.all([a, b]);
  assert.deepEqual(values[0], values[1]);
  assert.equal(f.calls.length, 1);
});

test("conditional canonical history reuses exact bytes on 304 and refreshes on changed validator", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const requests = [];
  let changed = false;
  f.service.$rn.getInstance = () => ({
    fetch: async (url, options) => {
      assert.equal(Object.getPrototypeOf(options.headers), Object.prototype);
      const validator = options.headers["If-None-Match"] ?? null;
      requests.push(validator);
      assert.deepEqual(options.expectedIdentity, { accountId: "account-a", userId: "user-a" });
      if (validator === '"a"' && !changed)
        throw Object.assign(new Error("Not Modified"), { status: 304, responseStatus: 304 });
      return new Response(JSON.stringify(f.conversation), {
        headers: { etag: changed ? '"b"' : '"a"' },
      });
    },
  });
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  const expire = () => {
    for (const entry of f.runtime[Symbol.for("codex-web.native-history")].values())
      entry.at -= 16000;
  };
  expire();
  const same = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(same.kind, "unchanged");
  changed = true;
  f.node(2, "new response");
  expire();
  const updated = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(updated.kind, "delta");
  assert.deepEqual(Object.keys(updated.graph.mapping), [id(2)]);
  assert.deepEqual(requests, [null, '"a"', '"a"']);
  f.runtime[Symbol.for("codex-web.native-history")].clear();
  await f.read(request, true);
  assert.equal(requests.at(-1), null, "invalidated snapshots cannot validate another response");
});

test("canonical graph keeps public action categories and generated images, excluding tool bodies", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, JSON.stringify({ path: "/mcp/github/search", args: { secret: "PRIVATE" } }), {
    id: id(92),
    recipient: "api_tool.call_tool",
    channel: "analysis",
  });
  f.node(3, "PRIVATE image output", {
    id: id(93),
    author: { role: "tool", name: "image_gen" },
    metadata: { image_gen_title: "Picture" },
    content: {
      content_type: "multimodal_text",
      parts: [
        { content_type: "image_asset_pointer", asset_pointer: "file-service://file-picture" },
      ],
    },
  });
  const graph = await f.read({
    operation: "readConversationGraph",
    conversationId,
    accountFingerprint,
  });
  assert.equal(graph.mapping[id(2)].message.metadata.codex_activity, "search");
  assert.equal(
    graph.mapping[id(3)].message.content.parts[0].asset_pointer,
    "file-service://file-picture",
  );
  assert.doesNotMatch(JSON.stringify(graph), /PRIVATE|args/);
});

test("stopped native turns finish without exposing hidden terminal content", async () => {
  for (const terminal of [
    { status: "finished_partial_completion", end_turn: true },
    { metadata: { finish_details: { type: "interrupted" } } },
    { metadata: { is_error: true } },
  ]) {
    const f = fixture(),
      accountFingerprint = await f.binding();
    f.node(2, "prompt", { id: id(90), author: { role: "user" } });
    f.node(3, "public update", { channel: "commentary", end_turn: false });
    f.node(4, "private content", { channel: "analysis", end_turn: false, ...terminal });
    const result = await f.read({
      operation: "readSubmission",
      conversationId,
      accountFingerprint,
      userMessageId: id(90),
      parentId: id(1),
      text: "prompt",
    });
    assert.equal(result.state, "cancelled");
    assert.deepEqual(
      result.messages.map((m) => m.text),
      ["public update"],
    );
  }
});

test("a subsequent turn preserves old delivery without borrowing its answer", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "old prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "old update", { channel: "commentary", end_turn: false });
  f.node(4, "new prompt", { author: { role: "user" } });
  f.node(5, "new answer", { end_turn: true });
  const result = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "old prompt",
  });
  assert.equal(result.state, "cancelled");
  assert.deepEqual(
    result.messages.map((m) => m.text),
    ["old update"],
  );
});

test("submission readback requires exact ID, parent, unchanged text and a public final end-turn", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "same prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "public commentary", { channel: "commentary", end_turn: false });
  const request = {
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "same prompt",
  };
  assert.equal((await f.read(request)).state, "running");
  f.node(4, "hidden", { channel: "analysis", end_turn: true });
  assert.deepEqual(
    (await f.read(request)).messages.map((x) => x.text),
    ["public commentary"],
  );
  f.node(4, "", {
    channel: "analysis",
    end_turn: true,
    content: { content_type: "reasoning_recap", content: "Public summary with available work" },
  });
  const summary = await f.read(request);
  assert.equal(summary.state, "running", "a public summary is never a successful final receipt");
  assert.equal(summary.messages.at(-1).channel, "commentary");
  f.node(5, "answer", { end_turn: true });
  assert.equal((await f.read(request)).state, "completed");
  assert.equal((await f.read({ ...request, userMessageId: id(91) })).state, "unknown");
  await assert.rejects(f.read({ ...request, parentId: id(5) }), /SUBMISSION_MISMATCH/);
  await assert.rejects(f.read({ ...request, text: "different" }), /SUBMISSION_MISMATCH/);
  f.node(6, "same prompt", { author: { role: "user" } });
  assert.equal((await f.read(request)).state, "completed");
});

test("receipt replies resolve public sources without exposing markers or changing submitted text", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const marker = "\ue200cite\ue202turn0search3\ue202turn0search4\ue201";
  f.node(2, "prompt " + marker, { id: id(90), author: { role: "user" } });
  f.node(3, "Answer " + marker, {
    end_turn: true,
    metadata: {
      content_references: [
        {
          type: "grouped_webpages",
          matched_text: marker,
          items: [
            { url: "https://example.com/source", attribution: "Source" },
            { url: "javascript:alert(1)", title: "Unsafe" },
          ],
        },
      ],
    },
  });
  const result = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "prompt " + marker,
  });
  assert.equal(result.state, "completed");
  assert.equal(result.messages[0].text, 'Answer [Source](<https://example.com/source> "Источник")');
  assert.equal(f.calls.length, 1, "source formatting does not request history again");
});

test("long-running receipts remain confirmed beyond a twenty-message page", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "long task", { id: id(90), author: { role: "user" } });
  for (let n = 3; n <= 42; n++)
    f.node(n, `progress-${n}`, { channel: "commentary", end_turn: false });
  const request = {
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "long task",
  };
  const running = await f.read(request);
  assert.equal(running.state, "running");
  assert.equal(running.messages.length, 20);
  f.node(43, "done", { end_turn: true });
  assert.equal((await f.read(request)).state, "completed");
  await assert.rejects(f.read({ ...request, text: "different" }), /SUBMISSION_MISMATCH/);
  f.node(44, "next task", { author: { role: "user" } });
  assert.equal((await f.read(request)).state, "completed");
});

test("canonical attachment identity survives JSON key order, rejecting substituted files and image pointers", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const native = {
    id: "file-image",
    name: "image.png",
    mimeType: "image/png",
    size: 100,
    width: 32,
    height: 16,
    source: "local",
  };
  const content = {
    parts: [
      {
        width: 32,
        height: 16,
        size_bytes: 100,
        content_type: "image_asset_pointer",
        asset_pointer: "file-service://file-image",
      },
      "prompt",
    ],
    content_type: "multimodal_text",
  };
  f.node(2, "prompt", {
    id: id(90),
    author: { role: "user" },
    content,
    metadata: {
      attachments: [{ id: native.id, name: native.name, mime_type: native.mimeType, size: 100 }],
    },
  });
  f.node(3, "answer", { end_turn: true });
  const input = {
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "prompt",
    attachments: [{ id: id(99), sha256: "a".repeat(64), native }],
  };
  assert.equal((await f.read(input)).state, "completed");
  content.parts[0].asset_pointer = "file-service://different";
  await assert.rejects(f.read(input), /SUBMISSION_MISMATCH/);
  content.parts[0].asset_pointer = "file-service://file-image";
  f.conversation.mapping[id(2)].message.metadata.attachments[0].id = "different";
  await assert.rejects(f.read(input), /SUBMISSION_MISMATCH/);
});

test("new Chat proof rejects previous user history and project/Work association", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "answer", { end_turn: true });
  const input = {
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "prompt",
    newChat: true,
  };
  assert.equal((await f.read(input)).state, "completed");
  f.conversation.gizmo_id = "g-project";
  await assert.rejects(f.read(input), /SUBMISSION_MISMATCH/);
  delete f.conversation.gizmo_id;
  f.conversation.conversation_origin = "tpp";
  await assert.rejects(f.read(input), /SUBMISSION_MISMATCH/);
  delete f.conversation.conversation_origin;
  f.node(1, "earlier", { author: { role: "user" } });
  f.conversation.current_node = id(3);
  await assert.rejects(f.read(input), /SUBMISSION_MISMATCH/);
});

test("bounded native catalog binds principal, preserves page order and strips unrecognized data", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding(),
    now = new Date().toISOString();
  const items = Array.from({ length: 20 }, (_, n) => ({
    id: id(n),
    title: `Chat ${n}`,
    create_time: now,
    update_time: now,
    secret: "private",
  }));
  f.service.kWt.safeGet = async (route, options) => {
    assert.equal(route, "/conversations");
    assert.deepEqual(options.expectedIdentity, { accountId: "account-a", userId: "user-a" });
    assert.equal(options.parameters.query.limit, 20);
    assert.equal(options.parameters.query.offset, 20);
    return { items, secret: "private" };
  };
  const page = await f.read({ operation: "readCatalog", offset: 20, accountFingerprint });
  assert.equal(page.nextOffset, 40);
  assert.deepEqual(
    page.items.map((x) => x.id),
    items.map((x) => x.id),
  );
  assert.doesNotMatch(JSON.stringify(page), /private|secret/);
  items[1].id = items[0].id;
  await assert.rejects(
    f.read({ operation: "readCatalog", offset: 20, accountFingerprint }),
    /INVALID_CATALOG/,
  );
  await assert.rejects(
    f.read({ operation: "readCatalog", offset: -1, accountFingerprint }),
    /INVALID_REQUEST/,
  );
});

test("creation lookup after renderer loss checks exact first user identity, never title or same prompt", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding(),
    createdAfter = Date.now(),
    now = new Date(createdAfter).toISOString();
  f.node(2, "same prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "answer", { end_turn: true });
  const items = [
    { id: conversationId, title: "unrelated title", create_time: now, update_time: now },
  ];
  let reads = 0;
  f.service.kWt.safeGet = async (route, options) => {
    assert.deepEqual(options.expectedIdentity, { accountId: "account-a", userId: "user-a" });
    if (route === "/conversations") return { items };
    reads++;
    return f.conversation;
  };
  const input = {
    operation: "findCreation",
    accountFingerprint,
    createdAfter,
    userMessageId: id(90),
    parentId: id(1),
    text: "same prompt",
  };
  assert.deepEqual(await f.read(input), { conversationId });
  assert.deepEqual(await f.read({ ...input, userMessageId: id(91) }), { conversationId: null });
  await assert.rejects(f.read({ ...input, text: "changed" }), /SUBMISSION_MISMATCH/);
  const previous = reads;
  for (let n = 1; n < 6; n++) items.push({ ...items[0], id: id(100 + n) });
  assert.deepEqual(await f.read(input), { conversationId: null });
  assert.equal(reads, previous);
  items.splice(1);
  f.service.kWt.safeGet = async () => {
    f.account.userId = "other";
    return { items };
  };
  await assert.rejects(f.read(input), /ACCOUNT_CHANGED/);
});

test("native reader uses fresh typed service with exact principal and no title navigation", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  assert.equal((await f.read(request)).messages[0].text, "visible");
  f.node(2, "new response");
  assert.equal((await f.read(request)).messages.at(-1).text, "new response");
  assert.equal(f.calls.length, 2);
  for (const call of f.calls) {
    assert.equal(call.route, "/conversation/{conversation_id}");
    assert.deepEqual(call.options.expectedIdentity, { accountId: "account-a", userId: "user-a" });
    assert.equal(call.options.parameters.path.conversation_id, conversationId);
    assert.equal(call.options.retry, undefined);
  }
});

test("wrong build, missing identity and invalid requests fail before a history read", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  await assert.rejects(f.read({ ...request, conversationId: "../../other" }), /INVALID_REQUEST/);
  await assert.rejects(f.read({ ...request, operation: "send" }), /READ_ONLY/);
  f.runtime.electronBridge.getSentryInitOptions = () => ({ appVersion: "future" });
  await assert.rejects(f.read(request), /UNSUPPORTED_BUILD/);
  f.runtime.electronBridge.getSentryInitOptions = () => ({ appVersion: "26.915.31945" });
  f.account.userId = "";
  await assert.rejects(f.read(request), /ACCOUNT_UNAVAILABLE/);
  assert.equal(f.calls.length, 0);
});

test("account changes before and during reads discard content, never rebind automatically", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  f.account.accountId = "other";
  await assert.rejects(f.read(request), /ACCOUNT_MISMATCH/);
  assert.equal(f.calls.length, 0);
  f.account.accountId = "account-a";
  f.service.kWt.safeGet = async () => {
    f.account.userId = "other";
    return f.conversation;
  };
  await assert.rejects(f.read(request), /ACCOUNT_CHANGED/);
});

test("only public current-branch messages cross the renderer boundary", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "hidden analysis", { channel: "analysis" });
  f.node(3, "hidden system", { author: { role: "system" } });
  f.node(4, "hidden internal tool", { recipient: "python" });
  f.node(5, "hidden metadata", { metadata: { is_visually_hidden_from_conversation: true } });
  f.node(6, "public progress", { channel: "commentary" });
  f.node(7, "public final");
  f.node(8, "off branch");
  f.conversation.current_node = id(7);
  const result = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint,
  });
  assert.deepEqual(
    result.messages.map((m) => m.text),
    ["visible", "public progress", "public final"],
  );
  assert.equal(result.messages[1].channel, "commentary");
  assert.equal(JSON.stringify(result).includes("hidden"), false);
  assert.equal(result.currentNode, id(7));
});

test("twenty-message paging uses exact ancestor cursors and retains distinct messages", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  for (let n = 2; n <= 45; n++) f.node(n, "same text");
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  const first = await f.read(request),
    second = await f.read({ ...request, before: first.before }),
    third = await f.read({ ...request, before: second.before });
  assert.deepEqual(
    [first.messages.length, second.messages.length, third.messages.length],
    [20, 20, 5],
  );
  assert.equal(
    new Set([...first.messages, ...second.messages, ...third.messages].map((m) => m.id)).size,
    45,
  );
  assert.equal(third.before, null);
  await assert.rejects(f.read({ ...request, before: id(99) }), /CURSOR_NOT_ON_BRANCH/);
});

test("exact-message lookup can resolve older artifacts without exporting other history or hidden content", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  for (let n = 2; n <= 45; n++) f.node(n, `text-${n}`);
  const request = {
    operation: "readConversation",
    conversationId,
    accountFingerprint,
    messageId: "message-1",
  };
  const result = await f.read(request);
  assert.deepEqual(
    result.messages.map((m) => m.text),
    ["visible"],
  );
  assert.equal(result.before, null);
  f.conversation.mapping[id(1)].message.channel = "analysis";
  assert.deepEqual((await f.read(request)).messages, []);
  await assert.rejects(f.read({ ...request, messageId: "missing" }), /MESSAGE_NOT_ON_BRANCH/);
  await assert.rejects(f.read({ ...request, before: id(20) }), /INVALID_REQUEST/);
  f.node(46, "off branch");
  f.conversation.current_node = id(45);
  await assert.rejects(f.read({ ...request, messageId: "message-46" }), /MESSAGE_NOT_ON_BRANCH/);
});

test("large native history is consumed before applying the public projection budget", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "private native payload ".repeat(900000), {
    author: { role: "tool" },
    channel: "analysis",
  });
  f.node(3, "Latest public answer", { end_turn: true });
  assert.ok(Buffer.byteLength(JSON.stringify(f.conversation)) > 16 * 1024 ** 2);
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  assert.equal(first.kind, "full");
  assert.equal(first.graph.mapping[id(2)].message, null);
  assert.equal(first.graph.mapping[id(3)].message.content.parts[0], "Latest public answer");
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < 4096);
  const second = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(second.kind, "unchanged");
  assert.equal(f.calls.length, 1);
});

test("wrong conversation, cycles, missing parents and oversized public projection fail closed", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const request = { operation: "readConversation", conversationId, accountFingerprint };
  f.conversation.conversation_id = id(99);
  await assert.rejects(f.read(request), /CONVERSATION_MISMATCH/);
  f.conversation.conversation_id = conversationId;
  f.conversation.mapping[id(1)].parent = id(1);
  await assert.rejects(f.read(request), /INVALID_HISTORY/);
  f.conversation.mapping[id(1)].parent = id(99);
  await assert.rejects(f.read(request), /INVALID_HISTORY/);
  f.node(1, "a".repeat(16 * 1024 * 1024 + 1));
  await assert.rejects(
    f.read({ ...request, operation: "readConversationGraph" }),
    /HISTORY_TOO_LARGE/,
  );
});

test("credentials, signed media and unknown structures are not serialized", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "", {
    content: {
      content_type: "multimodal_text",
      parts: ["caption", { asset_pointer: "signed-secret", internal: "secret" }],
    },
    metadata: { attachments: [{ url: "signed-secret" }], secret: "private" },
  });
  f.conversation.secret = "private";
  f.account.email = "private";
  const result = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint,
  });
  assert.equal(result.messages.at(-1).text, "caption");
  assert.equal(result.messages.at(-1).hasAttachments, true);
  assert.equal(result.mediaResolved, false);
  assert.doesNotMatch(JSON.stringify(result), /private|secret/);
});

test("upstream errors do not expose content, URL or credentials", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.service.kWt.safeGet = async () => {
    throw Error("upstream secret URL");
  };
  await assert.rejects(
    f.read({ operation: "readConversation", conversationId, accountFingerprint }),
    { message: "NATIVE_READ_UNAVAILABLE" },
  );
});

test("model catalog keeps native preset IDs and account-bound request, strips other fields", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const catalog = {
    versions: [
      {
        id: "latest",
        display_text_for_intelligence: "Latest",
        enabled: true,
        secret: "private",
        intelligence_presets: [
          {
            id: 6,
            title: "Extra High",
            model_slug: "thinking",
            thinking_effort: "max",
            preset_type: "available",
            secret: "private",
          },
        ],
      },
    ],
    internal_groups: ["private"],
  };
  f.service.kWt.safeGet = async (route, options) => {
    assert.equal(route, "/models");
    assert.deepEqual(options.expectedIdentity, { accountId: "account-a", userId: "user-a" });
    return catalog;
  };
  const result = await f.read({ operation: "readModels", accountFingerprint });
  assert.deepEqual(result.versions[0].presets, [
    { id: 6, label: "Extra High", model: "thinking", effort: "max", available: true },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /secret|private|internal_groups/);
  catalog.versions.push({ ...catalog.versions[0] });
  await assert.rejects(f.read({ operation: "readModels", accountFingerprint }), /INVALID_MODELS/);
});
test("catalog rejects account changes and unknown availability rather than guessing", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const catalog = {
    versions: [
      {
        id: "latest",
        display_text_for_intelligence: "Latest",
        enabled: true,
        intelligence_presets: [
          { id: 0, title: "Instant", model_slug: "instant", preset_type: "upgrade" },
        ],
      },
    ],
  };
  f.service.kWt.safeGet = async () => catalog;
  await assert.rejects(f.read({ operation: "readModels", accountFingerprint }), /INVALID_MODELS/);
  f.service.kWt.safeGet = async () => {
    f.account.userId = "another";
    return catalog;
  };
  await assert.rejects(f.read({ operation: "readModels", accountFingerprint }), /ACCOUNT_CHANGED/);
});
test("history projects only explicit canonical model/effort strings", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "answer", {
    metadata: { model_slug: "thinking", thinking_effort: "standard", secret: "private" },
  });
  const result = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint,
  });
  assert.equal(result.messages.at(-1).model, "thinking");
  assert.equal(result.messages.at(-1).effort, "standard");
  assert.doesNotMatch(JSON.stringify(result), /private|secret/);
  f.node(3, "answer", {
    metadata: { model_slug: { secret: "private" }, thinking_effort: "x".repeat(129) },
  });
  const invalid = await f.read({
    operation: "readConversation",
    conversationId,
    accountFingerprint,
  });
  assert.equal(invalid.messages.at(-1).model, null);
  assert.equal(invalid.messages.at(-1).effort, null);
});

test("receipt polling refreshes a pre-send navigation snapshot promptly", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  await f.read({ operation: "readConversation", conversationId, accountFingerprint }, true);
  for (const value of f.runtime[Symbol.for("codex-web.native-history")].values()) value.at -= 2000;
  f.node(2, "prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "answer", { end_turn: true });
  const result = await f.read(
    {
      operation: "readSubmission",
      conversationId,
      accountFingerprint,
      userMessageId: id(90),
      parentId: id(1),
      text: "prompt",
    },
    true,
  );
  assert.equal(result.state, "completed");
  assert.equal(f.calls.length, 2);
});

test("native history shares canonical snapshots and backs off all readers after 429", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding(),
    request = { operation: "readConversationGraph", conversationId, accountFingerprint };
  await f.read(request, true);
  await f.read({ ...request, operation: "readConversation" }, true);
  assert.equal(f.calls.length, 1);
  f.runtime[Symbol.for("codex-web.native-history")].clear();
  let attempts = 0;
  f.service.kWt.safeGet = async () => {
    attempts++;
    throw { status: 429, responseStatus: 429 };
  };
  await assert.rejects(f.read(request, true), /RATE_LIMITED/);
  await assert.rejects(f.read({ ...request, operation: "readConversation" }, true), /RATE_LIMITED/);
  assert.equal(attempts, 1);
});

test("history body waits for the native client's own failure, not an adapter deadline", async (t) => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  t.mock.method(AbortSignal, "timeout", () => {
    throw Error("UNEXPECTED_ADAPTER_TIMER");
  });
  f.service.$rn.getInstance = () => ({
    fetch: async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            setTimeout(
              () =>
                controller.error(Object.assign(Error("native failure"), { responseStatus: 503 })),
              30,
            );
          },
        }),
      ),
  });
  await assert.rejects(
    f.read({ operation: "readConversationGraph", conversationId, accountFingerprint }),
    (error) => error.message === "NATIVE_READ_UNAVAILABLE" && error.httpStatus === 503,
  );
});

test("native transport Retry-After survives its thrown HTTP error", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  let now = Date.now(),
    calls = 0;
  f.runtime.Date = { now: () => now };
  f.service.$rn.getInstance = () => ({
    fetch: async (_route, options) => {
      calls++;
      options.onResponseHeaders(new Headers({ "Retry-After": "600" }));
      throw { status: 429, responseStatus: 429 };
    },
  });
  await assert.rejects(
    f.read({ operation: "readHistoryUpdate", conversationId, accountFingerprint }, true),
    /RATE_LIMITED/,
  );
  now += 300000;
  await assert.rejects(f.read({ operation: "readModels", accountFingerprint }), /RATE_LIMITED/);
  assert.equal(calls, 1);
  now += 300001;
  await assert.rejects(f.read({ operation: "readModels", accountFingerprint }), /RATE_LIMITED/);
  assert.equal(calls, 2);
});

test("account cooldown covers other chats, models and catalogs; success cannot cancel Retry-After", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  let now = Date.now(),
    calls = 0;
  f.runtime.Date = { now: () => now };
  f.service.$rn.getInstance = () => ({
    fetch: async () => {
      calls++;
      return new Response("", { status: 429, headers: { "Retry-After": "180" } });
    },
  });
  const request = { operation: "readConversationGraph", conversationId, accountFingerprint };
  await assert.rejects(f.read(request, true), /RATE_LIMITED/);
  for (const r of [
    { ...request, conversationId: id(400) },
    { operation: "readModels", accountFingerprint },
    { operation: "readCatalog", accountFingerprint, offset: 0 },
  ])
    await assert.rejects(f.read(r, true), /RATE_LIMITED/);
  now += 120000;
  await assert.rejects(f.read(request, true), /RATE_LIMITED/);
  assert.equal(calls, 1);
  now += 61000;
  await assert.rejects(f.read(request, true), /RATE_LIMITED/);
  assert.equal(calls, 2);
});

test("confirmed active submission shares history for 15 seconds and final signal refreshes it once", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "working", { channel: "commentary", status: "in_progress", end_turn: false });
  const r = {
    operation: "readSubmission",
    key: id(100),
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "prompt",
  };
  assert.equal((await f.read(r, true)).state, "running");
  const cached = [...f.runtime[Symbol.for("codex-web.native-history")].values()][0];
  cached.at -= 2000;
  for (let i = 0; i < 8; i++) assert.equal((await f.read(r, true)).state, "running");
  assert.equal(f.calls.length, 1, "polling must not fetch full graph every two seconds");
  f.node(4, "final", { end_turn: true });
  f.runtime[Symbol.for("codex-web.native-live")] = new Map([
    [
      r.key,
      {
        accountFingerprint,
        userMessageId: r.userMessageId,
        conversationId,
        finished: true,
        finishedAt: Date.now(),
        at: Date.now(),
      },
    ],
  ]);
  assert.equal((await f.read(r, true)).state, "completed");
  await f.read(r, true);
  assert.equal(f.calls.length, 2, "one completion wakeup, then reuse canonical final");
});

test("partial intermediate output does not cancel an ongoing native turn", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "partial", {
    channel: "commentary",
    status: "finished_partial_completion",
    end_turn: false,
  });
  const result = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(1),
    text: "prompt",
  });
  assert.equal(result.state, "running");
});

test("a pre-mutation history read cannot overwrite a newer canonical cache entry", async () => {
  const f = fixture(),
    fingerprint = await f.binding();
  const first = Promise.withResolvers(),
    entered = Promise.withResolvers();
  const original = f.service.kWt.safeGet;
  let calls = 0;
  f.service.kWt.safeGet = async (...args) => {
    if (++calls === 1) {
      const old = structuredClone(await original(...args));
      entered.resolve();
      await first.promise;
      return old;
    }
    return original(...args);
  };
  const request = {
    operation: "readConversation",
    conversationId,
    accountFingerprint: fingerprint,
  };
  const old = f.read(request, true);
  await entered.promise;
  f.runtime[Symbol.for("codex-web.native-history")].delete(fingerprint + ":" + conversationId);
  f.node(2, "after mutation");
  const fresh = await f.read(request, true);
  first.resolve();
  await old;
  const cached = await f.read(request, true);
  assert.equal(cached.currentNode, fresh.currentNode);
  assert.equal(calls, 2, "late old read must not replace the newer snapshot");
});

// Protocol replay fixture: native GET remains canonical; IPC only carries changes.
test("history sync transfers exact changed public nodes and no hidden payload", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  for (let n = 2; n <= 300; n++) f.node(n, "Repeated text " + "x".repeat(1500));
  f.node(301, "SECRET", { channel: "analysis" });
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  assert.equal(first.kind, "full");
  assert.doesNotMatch(JSON.stringify(first), /SECRET/);
  const unchanged = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(unchanged.kind, "unchanged");
  assert.equal(f.calls.length, 1);
  // Expire just the transport snapshot, retaining its exact IPC baseline.
  const stale = () => {
    for (const entry of f.runtime[Symbol.for("codex-web.native-history")].values())
      entry.at = Date.now() - 16000;
  };
  f.node(302, "Repeated text " + "x".repeat(1500));
  stale();
  const added = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(added.kind, "delta");
  assert.deepEqual(Object.keys(added.graph.mapping), [id(302)]);
  f.conversation.mapping[id(12)].message.content.parts = ["old edit"];
  f.conversation.mapping[id(302)].message.metadata = {
    attachments: [{ id: "file-late", name: "late.png", mime_type: "image/png", size: 9 }],
  };
  stale();
  const edited = await f.read({ ...request, revision: added.revision }, true);
  assert.deepEqual(Object.keys(edited.graph.mapping), [id(12), id(302)]);
  f.conversation.current_node = id(11);
  stale();
  const branch = await f.read({ ...request, revision: edited.revision }, true);
  assert.equal(branch.kind, "delta");
  assert.equal(branch.graph.current_node, id(11));
  assert.deepEqual(Object.keys(branch.graph.mapping), []);
  const missing = await f.read({ ...request, revision: "f".repeat(64) }, true);
  assert.equal(missing.kind, "full");
  // Canonical action readers never receive delta envelopes.
  const canonical = await f.read({ ...request, operation: "readConversationGraph" }, true);
  assert.equal(canonical.current_node, id(11));
  assert.equal(canonical.kind, undefined);
  const stats = {
    messages: 300,
    fullBytes: Buffer.byteLength(JSON.stringify(first)),
    unchangedBytes: Buffer.byteLength(JSON.stringify(unchanged)),
    appendBytes: Buffer.byteLength(JSON.stringify(added)),
  };
  assert.ok(stats.unchangedBytes < 250 && stats.appendBytes < 3000);
  console.log("history IPC benchmark", JSON.stringify(stats));
});

test("receipt proof ignores unrelated large turns and retains a large exact final", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(1, "older ".repeat(200000));
  f.node(2, "???".repeat(25000), { id: id(2), author: { role: "user" }, end_turn: false });
  f.node(3, "answer ".repeat(180000), { id: id(3), end_turn: true });
  f.node(4, "Other question", { id: id(4), author: { role: "user" } });
  f.node(5, "unrelated ".repeat(150000), { id: id(5), end_turn: true });
  const result = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(2),
    parentId: id(1),
    text: "???".repeat(25000),
  });
  assert.equal(result.state, "completed");
  assert.deepEqual(
    result.messages.map((m) => m.id),
    [id(3)],
  );
  assert.equal(result.messages[0].text, "answer ".repeat(180000));
});

test("persisted receipt reconciles native replacement of a vanished transient parent", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  f.node(2, "accepted prompt", { id: id(90), author: { role: "user" } });
  f.node(3, "finished answer", { end_turn: true });
  const request = {
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(90),
    parentId: id(99),
    text: "accepted prompt",
    intentPersisted: true,
  };
  const result = await f.read(request);
  assert.equal(result.state, "completed");
  assert.deepEqual(
    result.messages.map((m) => m.text),
    ["finished answer"],
  );
  await assert.rejects(f.read({ ...request, intentPersisted: false }), /SUBMISSION_MISMATCH/);
  await assert.rejects(f.read({ ...request, newChat: true }), /SUBMISSION_MISMATCH/);
  await assert.rejects(f.read({ ...request, parentId: id(3) }), /SUBMISSION_MISMATCH/);
  await assert.rejects(f.read({ ...request, text: "changed" }), /SUBMISSION_MISMATCH/);
  assert.equal((await f.read({ ...request, userMessageId: id(98) })).state, "unknown");
  f.node(4, "later user", { author: { role: "user" } });
  f.node(5, "later answer", { end_turn: true });
  assert.deepEqual(
    (await f.read(request)).messages.map((m) => m.text),
    ["finished answer"],
  );
});

test("component metadata survives canonical and receipt reads and invalidates incremental history", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const key = JSON.stringify(["AsyncImage", { query: "Test" }]);
  const meta = {
    model_dil_v2: {
      code: "PRIVATE",
      appData: { opGenui: { componentResults: { [key]: { status: "pending" } } } },
    },
  };
  f.node(1, "Parent");
  f.node(2, "Question", { author: { role: "user" }, id: id(2) });
  f.node(3, '<AsyncImage query="Test"/>', { metadata: meta, end_turn: true });
  f.node(4, "PRIVATE", { channel: "analysis", metadata: meta });
  const request = { operation: "readHistoryUpdate", conversationId, accountFingerprint };
  const first = await f.read(request, true);
  assert.equal(first.graph.mapping[id(3)].message.metadata.codex_rich[0].status, "pending");
  assert.equal(first.graph.mapping[id(4)].message, null);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE|model_dil|appData/);
  meta.model_dil_v2.appData.opGenui.componentResults[key] = {
    status: "resolved",
    state: { images: [{ content_url: "https://image.test/photo.png" }] },
  };
  [...f.runtime[Symbol.for("codex-web.native-history")].values()][0].at -= 16000;
  const next = await f.read({ ...request, revision: first.revision }, true);
  assert.equal(next.kind, "delta");
  assert.deepEqual(Object.keys(next.graph.mapping), [id(3)]);
  const receipt = await f.read({
    operation: "readSubmission",
    conversationId,
    accountFingerprint,
    userMessageId: id(2),
    parentId: id(1),
    text: "Question",
    intentPersisted: true,
  });
  assert.equal(receipt.messages[0].richReferences[0].images[0].src, "https://image.test/photo.png");
});

test("explicit presentation audit is exact-message public-only and never executes compiled code", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const view = {
    code: 'throw Error("MUST_NOT_EXECUTE")',
    constants: { a: "Public" },
    appData: {
      private: "NOT_EXPORTED",
      opGenui: {
        componentResults: {
          id: { componentName: "Cite", status: "resolved", state: { private: "NOT_EXPORTED" } },
        },
      },
    },
  };
  f.node(2, "Public", { id: id(2), metadata: { model_dil_v2: view } });
  f.node(3, "Private", { id: id(3), channel: "analysis", metadata: { model_dil_v2: view } });
  const input = {
    operation: "readPublicPresentation",
    conversationId,
    messageId: id(2),
    accountFingerprint,
  };
  const result = await f.read(input);
  assert.equal(result.code, view.code);
  assert.equal(result.messageId, id(2));
  assert.doesNotMatch(JSON.stringify(result), /NOT_EXPORTED/);
  await assert.rejects(f.read({ ...input, messageId: id(3) }), /PUBLIC_MESSAGE_REQUIRED/);
  await assert.rejects(
    f.read({ ...input, accountFingerprint: "f".repeat(64) }),
    /ACCOUNT_MISMATCH/,
  );
  await assert.rejects(f.read({ ...input, messageId: undefined }), /INVALID_REQUEST/);
});

test("one direct model without a slider cannot erase other GPT choices or invent availability", async () => {
  const f = fixture(),
    accountFingerprint = await f.binding();
  const normal = {
    id: "latest",
    enabled: true,
    display_text_for_intelligence: "Latest",
    intelligence_presets: [
      {
        id: 11,
        title: "High",
        model_slug: "thinking",
        thinking_effort: "high",
        preset_type: "available",
      },
    ],
  };
  const direct = {
    id: "video",
    enabled: true,
    display_text_for_intelligence: "Direct",
    slugs: ["plain"],
    intelligence_presets: [],
  };
  const catalog = { versions: [normal, direct] };
  f.service.kWt.safeGet = async () => catalog;
  const read = () => f.read({ operation: "readModels", accountFingerprint });
  const original = await read();
  assert.equal(original.versions.length, 1);
  assert.equal(original.versions[0].presets[0].id, 11);
  const item = {
    id: "video",
    label: "Direct",
    hasIntelligencePresets: false,
    options: [{ slug: "plain" }],
  };
  const parsed = { modelConfigBySlug: { plain: {} }, versionOptions: [item] };
  f.service.parseModels = () => parsed;
  f.service.modelDisabled = () => false;
  const list = await read();
  assert.deepEqual(list.versions[1], {
    id: "single:video:plain",
    label: "Direct",
    enabled: true,
    presets: [{ id: 0, label: "По умолчанию", model: "plain", effort: null, available: true }],
  });
  item.options.push({ slug: "other" });
  assert.deepEqual(await read(), original);
  item.options.pop();
  f.service.modelDisabled = () => true;
  assert.deepEqual(await read(), original);
  f.service.modelDisabled = () => false;
  parsed.modelConfigBySlug.plain.isWorkModeModel = true;
  assert.deepEqual(await read(), original);
  parsed.modelConfigBySlug.plain.isWorkModeModel = false;
  direct.disabled = true;
  assert.deepEqual(await read(), original);
  direct.disabled = false;
  delete direct.intelligence_presets;
  assert.deepEqual(await read(), list);
  f.service.parseModels = () => {
    throw Error("Native shape changed");
  };
  assert.deepEqual(await read(), original);
});
