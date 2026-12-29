import assert from "node:assert/strict";
import test from "node:test";
import { readMarker, recentTurns } from "../apps/hub/dist/recent-turns.js";

const request = {
  type: "userMessage",
  content: [
    { type: "text", text: "Черновик запроса" },
    { type: "text", text: "private metadata" },
  ],
};
const hidden = { type: "reasoning", summary: "private metadata" };
const item = {
  id: "first-1",
  items: [hidden, request],
  status: "completed",
  durationMs: 1290,
  startedAt: 1,
};
test("overview projects user labels and activity kinds from the same turn only", async () => {
  const calls = [];
  const view = await recentTurns(
    {
      request: async (m, p) => {
        calls.push([m, p]);
        return {
          data: [
            {
              ...item,
              metadata: {
                data: [
                  { turnId: "first-1", record: { type: "command", text: "private metadata" } },
                  { turnId: "first-1", record: { type: "fileEdits", files: [{}, {}] } },
                  {
                    turnId: "first-1",
                    record: { type: "agent", activity: { text: "private metadata" } },
                  },
                  { turnId: "other", record: { type: "webSearch" } },
                ],
              },
            },
            item,
            { ...item, id: "empty", items: [hidden] },
            { ...item, id: "bad id" },
          ],
          nextCursor: "older",
        };
      },
    },
    "selected",
  );
  assert.deepEqual(calls, [
    [
      "thread/turns/list",
      { threadId: "selected", limit: 24, itemsView: "summary", sortDirection: "desc" },
    ],
  ]);
  assert.deepEqual(view, {
    more: true,
    items: [
      {
        id: item.id,
        state: "completed",
        startedAt: 1,
        durationMs: 1290,
        request: "Черновик запроса",
        edits: 2,
        tools: 1,
        agents: true,
        searches: 0,
        partial: false,
      },
    ],
  });
  assert(!JSON.stringify(view).includes("private"));
});
test("missing metadata gets a bounded fallback, no unrelated or unavailable turns", async () => {
  const calls = [];
  const view = await recentTurns(
    {
      request: async (m, p) => {
        calls.push([m, p]);
        if (m === "thread/turns/list")
          return {
            data: [
              item,
              {
                ...item,
                id: "second-2",
                items: [
                  { type: "userMessage", content: [{ type: "localImage", path: "sensitive" }] },
                ],
              },
            ],
          };
        return {
          data: [
            { turnId: "first-1", record: { type: "mcpToolCall", server: "sensitive" } },
            { turnId: "second-2", record: { type: "command" } },
            { turnId: "other", record: { type: "command" } },
          ],
          unavailableTurnIds: ["second-2"],
        };
      },
    },
    "selected",
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ["thread/metadata/list", { threadId: "selected", limit: 100 }]);
  assert.deepEqual(
    view.items.map((item) => item.tools),
    [1, 0],
  );
  assert(!JSON.stringify(view).includes("sensitive"));
  assert.equal(view.items[1].request, "Запрос с вложением");
  assert(!readMarker({ revision: "x", firstUnread: { type: "turn", turnId: "" } }));
  assert.deepEqual(readMarker({ revision: "y", firstUnread: { type: "turn", turnId: "t" } }), {
    revision: "y",
    read: false,
    firstUnread: "t",
  });
});
