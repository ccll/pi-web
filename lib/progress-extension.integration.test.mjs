import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";

const agentDir = await mkdtemp(join(tmpdir(), "pi-web-progress-agent-"));
process.env.PI_CODING_AGENT_DIR = agentDir;
const jiti = createJiti(import.meta.url, { interopDefault: true, moduleCache: false });
const { AgentSessionWrapper } = await jiti.import("./rpc-manager.ts");
const { createProgressExtension } = await jiti.import("./progress-extension.ts");
const { PROGRESS_ENTRY_TYPE } = await jiti.import("./progress.ts");
test.after(() => rm(agentDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const pingExtension = {
  name: "test-ping",
  hidden: true,
  factory: (pi) => {
    pi.registerTool({
      name: "ping",
      label: "Ping",
      description: "Test ping tool",
      parameters: { type: "object", properties: {} },
      execute: async () => ({ content: [{ type: "text", text: "pong" }], details: {} }),
    });
  },
};

const summaryExtension = {
  name: "test-compact-summary",
  hidden: true,
  factory: (pi) => {
    pi.on("session_before_compact", (event) => ({
      compaction: { summary: "summary", firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: 10 },
    }));
  },
};

async function setup(t, options = {}) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-web-progress-cwd-"));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));
  const faux = fauxProvider({ models: [{ id: "faux-progress" }] });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory(options.settings ?? {});
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    extensionFactories: [
      createProgressExtension({ reminders: options.reminders ?? true }),
      pingExtension,
      ...(options.extraExtensions ?? []),
    ],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await resourceLoader.reload();
  const sessionManager = SessionManager.create(cwd, join(cwd, "sessions"));
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    model: faux.getModel("faux-progress"),
    sessionManager,
    settingsManager,
    resourceLoader,
  });
  const wrapper = new AgentSessionWrapper(session);
  t.after(() => wrapper.destroy());
  wrapper.start();
  wrapper.beginExtensionBinding();
  await wrapper.waitUntilReady();
  const events = [];
  wrapper.onEvent((event) => events.push(event));
  const settle = async () => {
    for (let i = 0; i < 500 && (wrapper.isRunning() || !session.isIdle); i += 1) await tick();
  };
  return { session, wrapper, faux, events, settle };
}

function progressUpdates(events) {
  return events.filter((event) => event.type === "progress_update").map((event) => event.progress);
}

function toolResultText(session, callId) {
  const message = session.messages.find((item) => item.role === "toolResult" && item.toolCallId === callId);
  assert.ok(message, `tool result for ${callId}`);
  return message.content.map((block) => block.text ?? "").join("");
}

const pingCalls = (ids) => fauxAssistantMessage(ids.map((id) => fauxToolCall("ping", {}, { id })), { stopReason: "toolUse" });

test("update_progress persists the plan, relays progress_update, and get_state reports it", async (t) => {
  const { session, wrapper, faux, events, settle } = await setup(t);
  const first = {
    summary: "Build the progress panel",
    tasks: [
      { title: "Read chat code", status: "completed" },
      { title: "Add the tool", status: "in_progress" },
      { title: "Render the panel", status: "pending" },
    ],
  };
  const second = {
    tasks: [
      { title: "Read chat code", status: "completed" },
      { title: "Add the tool", status: "completed" },
      { title: "Render the panel", status: "in_progress" },
    ],
  };
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("update_progress", first, { id: "call-progress-1" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("update_progress", second, { id: "call-progress-2" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText("done")]),
  ]);

  await wrapper.send({ type: "prompt", message: "work on the panel" });
  await settle();

  const updates = progressUpdates(events);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].summary, first.summary);
  assert.deepEqual(updates[0].tasks, first.tasks);
  assert.deepEqual(updates[1].tasks, second.tasks);
  assert.equal(updates[1].summary, undefined);

  const persisted = session.sessionManager.getBranch().filter(
    (entry) => entry.type === "custom" && entry.customType === PROGRESS_ENTRY_TYPE,
  );
  assert.equal(persisted.length, 2);
  assert.deepEqual(persisted[1].data.tasks, second.tasks);
  assert.ok(!Number.isNaN(Date.parse(persisted[1].data.updatedAt)));

  const state = await wrapper.send({ type: "get_state" });
  assert.equal(state.progress.version, 1);
  assert.deepEqual(state.progress.tasks, second.tasks);
  const toolResult = session.messages.find((message) => message.role === "toolResult" && message.toolCallId === "call-progress-2");
  assert.match(toolResult.content.map((block) => block.text ?? "").join(""), /Progress updated: 2\/3 done, in progress: Render the panel\./);
});

test("a long run without a plan gets a reminder in the next tool result", async (t) => {
  const { session, wrapper, faux, settle } = await setup(t);
  const quiet = ["p1", "p2", "p3", "p4", "p5", "p6", "p7"];
  let seen;
  faux.setResponses([
    pingCalls(quiet),
    pingCalls(["p8"]),
    (context) => {
      seen = context.messages;
      return fauxAssistantMessage([fauxText("done")]);
    },
  ]);
  await wrapper.send({ type: "prompt", message: "long work" });
  await settle();

  for (const id of quiet) assert.doesNotMatch(toolResultText(session, id), /<progress-reminder>/);
  const reminded = toolResultText(session, "p8");
  assert.match(reminded, /<progress-reminder>/);
  assert.match(reminded, /No progress list yet/);
  assert.match(reminded, /3\+ distinct actions/);
  assert.match(reminded, /call update_progress now/);
  assert.match(reminded, /current task in_progress/);
  assert.match(reminded, /trivial or nearly done/);
  assert.match(JSON.stringify(seen), /<progress-reminder>/);
});

test("a stale plan gets a reminder listing the complete task list", async (t) => {
  const { session, wrapper, faux, settle } = await setup(t);
  const plan = {
    tasks: [
      { title: "Read the spec", status: "completed" },
      { title: "Build the panel", status: "in_progress" },
      { title: "Verify the page", status: "pending" },
    ],
  };
  const quiet = ["a1", "a2", "a3", "a4", "a5", "a6", "a7"];
  const afterUpdate = ["b1", "b2", "b3", "b4", "b5", "b6", "b7"];
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("update_progress", plan, { id: "plan-1" })], { stopReason: "toolUse" }),
    pingCalls(quiet),
    pingCalls(["a8"]),
    fauxAssistantMessage([fauxToolCall("update_progress", {
      tasks: [
        { title: "Read the spec", status: "completed" },
        { title: "Build the panel", status: "completed" },
        { title: "Verify the page", status: "in_progress" },
      ],
    }, { id: "plan-2" })], { stopReason: "toolUse" }),
    pingCalls(afterUpdate),
    fauxAssistantMessage([fauxText("done")]),
  ]);
  await wrapper.send({ type: "prompt", message: "build it" });
  await settle();

  for (const id of quiet) assert.doesNotMatch(toolResultText(session, id), /<progress-reminder>/);
  const reminded = toolResultText(session, "a8");
  assert.match(reminded, /<progress-reminder>/);
  assert.match(reminded, /has not been updated for 8 tool calls/);
  assert.match(reminded, /1\. \[completed\] Read the spec/);
  assert.match(reminded, /2\. \[in_progress\] Build the panel/);
  assert.match(reminded, /3\. \[pending\] Verify the page/);
  assert.match(reminded, /send the complete list in plan order/);
  assert.match(reminded, /never batch completions/);
  for (const id of afterUpdate) assert.doesNotMatch(toolResultText(session, id), /<progress-reminder>/);
});

test("a compacted session gets the current task list on its next request", async (t) => {
  const { session, wrapper, faux, settle } = await setup(t, {
    settings: { compaction: { keepRecentTokens: 1 } },
    extraExtensions: [summaryExtension],
  });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("update_progress", {
      tasks: [
        { title: "Read the spec", status: "completed" },
        { title: "Build the panel", status: "in_progress" },
        { title: "Verify the page", status: "pending" },
      ],
    }, { id: "plan-1" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText("planned")]),
  ]);
  await wrapper.send({ type: "prompt", message: "plan it" });
  await settle();
  await wrapper.send({ type: "compact" });

  let firstAfterCompact;
  let secondAfterCompact;
  faux.setResponses([
    (context) => {
      firstAfterCompact = context.messages;
      return fauxAssistantMessage([fauxText("continued")]);
    },
    (context) => {
      secondAfterCompact = context.messages;
      return fauxAssistantMessage([fauxText("later")]);
    },
  ]);
  await wrapper.send({ type: "prompt", message: "continue" });
  await settle();
  await wrapper.send({ type: "prompt", message: "later" });
  await settle();

  const reminder = firstAfterCompact.at(-1);
  assert.equal(reminder.role, "user");
  const reminderText = typeof reminder.content === "string"
    ? reminder.content
    : reminder.content.map((block) => block.text ?? "").join("");
  assert.match(reminderText, /<progress-reminder>/);
  assert.match(reminderText, /survived compaction/);
  assert.match(reminderText, /1\. \[completed\] Read the spec/);
  assert.match(reminderText, /2\. \[in_progress\] Build the panel/);
  assert.match(reminderText, /3\. \[pending\] Verify the page/);
  assert.doesNotMatch(JSON.stringify(session.messages), /survived compaction/);
  assert.doesNotMatch(JSON.stringify(secondAfterCompact), /survived compaction/);
});

test("clearing the plan relays a null progress_update and get_state reports none", async (t) => {
  const { session, wrapper, faux, events, settle } = await setup(t);
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("update_progress", {
      tasks: [{ title: "Temporary", status: "in_progress" }],
    }, { id: "call-progress-set" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("update_progress", { tasks: [] }, { id: "call-progress-clear" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText("done")]),
  ]);
  await wrapper.send({ type: "prompt", message: "plan then clear" });
  await settle();

  const updates = progressUpdates(events);
  assert.equal(updates.length, 2);
  assert.deepEqual(updates[0].tasks, [{ title: "Temporary", status: "in_progress" }]);
  assert.equal(updates[1], null);
  const persisted = session.sessionManager.getBranch().filter(
    (entry) => entry.type === "custom" && entry.customType === PROGRESS_ENTRY_TYPE,
  );
  assert.deepEqual(persisted.at(-1).data.tasks, []);
  assert.equal((await wrapper.send({ type: "get_state" })).progress, null);
});
