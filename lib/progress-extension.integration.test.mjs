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

async function setup(t) {
  const cwd = await mkdtemp(join(tmpdir(), "pi-web-progress-cwd-"));
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }));
  const faux = fauxProvider({ models: [{ id: "faux-progress" }] });
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  const settingsManager = SettingsManager.inMemory({});
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    extensionFactories: [createProgressExtension()],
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
