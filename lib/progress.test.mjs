import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  PROGRESS_ENTRY_TYPE,
  PROGRESS_MAX_HISTORY,
  PROGRESS_MAX_TASKS,
  PROGRESS_MAX_TITLE_LENGTH,
  completeProgressOnSettle,
  createClearedProgressState,
  nextProgressState,
  parseProgressState,
  progressCounts,
  progressInProgressTasks,
  progressIsComplete,
  progressPreviewText,
  progressResultText,
  progressStateFromCustomEntry,
  progressStateFromInput,
  progressTaskListText,
  readSessionProgress,
  validateProgressInput,
} = await createJiti(import.meta.url, { interopDefault: true }).import("./progress.ts");

const legacyPlan = (tasks, extra = {}) => ({
  version: 1,
  tasks,
  ...extra,
});

const state = (mainTask, tasks, history = []) => ({
  version: 2,
  mainTask,
  tasks,
  history,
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
    mainTask: { title: "  Build panel  ", status: "in_progress" },
    tasks: [{ title: "  Read code ", status: "in_progress" }],
  }), {
    mainTask: { title: "Build panel", status: "in_progress" },
    tasks: [{ title: "Read code", status: "in_progress" }],
  });
  assert.deepEqual(validateProgressInput({
    mainTask: { title: "Build panel", status: "completed" },
    tasks: [
      { title: "Build UI", status: "completed" },
      { title: "Write docs", status: "completed" },
    ],
  }), {
    mainTask: { title: "Build panel", status: "completed" },
    tasks: [
      { title: "Build UI", status: "completed" },
      { title: "Write docs", status: "completed" },
    ],
  });
  assert.throws(() => validateProgressInput({
    mainTask: { title: "Build panel", status: "completed" },
    tasks: [
      { title: "Build UI", status: "in_progress" },
      { title: "Write docs", status: "pending" },
    ],
  }), /mainTask\.status completed requires all subtasks completed/);
  assert.deepEqual(validateProgressInput({ tasks: [] }), { tasks: [] });
  assert.throws(() => validateProgressInput(null), /requires an object/);
  assert.throws(() => validateProgressInput({ tasks: "nope" }), /tasks must be an array/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "   ", status: "pending" }] }), /title must not be empty/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "x", status: "doing" }] }), /status must be one of/);
  assert.throws(() => validateProgressInput({ tasks: [{ title: "x".repeat(PROGRESS_MAX_TITLE_LENGTH + 1), status: "pending" }] }), /title must be at most/);
  assert.throws(
    () => validateProgressInput({ tasks: Array.from({ length: PROGRESS_MAX_TASKS + 1 }, () => ({ title: "x", status: "pending" })) }),
    /at most 40 items/,
  );
  assert.throws(
    () => validateProgressInput({ tasks: [{ title: "Step", status: "pending" }] }),
    /mainTask is required when tasks are present/,
  );
  assert.throws(() => validateProgressInput({ mainTask: { title: "  ", status: "in_progress" }, tasks: [] }), /mainTask\.title must not be empty/);
  assert.throws(() => validateProgressInput({ mainTask: { title: "Goal", status: "doing" }, tasks: [] }), /mainTask\.status must be one of/);
  assert.throws(() => validateProgressInput({ mainTask: "Goal", tasks: [] }), /mainTask must be an object/);
});

test("counts tasks, keeps plan order and previews parallel in-progress tasks", () => {
  const progress = nextProgressState(null, {
    mainTask: { title: "Ship progress panel", status: "in_progress" },
    tasks: [
      { title: "Done one", status: "completed" },
      { title: "Now A", status: "in_progress" },
      { title: "Next one", status: "pending" },
      { title: "Done two", status: "completed" },
      { title: "Now B", status: "in_progress" },
    ],
  }, "2026-01-01T00:00:00.000Z");
  assert.equal(progress.version, 2);
  assert.equal(progress.updatedAt, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(progress.mainTask, { title: "Ship progress panel", status: "in_progress" });
  assert.deepEqual(progress.history, []);
  assert.deepEqual(progress.tasks.map((task) => task.title), ["Done one", "Now A", "Next one", "Done two", "Now B"]);
  assert.deepEqual(progressCounts(progress), { total: 5, completed: 2, inProgress: 2, pending: 1, percent: 40 });
  assert.deepEqual(progressInProgressTasks(progress), [
    { title: "Now A", status: "in_progress" },
    { title: "Now B", status: "in_progress" },
  ]);
  assert.equal(progressPreviewText(progress), "2/5 · Ship progress panel");
  assert.equal(progressResultText(progress), 'Progress updated for "Ship progress panel" (in_progress): 2/5 done, in progress: Now A, Now B.');
  assert.equal(progressIsComplete(progress), false);

  const complete = nextProgressState(null, {
    mainTask: { title: "Ship progress panel", status: "completed" },
    tasks: [{ title: "Done", status: "completed" }],
  });
  assert.deepEqual(progressCounts(complete), { total: 1, completed: 1, inProgress: 0, pending: 0, percent: 100 });
  assert.equal(progressIsComplete(complete), true);
  assert.equal(progressResultText(complete), 'Progress updated for "Ship progress panel" (completed): 1/1 done.');
  assert.equal(progressTaskListText(complete), "Main task: [completed] Ship progress panel\n1. [completed] Done");

  // All subtasks completed marks the block complete even before the main task status catches up.
  const subtasksDone = nextProgressState(null, {
    mainTask: { title: "Ship progress panel", status: "in_progress" },
    tasks: [{ title: "Done", status: "completed" }],
  });
  assert.equal(progressIsComplete(subtasksDone), true);
  assert.equal(progressPreviewText(state({ title: "Only goal", status: "in_progress" }, [])), "Only goal");
  assert.equal(progressTaskListText(state({ title: "Only goal", status: "in_progress" }, [])), "Main task: [in_progress] Only goal");
  assert.equal(progressResultText(nextProgressState(null, { mainTask: { title: "Only goal", status: "in_progress" }, tasks: [] })), 'Progress updated: main task "Only goal" (in_progress), no subtasks.');
  assert.equal(nextProgressState(progress, { tasks: [] }), null);
});

test("a completed main task does not mark unfinished subtasks complete", () => {
  const inconsistent = state({ title: "Ship progress panel", status: "completed" }, [
    { title: "Done", status: "completed" },
    { title: "Running", status: "in_progress" },
    { title: "Later", status: "pending" },
  ]);
  assert.equal(progressIsComplete(inconsistent), false);
  assert.equal(progressStateFromInput({
    mainTask: { title: "Ship progress panel", status: "completed" },
    tasks: [{ title: "Running", status: "in_progress" }],
  }), undefined);
  assert.equal(progressIsComplete(state({ title: "Only goal", status: "completed" }, [])), true);
  assert.equal(progressIsComplete(state({ title: "Only goal", status: "in_progress" }, [])), false);
});

test("completes open in-progress subtasks when a run settles, leaving pending plans open", () => {
  const open = nextProgressState(null, {
    mainTask: { title: "Ship the fix", status: "in_progress" },
    tasks: [
      { title: "Reproduce", status: "completed" },
      { title: "Fix it", status: "in_progress" },
      { title: "Merge", status: "in_progress" },
    ],
  }, "2026-01-01T00:00:00.000Z");
  const completed = completeProgressOnSettle(open, "2026-01-01T00:01:00.000Z");
  assert.deepEqual(completed, {
    version: 2,
    mainTask: { title: "Ship the fix", status: "completed" },
    tasks: [
      { title: "Reproduce", status: "completed" },
      { title: "Fix it", status: "completed" },
      { title: "Merge", status: "completed" },
    ],
    history: [],
    updatedAt: "2026-01-01T00:01:00.000Z",
  });

  // A pending subtask means the run stopped before the plan was finished.
  const withPending = nextProgressState(null, {
    mainTask: { title: "Ship the fix", status: "in_progress" },
    tasks: [
      { title: "Fix it", status: "in_progress" },
      { title: "Verify", status: "pending" },
    ],
  });
  assert.equal(completeProgressOnSettle(withPending), null);

  // Already complete plans stay untouched.
  const done = nextProgressState(null, {
    mainTask: { title: "Ship the fix", status: "completed" },
    tasks: [{ title: "Fix it", status: "completed" }],
  });
  assert.equal(completeProgressOnSettle(done), null);

  // A main task marked completed closes leftover subtask rows too.
  const markedDone = nextProgressState(null, {
    mainTask: { title: "Ship the fix", status: "completed" },
    tasks: [
      { title: "Fix it", status: "completed" },
      { title: "Merge", status: "pending" },
    ],
  });
  assert.deepEqual(completeProgressOnSettle(markedDone).tasks, [
    { title: "Fix it", status: "completed" },
    { title: "Merge", status: "completed" },
  ]);

  // A main task without subtasks still completes.
  const noSubtasks = nextProgressState(null, {
    mainTask: { title: "Only goal", status: "in_progress" },
    tasks: [],
  });
  assert.equal(completeProgressOnSettle(noSubtasks).mainTask.status, "completed");
});

test("archives a completed main task when the next one starts and keeps its counts only", () => {
  const previous = nextProgressState(null, {
    mainTask: { title: "Build the panel", status: "in_progress" },
    tasks: [
      { title: "Read code", status: "completed" },
      { title: "Write panel", status: "completed" },
    ],
  }, "2026-01-01T00:00:00.000Z");
  const next = nextProgressState(previous, {
    mainTask: { title: "Write the docs", status: "in_progress" },
    tasks: [{ title: "Draft README", status: "in_progress" }],
  }, "2026-01-01T00:01:00.000Z");
  assert.deepEqual(next.mainTask, { title: "Write the docs", status: "in_progress" });
  assert.deepEqual(next.tasks, [{ title: "Draft README", status: "in_progress" }]);
  assert.deepEqual(next.history, [{ title: "Build the panel", status: "completed", completed: 2, total: 2 }]);
  assert.ok(!("tasks" in next.history[0]), "archived main tasks keep counts, not subtasks");

  // A main task marked completed with unfinished subtasks stays open (a legacy
  // inconsistent state), so a new title edits it instead of archiving.
  const partial = nextProgressState(next, {
    mainTask: { title: "Write the docs", status: "completed" },
    tasks: [
      { title: "Draft README", status: "completed" },
      { title: "Publish", status: "pending" },
    ],
  });
  const third = nextProgressState(partial, {
    mainTask: { title: "Clean up", status: "in_progress" },
    tasks: [{ title: "Delete fixtures", status: "in_progress" }],
  });
  assert.deepEqual(third.history, [{ title: "Build the panel", status: "completed", completed: 2, total: 2 }]);
  assert.equal(third.mainTask.title, "Clean up");

  // Editing an open main task's title replaces its subtasks and adds no history row.
  const open = nextProgressState(null, {
    mainTask: { title: "Build the panel", status: "in_progress" },
    tasks: [{ title: "Read code", status: "in_progress" }],
  });
  const renamed = nextProgressState(open, {
    mainTask: { title: "Build the progress panel", status: "in_progress" },
    tasks: [{ title: "Read code", status: "completed" }],
  });
  assert.deepEqual(renamed.history, []);
  assert.equal(renamed.mainTask.title, "Build the progress panel");

  // A same-title update never archives the current main task.
  const sameTitle = nextProgressState(partial, {
    mainTask: { title: "Write the docs", status: "in_progress" },
    tasks: [{ title: "Follow-up", status: "in_progress" }],
  });
  assert.equal(sameTitle.history.length, 1);
  assert.equal(sameTitle.mainTask.title, "Write the docs");

  // History stays bounded.
  let long = null;
  for (let index = 0; index < PROGRESS_MAX_HISTORY + 3; index += 1) {
    const completed = nextProgressState(long, {
      mainTask: { title: `Block ${index}`, status: "completed" },
      tasks: [{ title: "Work", status: "completed" }],
    });
    long = nextProgressState(completed, {
      mainTask: { title: `Block ${index + 1}`, status: "in_progress" },
      tasks: [{ title: "Next", status: "in_progress" }],
    });
  }
  assert.equal(long.history.length, PROGRESS_MAX_HISTORY);
  assert.equal(long.history[0].title, "Block 3");
  assert.equal(long.history.at(-1).title, "Block 102");
});

test("migrates version 1 progress entries into a single main task", () => {
  const legacy = legacyPlan(
    [
      { title: "Done", status: "completed" },
      { title: "Active", status: "in_progress" },
      { title: "Later", status: "pending" },
    ],
    { summary: "Old heading", updatedAt: "2026-01-01T00:00:00.000Z" },
  );
  assert.deepEqual(parseProgressState(legacy), {
    version: 2,
    mainTask: { title: "Old heading", status: "in_progress" },
    tasks: legacy.tasks,
    history: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(parseProgressState(legacyPlan([{ title: "Only", status: "pending" }])), {
    version: 2,
    mainTask: { title: "Only", status: "in_progress" },
    tasks: [{ title: "Only", status: "pending" }],
    history: [],
  });
  const allDone = parseProgressState(legacyPlan([{ title: "Done", status: "completed" }]));
  assert.equal(allDone.mainTask.status, "completed");
  assert.equal(parseProgressState(legacyPlan([])), null);
  assert.equal(parseProgressState(clearedLike()), null);
  assert.equal(parseProgressState({ ...legacy, version: 3 }), undefined);
  assert.equal(parseProgressState({ ...legacy, tasks: [{ title: "", status: "completed" }] }), undefined);
  assert.equal(parseProgressState({ ...legacy, summary: "x".repeat(PROGRESS_MAX_TITLE_LENGTH + 1) }), undefined);
});

function clearedLike() {
  return { version: 2, tasks: [], history: [], updatedAt: "2026-01-01T00:00:00.000Z" };
}

test("parses persisted state and tool input safely", () => {
  const valid = state(
    { title: "Goal", status: "in_progress" },
    [{ title: "A", status: "completed" }],
    [{ title: "Earlier", status: "completed", completed: 1, total: 2 }],
  );
  const parsed = parseProgressState({ ...valid, updatedAt: "2026-01-01T00:00:00.000Z" });
  assert.deepEqual(parsed, { ...valid, updatedAt: "2026-01-01T00:00:00.000Z" });
  assert.equal(parseProgressState({ ...valid, mainTask: { title: "", status: "in_progress" } }), undefined);
  assert.equal(parseProgressState({ ...valid, tasks: [{ title: "", status: "completed" }] }), undefined);
  assert.equal(parseProgressState({ ...valid, history: [{ title: "Bad", status: "in_progress", completed: 0, total: 0 }] }), undefined);
  assert.equal(parseProgressState({ ...valid, history: [{ title: "Bad", status: "completed", completed: 2, total: 1 }] }), undefined);
  assert.deepEqual(progressStateFromInput({
    mainTask: { title: "Goal", status: "in_progress" },
    tasks: [{ title: "A", status: "pending" }],
  }), {
    version: 2,
    mainTask: { title: "Goal", status: "in_progress" },
    tasks: [{ title: "A", status: "pending" }],
    history: [],
  });
  assert.equal(progressStateFromInput({ tasks: [{ title: "A", status: "pending" }] }), undefined);
  assert.equal(progressStateFromInput({ tasks: [] }), undefined);
  assert.equal(progressStateFromInput({ mainTask: { title: "Goal", status: "in_progress" }, tasks: [{ title: "", status: "pending" }] }), undefined);
  assert.equal(progressStateFromInput({}), undefined);
  assert.deepEqual(createClearedProgressState("2026-01-01T00:00:00.000Z"), {
    version: 2,
    tasks: [],
    history: [],
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
});

test("reads the newest progress on the active branch and honours clears", () => {
  const root = messageEntry("root", null);
  const a = progressEntry("a", "root", legacyPlan([{ title: "Plan A", status: "in_progress" }]));
  const aMessage = messageEntry("a-message", "a");
  const b = progressEntry("b", "a-message", state({ title: "Main B", status: "in_progress" }, [{ title: "Plan B", status: "completed" }]));
  const c = progressEntry("c", "a-message", state({ title: "Main C", status: "in_progress" }, [{ title: "Plan C", status: "pending" }]));
  const cMessage = messageEntry("c-message", "c");
  const cleared = progressEntry("cleared", "c-message", createClearedProgressState());
  const broken = progressEntry("broken", "cleared", { version: 2, tasks: [{ title: "", status: "pending" }] });
  const entries = [root, a, aMessage, b, c, cMessage, cleared, broken];

  assert.equal(readSessionProgress(entries, null), null);
  assert.equal(readSessionProgress(entries, "b").mainTask.title, "Main B");
  assert.deepEqual(readSessionProgress(entries, "b").tasks, [{ title: "Plan B", status: "completed" }]);
  assert.deepEqual(readSessionProgress(entries, "c-message").tasks, [{ title: "Plan C", status: "pending" }]);
  // The newest cleared entry hides the plan above it, and a malformed entry is skipped.
  assert.equal(readSessionProgress(entries, "cleared"), null);
  assert.equal(readSessionProgress(entries, "broken"), null);
  // Without a leaf the last entry walks its own ancestor chain (the session manager's leaf).
  assert.equal(readSessionProgress([root, a, aMessage, b], undefined).mainTask.title, "Main B");
  // A legacy version 1 entry still reads as a single main task.
  assert.deepEqual(readSessionProgress(entries, "a")?.mainTask, { title: "Plan A", status: "in_progress" });
  // An unrelated custom type does not hide the progress under it.
  const other = { type: "custom", customType: "pi-web:tool-selection", data: {}, id: "other", parentId: "b", timestamp: "" };
  assert.equal(readSessionProgress([root, a, aMessage, b, other]).mainTask.title, "Main B");
});

test("maps custom entries for the live progress_update event", () => {
  assert.equal(progressStateFromCustomEntry(messageEntry("m", null)), undefined);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, state({ title: "Main", status: "in_progress" }, [{ title: "A", status: "in_progress" }]))).tasks[0].title, "A");
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, legacyPlan([{ title: "A", status: "in_progress" }]))).mainTask.title, "A");
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, createClearedProgressState())), null);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, legacyPlan([]))), null);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, { version: 2, tasks: [{ title: "", status: "pending" }] })), undefined);
});
