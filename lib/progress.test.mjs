import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  PROGRESS_ENTRY_TYPE,
  PROGRESS_MAX_TASKS,
  PROGRESS_MAX_TITLE_LENGTH,
  createProgressState,
  parseProgressState,
  progressCounts,
  progressInProgressTasks,
  progressPreviewText,
  progressResultText,
  progressStateFromCustomEntry,
  progressStateFromInput,
  readSessionProgress,
  validateProgressInput,
} = await createJiti(import.meta.url, { interopDefault: true }).import("./progress.ts");

const plan = (tasks, extra = {}) => ({
  version: 1,
  tasks,
  ...extra,
});

function messageEntry(id, parentId) {
  return { type: "message", id, parentId, timestamp: "2026-01-01T00:00:00.000Z", message: { role: "user", content: id } };
}

function progressEntry(id, parentId, data) {
  return { type: "custom", customType: PROGRESS_ENTRY_TYPE, data, id, parentId, timestamp: "2026-01-01T00:00:01.000Z" };
}

test("validates and normalizes progress input, rejecting bad tasks", () => {
  assert.equal(PROGRESS_ENTRY_TYPE, "pi-web:progress");
  assert.deepEqual(validateProgressInput({
    summary: "  Build panel  ",
    tasks: [{ title: "  Read code ", status: "in_progress" }],
  }), {
    summary: "Build panel",
    tasks: [{ title: "Read code", status: "in_progress" }],
  });
  assert.deepEqual(validateProgressInput({
    tasks: [
      { title: "Build UI", status: "in_progress" },
      { title: "Write docs", status: "in_progress" },
    ],
  }), {
    tasks: [
      { title: "Build UI", status: "in_progress" },
      { title: "Write docs", status: "in_progress" },
    ],
  });
  assert.deepEqual(validateProgressInput({ tasks: [] }), { tasks: [] });
  assert.throws(() => validateProgressInput(null), /requires an object/);
  assert.throws(() => validateProgressInput({ tasks: "nope" }), /tasks must be an array/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "   ", status: "pending" }] }), /title must not be empty/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "x", status: "doing" }] }), /status must be one of/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "x".repeat(PROGRESS_MAX_TITLE_LENGTH + 1), status: "pending" }] }), /title must be at most/);
  assert.throws(() => validateProgressInput({ summary: "x".repeat(201), tasks: [] }), /summary must be at most/);
  assert.throws(
    () => validateProgressInput({ tasks: Array.from({ length: PROGRESS_MAX_TASKS + 1 }, () => ({ title: "x", status: "pending" })) }),
    /at most 40 items/,
  );
});

test("counts tasks, keeps plan order and previews parallel in-progress tasks", () => {
  const state = createProgressState({
    summary: "Ship progress panel",
    tasks: [
      { title: "Done one", status: "completed" },
      { title: "Now A", status: "in_progress" },
      { title: "Next one", status: "pending" },
      { title: "Done two", status: "completed" },
      { title: "Now B", status: "in_progress" },
    ],
  }, "2026-01-01T00:00:00.000Z");
  assert.equal(state.version, 1);
  assert.equal(state.updatedAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(state.tasks.map((task) => task.title), ["Done one", "Now A", "Next one", "Done two", "Now B"]);
  assert.deepEqual(progressCounts(state), { total: 5, completed: 2, inProgress: 2, pending: 1, percent: 40 });
  assert.deepEqual(progressInProgressTasks(state), [
    { title: "Now A", status: "in_progress" },
    { title: "Now B", status: "in_progress" },
  ]);
  assert.equal(progressPreviewText(state), "2/5 · Now A, Now B");
  assert.equal(progressResultText(state), "Progress updated: 2/5 done, in progress: Now A, Now B.");
  assert.equal(progressPreviewText({ tasks: [{ title: "a", status: "pending" }], summary: "Only summary" }), "0/1 · Only summary");
  assert.equal(progressPreviewText({ tasks: [{ title: "a", status: "pending" }] }), "0/1 · a");
  assert.equal(progressPreviewText({ tasks: [] }), "");
  assert.equal(progressResultText({ ...state, tasks: [] }), "Progress panel cleared.");

  const complete = createProgressState({ tasks: [{ title: "Done", status: "completed" }] });
  assert.deepEqual(progressCounts(complete), { total: 1, completed: 1, inProgress: 0, pending: 0, percent: 100 });
  assert.equal(progressResultText(complete), "Progress updated: 1/1 done.");
});

test("parses persisted state and tool input safely", () => {
  const state = plan([{ title: "A", status: "completed" }], { summary: "S", updatedAt: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(parseProgressState(state), state);
  assert.equal(parseProgressState({ ...state, version: 2 }), undefined);
  assert.equal(parseProgressState({ ...state, tasks: [{ title: "", status: "completed" }] }), undefined);
  assert.equal(parseProgressState({ ...state, summary: "x".repeat(201) }), undefined);
  assert.deepEqual(progressStateFromInput({ tasks: [{ title: "A", status: "pending" }], summary: "S" }), {
    version: 1,
    tasks: [{ title: "A", status: "pending" }],
    summary: "S",
  });
  assert.equal(progressStateFromInput({ tasks: [{ title: "", status: "pending" }] }), undefined);
  assert.equal(progressStateFromInput({}), undefined);
});

test("reads the newest progress on the active branch and honours clears", () => {
  const root = messageEntry("root", null);
  const a = progressEntry("a", "root", plan([{ title: "Plan A", status: "in_progress" }]));
  const aMessage = messageEntry("a-message", "a");
  const b = progressEntry("b", "a-message", plan([{ title: "Plan B", status: "completed" }]));
  const c = progressEntry("c", "a-message", plan([{ title: "Plan C", status: "pending" }]));
  const cMessage = messageEntry("c-message", "c");
  const cleared = progressEntry("cleared", "c-message", plan([]));
  const broken = progressEntry("broken", "cleared", { version: 1, tasks: [{ title: "", status: "pending" }] });
  const entries = [root, a, aMessage, b, c, cMessage, cleared, broken];

  assert.equal(readSessionProgress(entries, null), null);
  assert.deepEqual(readSessionProgress(entries, "b"), plan([{ title: "Plan B", status: "completed" }]));
  assert.deepEqual(readSessionProgress(entries, "c-message"), plan([{ title: "Plan C", status: "pending" }]));
  // The newest cleared entry hides the plan above it, and a malformed entry is skipped.
  assert.equal(readSessionProgress(entries, "cleared"), null);
  assert.equal(readSessionProgress(entries, "broken"), null);
  // Without a leaf the last entry walks its own ancestor chain (the session manager's leaf).
  assert.deepEqual(readSessionProgress([root, a, aMessage, b], undefined), plan([{ title: "Plan B", status: "completed" }]));
  // An unrelated custom type does not hide the progress under it.
  const other = { type: "custom", customType: "pi-web:tool-selection", data: {}, id: "other", parentId: "b", timestamp: "" };
  assert.deepEqual(readSessionProgress([root, a, aMessage, b, other]), plan([{ title: "Plan B", status: "completed" }]));
});

test("maps custom entries for the live progress_update event", () => {
  assert.equal(progressStateFromCustomEntry(messageEntry("m", null)), undefined);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, plan([{ title: "A", status: "in_progress" }]))).tasks[0].title, "A");
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, plan([]))), null);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, { version: 1, tasks: [{ title: "", status: "pending" }] })), undefined);
});
