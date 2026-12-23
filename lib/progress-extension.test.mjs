import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { interopDefault: true });
const { createProgressExtension, PROGRESS_EXTENSION_NAME } = await jiti.import("./progress-extension.ts");
const { PROGRESS_ENTRY_TYPE, PROGRESS_TOOL_NAME } = await jiti.import("./progress.ts");

async function loadTool() {
  const tools = new Map();
  const appended = [];
  const extension = createProgressExtension();
  assert.equal(extension.name, PROGRESS_EXTENSION_NAME);
  assert.equal(extension.hidden, true);
  await extension.factory({
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    appendEntry(type, data) {
      appended.push({ type, data });
    },
  });
  assert.deepEqual([...tools.keys()], [PROGRESS_TOOL_NAME]);
  return { tool: tools.get(PROGRESS_TOOL_NAME), appended };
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
