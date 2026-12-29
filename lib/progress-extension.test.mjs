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
  assert.match(tool.description, /current main task/);
  assert.match(tool.description, /complete subtask list in plan order/i);
  assert.match(tool.description, /empty tasks array without mainTask/);
  assert.match(tool.description, /several subtasks may be in_progress at once/i);
  assert.doesNotMatch(tool.description, /at most one|exactly one/i);
  assert.match(tool.promptSnippet, /progress panel/i);
  assert.ok(tool.description.split("\n")[0].length <= 200);
  const exampleLine = tool.description.split("\n").find((line) => line.startsWith("Argument example: "));
  assert.ok(exampleLine, "description carries a one-shot JSON argument example");
  const [sample, clear] = exampleLine
    .slice("Argument example: ".length)
    .split(". Clear the panel with ");
  const sampleArgs = JSON.parse(sample);
  assert.equal(sampleArgs.mainTask, "Fix the bug");
  assert.deepEqual(sampleArgs.tasks, [
    { title: "Reproduce", status: "completed" },
    { title: "Fix it", status: "in_progress" },
    { title: "Verify", status: "pending" },
  ]);
  assert.deepEqual(JSON.parse(clear.replace(/\.$/, "")), { tasks: [] });
  const guidelines = tool.promptGuidelines.join(" ");
  assert.match(guidelines, /current main task title and the complete subtask list in plan order/i);
  assert.match(guidelines, /several subtasks may be in_progress at once/i);
  assert.ok(tool.promptGuidelines.some((line) => /in_progress/.test(line)));
  assert.doesNotMatch(guidelines, /exactly one task is in_progress|at most one task in_progress/i);
  assert.ok(tool.promptGuidelines.every((line) => /update_progress|Agent tool/.test(line)));
  assert.match(guidelines, /keep .*titles short one-line phrases .*not sentences/i);
  const mainTask = tool.parameters.properties.mainTask;
  const taskTitle = tool.parameters.properties.tasks.items.properties.title;
  assert.equal(mainTask.type, "string", "mainTask is the task title string, not a nested status object");
  assert.match(mainTask.description, /short one-line title/i);
  assert.match(mainTask.description, /completed automatically once every subtask is completed/i);
  assert.match(taskTitle.description, /short, concrete one-line subtask title/i);
  assert.doesNotMatch(mainTask.description, /200|at most/);
  assert.doesNotMatch(taskTitle.description, /200|at most/);
  assert.equal(tool.parameters.type, "object");
});

test("guidance states concrete triggers, skip rules and immediate completion", async () => {
  const { tool } = await loadTool();
  const text = [tool.description, ...tool.promptGuidelines].join("\n");
  assert.match(text, /3\+ distinct actions/);
  assert.match(text, /more than a few minutes/);
  assert.match(text, /Skip it for one-shot questions, a single trivial edit and purely conversational replies/);
  assert.match(text, /before the first tool call/);
  assert.match(text, /main task title/);
  assert.doesNotMatch(text, /main task[^\n.]*title and status|main task \(title and status\)|Mark the main task completed/i);
  assert.match(text, /Completing every subtask completes the main task/);
  assert.match(text, /in_progress/);
  assert.match(text, /steps you know/);
  assert.match(text, /as soon as it is done/);
  assert.match(text, /never batch completions/);
  assert.match(text, /archives .*in the panel history|archive it in the panel history/);
});

test("subagent guidance asks for progress updates around delegation", async () => {
  const { tool } = await loadTool();
  const text = [tool.description, ...tool.promptGuidelines].join("\n");
  assert.match(text, /Agent tool/);
  assert.match(text, /subagent/i);
  assert.match(text, /mark that subtask in_progress before the call/i);
  assert.match(text, /immediately when the subagent finishes or reports/i);
  assert.match(text, /foreground result or a background notification/i);
  assert.match(text, /never leave delegated subtasks pending/i);
  assert.match(text, /one final update/i);
});

test("a subagent result reminds the model to update an open plan", async () => {
  const openPlan = {
    version: 2,
    mainTask: { title: "Ship the fix", status: "in_progress" },
    tasks: [
      { title: "Delegate", status: "in_progress" },
      { title: "Verify", status: "pending" },
    ],
    history: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const entryFor = (id, data) => ({
    id,
    type: "custom",
    customType: PROGRESS_ENTRY_TYPE,
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    data,
  });
  const openCtx = { sessionManager: { getBranch: () => [entryFor("progress-open", openPlan)] } };

  const { handlers } = await loadTool();
  const finished = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "completed", runInBackground: false },
    structuredContent: { sessionId: "s1" },
  }), openCtx);
  const finishedResult = finished.find((result) => result && result.content);
  assert.ok(finishedResult);
  assert.match(finishedResult.content.at(-1).text, /<progress-reminder>/);
  assert.match(finishedResult.content.at(-1).text, /subagent run just finished/i);
  assert.match(finishedResult.content.at(-1).text, /Delegate/);
  assert.match(finishedResult.content.at(-1).text, /Verify/);
  assert.match(finishedResult.content.at(-1).text, /now before any other tool call/i);
  assert.deepEqual(finishedResult.structuredContent, { sessionId: "s1" });

  const started = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "running", runInBackground: true },
    structuredContent: { sessionId: "s2" },
  }), openCtx);
  const startedResult = started.find((result) => result && result.content);
  assert.ok(startedResult);
  assert.match(startedResult.content.at(-1).text, /<progress-reminder>/);
  assert.match(startedResult.content.at(-1).text, /subagent is working/i);
  assert.match(startedResult.content.at(-1).text, /in_progress now before continuing/i);
  assert.match(startedResult.content.at(-1).text, /Delegate/);
  assert.deepEqual(startedResult.structuredContent, { sessionId: "s2" });

  // Nested calls are ignored.
  const nested = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    parentToolCallId: "parent-call",
    details: { kind: "pi-web-subagent", status: "completed", runInBackground: false },
  }), openCtx);
  assert.equal(nested.some((result) => result && result.content), false);

  // A complete plan gets no targeted reminder.
  const completeCtx = {
    sessionManager: {
      getBranch: () => [entryFor("progress-complete", {
        ...openPlan,
        mainTask: { title: "Ship the fix", status: "completed" },
        tasks: openPlan.tasks.map((task) => ({ ...task, status: "completed" })),
      })],
    },
  };
  const complete = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "completed", runInBackground: false },
  }), completeCtx);
  assert.equal(complete.some((result) => result && result.content), false);

  // No plan gets no targeted reminder.
  const emptyCtx = { sessionManager: { getBranch: () => [] } };
  const noPlan = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "completed", runInBackground: false },
  }), emptyCtx);
  assert.equal(noPlan.some((result) => result && result.content), false);

  // Reminders off appends nothing.
  const { handlers: offHandlers } = await loadTool({ reminders: false });
  const off = await dispatch(offHandlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "completed", runInBackground: false },
  }), openCtx);
  assert.equal(off.some((result) => result && result.content), false);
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

const completedPlanEntry = {
  id: "progress-complete",
  type: "custom",
  customType: PROGRESS_ENTRY_TYPE,
  parentId: null,
  timestamp: "2026-01-01T00:00:00.000Z",
  data: {
    version: 2,
    mainTask: { title: "Ship the first task", status: "completed" },
    tasks: [
      { title: "Read code", status: "completed" },
      { title: "Write fix", status: "completed" },
    ],
    history: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
};
const completedPlanCtx = { sessionManager: { getBranch: () => [completedPlanEntry] } };

async function runToolResults(handlers, ctx, count, payload = {}) {
  const results = [];
  for (let index = 0; index < count; index += 1) {
    results.push(...await dispatch(handlers, "tool_result", toolResult({
      toolCallId: `call-${index}`,
      toolName: "bash",
      ...payload,
    }), ctx));
  }
  return results;
}

test("a completed plan is not nudged during the same turn's wrap-up", async () => {
  const { handlers } = await loadTool();
  const results = await runToolResults(handlers, completedPlanCtx, 16);
  assert.equal(results.some((result) => result && result.content), false);
});

test("a new turn after a completed plan nudges a new main task", async () => {
  const { handlers } = await loadTool();
  await dispatch(handlers, "agent_start", { type: "agent_start" }, completedPlanCtx);
  const quiet = await runToolResults(handlers, completedPlanCtx, 7);
  assert.equal(quiet.some((result) => result && result.content), false);
  const reminded = await runToolResults(handlers, completedPlanCtx, 1, { structuredContent: { ok: true } });
  const changed = reminded.find((result) => result && result.content);
  assert.ok(changed);
  assert.deepEqual(changed.structuredContent, { ok: true });
  const text = changed.content.at(-1).text;
  assert.match(text, /<progress-reminder>/);
  assert.match(text, /current main task is complete/i);
  assert.match(text, /Ship the first task/);
  assert.match(text, /Read code/);
  assert.match(text, /new main task title/i);
  assert.match(text, /archives to the panel history/i);
  // Ignoring the reminder keeps nudging after another window of tool calls.
  const again = await runToolResults(handlers, completedPlanCtx, 8);
  assert.ok(again.some((result) => result && result.content && /<progress-reminder>/.test(result.content.at(-1).text)));
});

test("an update_progress call in the new turn suppresses the completed-plan nudge", async () => {
  const { handlers } = await loadTool();
  await dispatch(handlers, "agent_start", { type: "agent_start" }, completedPlanCtx);
  const updated = await dispatch(handlers, "tool_result", toolResult({
    toolName: PROGRESS_TOOL_NAME,
    details: { kind: "pi-web-progress", version: 2, taskCount: 2 },
  }), completedPlanCtx);
  assert.equal(updated.some((result) => result && result.content), false);
  const results = await runToolResults(handlers, completedPlanCtx, 16);
  assert.equal(results.some((result) => result && result.content), false);
});

test("a user input after a completed plan arms the new-main-task nudge", async () => {
  const { handlers } = await loadTool();
  await dispatch(handlers, "input", { type: "input", text: "next task", source: "rpc" }, completedPlanCtx);
  const results = await runToolResults(handlers, completedPlanCtx, 8);
  const changed = results.find((result) => result && result.content);
  assert.ok(changed);
  assert.match(changed.content.at(-1).text, /new main task title/i);

  // Extension-sourced input is not a user turn.
  const { handlers: freshHandlers } = await loadTool();
  await dispatch(freshHandlers, "input", { type: "input", text: "internal", source: "extension" }, completedPlanCtx);
  const ignored = await runToolResults(freshHandlers, completedPlanCtx, 8);
  assert.equal(ignored.some((result) => result && result.content), false);
});

test("a subagent started in a new turn after a completed plan nudges a new main task", async () => {
  const { handlers } = await loadTool();
  await dispatch(handlers, "agent_start", { type: "agent_start" }, completedPlanCtx);
  const started = await dispatch(handlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "running", runInBackground: true },
    structuredContent: { sessionId: "s1" },
  }), completedPlanCtx);
  const changed = started.find((result) => result && result.content);
  assert.ok(changed);
  assert.match(changed.content.at(-1).text, /new main task title/i);
  assert.deepEqual(changed.structuredContent, { sessionId: "s1" });

  // During the same turn's wrap-up a complete plan gets no targeted reminder.
  const { handlers: freshHandlers } = await loadTool();
  const none = await dispatch(freshHandlers, "tool_result", toolResult({
    toolName: "Agent",
    details: { kind: "pi-web-subagent", status: "running", runInBackground: true },
  }), completedPlanCtx);
  assert.equal(none.some((result) => result && result.content), false);
});

test("compaction resyncs a completed plan with the new-main-task guidance", async () => {
  const { handlers } = await loadTool();
  await dispatch(handlers, "session_compact", { type: "session_compact" }, completedPlanCtx);
  const results = await dispatch(handlers, "context", { type: "context", messages: [] }, completedPlanCtx);
  const added = results.find((result) => result && Array.isArray(result.messages) && result.messages.length > 0);
  assert.ok(added);
  const text = added.messages.at(-1).content[0].text;
  assert.match(text, /main task is complete/i);
  assert.match(text, /new main task title/i);
  assert.match(text, /archives to the panel history/i);
});

test("agent settlement completes a plan whose remaining subtasks are in progress", async () => {
  const { handlers } = await loadTool();
  const plan = {
    version: 2,
    mainTask: { title: "Ship the fix", status: "in_progress" },
    tasks: [
      { title: "Reproduce", status: "completed" },
      { title: "Merge", status: "in_progress" },
    ],
    history: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const entry = {
    id: "progress-1",
    type: "custom",
    customType: PROGRESS_ENTRY_TYPE,
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    data: plan,
  };
  const ctx = { sessionManager: { getBranch: () => [entry] } };
  const results = await dispatch(handlers, "agent_before_settle", { type: "agent_before_settle", outcome: "completed" }, ctx);
  const result = results.find((value) => value && Array.isArray(value.entries));
  assert.ok(result);
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].type, "custom");
  assert.equal(result.entries[0].customType, PROGRESS_ENTRY_TYPE);
  assert.deepEqual(result.entries[0].data.mainTask, { title: "Ship the fix", status: "completed" });
  assert.deepEqual(result.entries[0].data.tasks.map((task) => task.status), ["completed", "completed"]);

  for (const outcome of ["aborted", "error"]) {
    const skipped = await dispatch(handlers, "agent_before_settle", { type: "agent_before_settle", outcome }, ctx);
    assert.equal(skipped.some((value) => value && Array.isArray(value.entries)), false);
  }

  const pendingEntry = { ...entry, data: { ...plan, tasks: [...plan.tasks, { title: "Verify", status: "pending" }] } };
  const pendingCtx = { sessionManager: { getBranch: () => [pendingEntry] } };
  const pending = await dispatch(handlers, "agent_before_settle", { type: "agent_before_settle", outcome: "completed" }, pendingCtx);
  assert.equal(pending.some((value) => value && Array.isArray(value.entries)), false);
});

test("settlement completion stays off when reminders are disabled", async () => {
  const { handlers } = await loadTool({ reminders: false });
  const entry = {
    id: "progress-1",
    type: "custom",
    customType: PROGRESS_ENTRY_TYPE,
    parentId: null,
    timestamp: "2026-01-01T00:00:00.000Z",
    data: {
      version: 2,
      mainTask: { title: "Ship the fix", status: "in_progress" },
      tasks: [{ title: "Merge", status: "in_progress" }],
      history: [],
    },
  };
  const ctx = { sessionManager: { getBranch: () => [entry] } };
  const results = await dispatch(handlers, "agent_before_settle", { type: "agent_before_settle", outcome: "completed" }, ctx);
  assert.equal(results.some((value) => value && Array.isArray(value.entries)), false);
});

test("execute persists the complete plan and returns its summary", async () => {
  const { tool, appended } = await loadTool();
  const ctx = { sessionManager: { getBranch: () => [] } };
  const result = await tool.execute("call-1", {
    mainTask: "  Build panel ",
    tasks: [
      { title: " Read code ", status: "completed" },
      { title: "Write panel", status: "in_progress" },
      { title: "Test it", status: "pending" },
      { title: "Write docs", status: "in_progress" },
    ],
  }, undefined, undefined, ctx);
  assert.equal(result.content[0].text, 'Progress updated for "Build panel" (in_progress): 1/4 done, in progress: Write panel, Write docs.');
  assert.deepEqual(result.details, { kind: "pi-web-progress", version: 2, taskCount: 4 });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].type, PROGRESS_ENTRY_TYPE);
  assert.equal(appended[0].data.version, 2);
  assert.deepEqual(appended[0].data.mainTask, { title: "Build panel", status: "in_progress" });
  assert.deepEqual(appended[0].data.tasks, [
    { title: "Read code", status: "completed" },
    { title: "Write panel", status: "in_progress" },
    { title: "Test it", status: "pending" },
    { title: "Write docs", status: "in_progress" },
  ]);
  assert.deepEqual(appended[0].data.history, []);
  assert.ok(!Number.isNaN(Date.parse(appended[0].data.updatedAt)));
});

test("a new main task archives the completed one from the session branch", async () => {
  const { tool, appended } = await loadTool();
  const branch = [];
  const ctx = { sessionManager: { getBranch: () => branch } };
  const remember = () => {
    branch.push({
      type: "custom",
      customType: PROGRESS_ENTRY_TYPE,
      data: appended.at(-1).data,
      id: `progress-${branch.length}`,
      parentId: branch.length === 0 ? null : `progress-${branch.length - 1}`,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  };

  const first = await tool.execute("call-1", {
    mainTask: "Build panel",
    tasks: [
      { title: "Read code", status: "completed" },
      { title: "Write panel", status: "completed" },
    ],
  }, undefined, undefined, ctx);
  assert.match(first.content[0].text, /Progress updated for "Build panel" \(completed\): 2\/2 done\./);
  remember();

  const second = await tool.execute("call-2", {
    mainTask: "Write docs",
    tasks: [{ title: "Draft README", status: "in_progress" }],
  }, undefined, undefined, ctx);
  assert.equal(second.content[0].text, 'Progress updated for "Write docs" (in_progress): 0/1 done, in progress: Draft README.');
  assert.deepEqual(appended[1].data.mainTask, { title: "Write docs", status: "in_progress" });
  assert.deepEqual(appended[1].data.tasks, [{ title: "Draft README", status: "in_progress" }]);
  assert.deepEqual(appended[1].data.history, [{ title: "Build panel", status: "completed", completed: 2, total: 2 }]);
  remember();

  // Renaming the open main task edits it instead of archiving another row.
  const renamed = await tool.execute("call-3", {
    mainTask: "Write the docs",
    tasks: [{ title: "Draft README", status: "completed" }],
  }, undefined, undefined, ctx);
  assert.match(renamed.content[0].text, /Write the docs/);
  assert.deepEqual(appended[2].data.history, [{ title: "Build panel", status: "completed", completed: 2, total: 2 }]);
  assert.deepEqual(appended[2].data.mainTask, { title: "Write the docs", status: "completed" });
  assert.deepEqual(appended[2].data.tasks, [{ title: "Draft README", status: "completed" }]);
});

test("an empty task list clears the persisted panel", async () => {
  const { tool, appended } = await loadTool();
  const result = await tool.execute("call-2", { tasks: [] }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "Progress panel cleared.");
  const data = appended[0].data;
  assert.equal(data.version, 2);
  assert.equal(data.mainTask, undefined);
  assert.deepEqual(data.tasks, []);
  assert.deepEqual(data.history, []);
  assert.ok(!Number.isNaN(Date.parse(data.updatedAt)));
});

test("invalid arguments fail before anything is persisted", async () => {
  const { tool, appended } = await loadTool();
  await assert.rejects(tool.execute("call-3", { mainTask: "Goal", tasks: [{ title: "", status: "pending" }] }, undefined, undefined, undefined), /title must not be empty/);
  await assert.rejects(tool.execute("call-4", { mainTask: "Goal", tasks: [{ title: "x", status: "done" }] }, undefined, undefined, undefined), /status must be one of/);
  await assert.rejects(tool.execute("call-5", { tasks: [{ title: "Step", status: "pending" }] }, undefined, undefined, undefined), /mainTask is required/);
  await assert.rejects(tool.execute("call-6", {
    mainTask: { title: "Goal", status: "in_progress" },
    tasks: [{ title: "Step", status: "in_progress" }],
  }, undefined, undefined, undefined), /mainTask must be a string/);
  await assert.rejects(tool.execute("call-7", { mainTask: "   ", tasks: [] }, undefined, undefined, undefined), /mainTask must not be empty/);
  assert.equal(appended.length, 0);
});
