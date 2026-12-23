import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { createProgressExtension, PROGRESS_EXTENSION_NAME } = await jiti.import("./progress-extension.ts");
const { PROGRESS_ENTRY_TYPE, PROGRESS_TOOL_NAME } = await jiti.import("./progress.ts");

async function loadTool(options) {
  const tools = new Map();
  const appended = [];
  const handlers = new Map();
  const extension = createProgressExtension(options);
  assert.equal(extension.name, PROGRESS_EXTENSION_NAME);
  assert.equal(extension.hidden, true);
  await extension.factory({
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    appendEntry(type, data) {
      appended.push({ type, data });
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
  });
  assert.deepEqual([...tools.keys()], [PROGRESS_TOOL_NAME]);
  return { tool: tools.get(PROGRESS_TOOL_NAME), appended, handlers };
}

async function dispatch(handlers, event, payload, ctx) {
  const results = [];
  for (const handler of handlers.get(event) ?? []) results.push(await handler(payload, ctx));
  return results;
}

function toolResult(payload) {
  return {
    type: "tool_result",
    toolCallId: "call-x",
    input: {},
    content: [{ type: "text", text: "ok" }],
    isError: false,
    ...payload,
  };
}

test("registers update_progress with plan guidance for the model", async () => {
  const { tool } = await loadTool();
  assert.equal(tool.label, "Update progress");
  assert.match(tool.description, /complete task list/);
  assert.match(tool.description, /plan order/i);
  assert.match(tool.description, /empty tasks array/);
  assert.match(tool.description, /several tasks may be in_progress at once/i);
  assert.doesNotMatch(tool.description, /at most one|exactly one/i);
  assert.match(tool.promptSnippet, /progress panel/i);
  const guidelines = tool.promptGuidelines.join(" ");
  assert.match(guidelines, /complete task list in plan order/i);
  assert.match(guidelines, /several tasks may be in_progress at once/i);
  assert.ok(tool.promptGuidelines.some((line) => /in_progress/.test(line)));
  assert.doesNotMatch(guidelines, /exactly one task is in_progress|at most one task in_progress/i);
  assert.equal(tool.parameters.type, "object");
});

test("guidance states concrete triggers, skip rules and immediate completion", async () => {
  const { tool } = await loadTool();
  const text = [tool.description, ...tool.promptGuidelines].join("\n");
  assert.match(text, /3\+ distinct actions/);
  assert.match(text, /more than a few minutes/);
  assert.match(text, /Skip it for one-shot questions, a single trivial edit and purely conversational replies/);
  assert.match(text, /before the first tool call/);
  assert.match(text, /marked in_progress/);
  assert.match(text, /steps you know/);
  assert.match(text, /as soon as it is done/);
  assert.match(text, /never batch completions/);
});

test("reminders are not injected when the extension runs without them", async () => {
  const { tool, handlers } = await loadTool({ reminders: false });
  assert.equal(tool.name, PROGRESS_TOOL_NAME);
  const ctx = { sessionManager: { getBranch: () => [] } };
  const results = [];
  for (let index = 0; index < 8; index += 1) {
    results.push(...await dispatch(handlers, "tool_result", toolResult({ toolCallId: `call-${index}`, toolName: "bash" }), ctx));
  }
  assert.equal(results.some((result) => result && result.content), false);
});

test("a failed compaction leaves no resync reminder", async () => {
  const { handlers } = await loadTool();
  const entry = {
    id: "progress-1",
    type: "custom",
    customType: PROGRESS_ENTRY_TYPE,
    parentId: null,
    timestamp: "2026-12-23T00:00:00.000Z",
    data: { version: 1, tasks: [{ title: "Ship it", status: "in_progress" }], updatedAt: "2026-12-23T00:00:00.000Z" },
  };
  const ctx = { sessionManager: { getBranch: () => [entry] } };
  await dispatch(handlers, "session_compact", { type: "session_compact" }, ctx);
  await dispatch(handlers, "session_compact_failed", { type: "session_compact_failed" }, ctx);
  const results = await dispatch(handlers, "context", { type: "context", messages: [] }, ctx);
  assert.equal(results.some((result) => result && Array.isArray(result.messages) && result.messages.length > 0), false);
});

test("a reminder keeps the result's structuredContent", async () => {
  const { handlers } = await loadTool();
  const ctx = { sessionManager: { getBranch: () => [] } };
  for (let index = 0; index < 7; index += 1) {
    await dispatch(handlers, "tool_result", toolResult({ toolCallId: `call-${index}`, toolName: "bash" }), ctx);
  }
  const results = await dispatch(handlers, "tool_result", toolResult({ toolCallId: "call-8", toolName: "bash", structuredContent: { ok: true } }), ctx);
  const changed = results.find((result) => result && result.content);
  assert.ok(changed);
  assert.deepEqual(changed.structuredContent, { ok: true });
  assert.match(changed.content.at(-1).text, /<progress-reminder>/);
});

test("execute persists the complete plan and returns its summary", async () => {
  const { tool, appended } = await loadTool();
  const result = await tool.execute("call-1", {
    summary: "  Build panel ",
    tasks: [
      { title: " Read code ", status: "completed" },
      { title: "Write panel", status: "in_progress" },
      { title: "Test it", status: "pending" },
      { title: "Write docs", status: "in_progress" },
    ],
  }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "Progress updated: 1/4 done, in progress: Write panel, Write docs.");
  assert.deepEqual(result.details, { kind: "pi-web-progress", version: 1, taskCount: 4 });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].type, PROGRESS_ENTRY_TYPE);
  assert.equal(appended[0].data.version, 1);
  assert.equal(appended[0].data.summary, "Build panel");
  assert.deepEqual(appended[0].data.tasks, [
    { title: "Read code", status: "completed" },
    { title: "Write panel", status: "in_progress" },
    { title: "Test it", status: "pending" },
    { title: "Write docs", status: "in_progress" },
  ]);
  assert.ok(!Number.isNaN(Date.parse(appended[0].data.updatedAt)));
});

test("an empty task list clears the persisted panel", async () => {
  const { tool, appended } = await loadTool();
  const result = await tool.execute("call-2", { tasks: [] }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "Progress panel cleared.");
  assert.deepEqual(appended[0].data.tasks, []);
});

test("invalid arguments fail before anything is persisted", async () => {
  const { tool, appended } = await loadTool();
  await assert.rejects(tool.execute("call-3", { tasks: [{ title: "", status: "pending" }] }, undefined, undefined, undefined), /title must not be empty/);
  await assert.rejects(tool.execute("call-4", { tasks: [{ title: "x", status: "done" }] }, undefined, undefined, undefined), /status must be one of/);
  assert.equal(appended.length, 0);
});
