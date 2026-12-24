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
  readSessionProgressWithAnchors,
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

test("derives execution interval anchors from the branch's progress calls", () => {
  const assistant = (id, parentId, content) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:02.000Z",
    message: { role: "assistant", content },
  });
  const progressCall = (id) => assistant(id, null, [
    { type: "toolCall", id: `call-${id}`, name: "update_progress", arguments: {} },
  ]);
  const work = (id, parentId) => assistant(id, parentId, [{ type: "text", text: id }]);
  const historyA = [{ title: "Main A renamed", status: "completed", completed: 3, total: 3 }];

  const u0 = messageEntry("u0", null);
  const call1 = progressCall("call-1");
  call1.parentId = "u0";
  const p1 = progressEntry("p1", "call-1", state(
    { title: "Main A", status: "in_progress" },
    [
      { title: "T1", status: "in_progress" },
      { title: "T2", status: "pending" },
      { title: "T3", status: "completed" },
    ],
  ));
  const work1 = work("work-1", "p1");
  const call2 = progressCall("call-2");
  call2.parentId = "work-1";
  const p2 = progressEntry("p2", "call-2", state(
    { title: "Main A renamed", status: "in_progress" },
    [
      { title: "T1", status: "completed" },
      { title: "T2", status: "in_progress" },
      { title: "T3", status: "completed" },
    ],
  ));
  const work2 = work("work-2", "p2");
  const call3 = progressCall("call-3");
  call3.parentId = "work-2";
  const p3 = progressEntry("p3", "call-3", state(
    { title: "Main A renamed", status: "completed" },
    [
      { title: "T1", status: "completed" },
      { title: "T2", status: "completed" },
      { title: "T3", status: "completed" },
    ],
  ));
  const work3 = work("work-3", "p3");
  const u1 = messageEntry("u1", "work-3");
  const call4 = progressCall("call-4");
  call4.parentId = "u1";
  const p4 = progressEntry("p4", "call-4", state(
    { title: "Main B", status: "in_progress" },
    [{ title: "B1", status: "in_progress" }],
    historyA,
  ));
  const work4 = work("work-4", "p4");
  const p5 = progressEntry("p5", "work-4", state(
    { title: "Main B", status: "completed" },
    [{ title: "B1", status: "completed" }],
    historyA,
  ));
  const p6 = progressEntry("p6", "p5", createClearedProgressState());
  const p7 = progressEntry("p7", "p6", state({ title: "Main C", status: "in_progress" }, []));
  const entries = [u0, call1, p1, work1, call2, p2, work2, call3, p3, work3, u1, call4, p4, work4, p5, p6, p7];

  // The main task and its first subtask anchor differently: the main row points at the
  // triggering user message while subtasks use their interval start.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p1").anchors, {
    mainTask: "u0",
    tasks: ["call-1", null, "call-1"],
    history: [],
  });
  // The interval starts at the first rendered message after the marker's progress entry.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "work-1").anchors, {
    mainTask: "u0",
    tasks: ["work-1", null, "call-1"],
    history: [],
  });
  // Renaming an open main task keeps its trigger; a new in_progress task starts at this call.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p2").anchors, {
    mainTask: "u0",
    tasks: ["work-1", "call-2", "call-1"],
    history: [],
  });
  assert.deepEqual(readSessionProgressWithAnchors(entries, "work-2").anchors, {
    mainTask: "u0",
    tasks: ["work-1", "work-2", "call-1"],
    history: [],
  });
  // Completing a task carries the start observed while it was in progress.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p3").anchors, {
    mainTask: "u0",
    tasks: ["work-1", "work-2", "call-1"],
    history: [],
  });
  // A complete main task with a new title archives it with its triggering user message;
  // the new main task anchors at the user message that started it.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p4").anchors, {
    mainTask: "u1",
    tasks: ["call-4"],
    history: ["u0"],
  });
  assert.deepEqual(readSessionProgressWithAnchors(entries, "work-4").anchors, {
    mainTask: "u1",
    tasks: ["work-4"],
    history: ["u0"],
  });
  // Settle completion has no marker: it completes the rows and keeps their anchors.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p5").anchors, {
    mainTask: "u1",
    tasks: ["work-4"],
    history: ["u0"],
  });
  // A cleared entry masks the older plan and resets anchors and archived history;
  // the next main task starts fresh from the user message that triggered it.
  assert.equal(readSessionProgressWithAnchors(entries, "p6"), null);
  const afterClear = readSessionProgressWithAnchors(entries);
  assert.equal(afterClear.mainTask.title, "Main C");
  assert.deepEqual(afterClear.anchors, { mainTask: "u1", tasks: [], history: [] });
  // The pure persisted read stays unchanged without anchors.
  const enriched = readSessionProgressWithAnchors(entries, "work-4");
  const { anchors: derivedAnchors, ...persistedView } = enriched;
  assert.ok(derivedAnchors);
  assert.deepEqual(readSessionProgress(entries, "work-4"), persistedView);

  // A new main task does not inherit a same-title subtask's anchor from the archived one.
  const sameCall1 = progressCall("same-call-1");
  sameCall1.parentId = "u0";
  const sameP1 = progressEntry("same-p1", "same-call-1", state(
    { title: "Main X", status: "in_progress" },
    [{ title: "Same", status: "in_progress" }],
  ));
  const sameWork = work("same-work", "same-p1");
  const sameCall2 = progressCall("same-call-2");
  sameCall2.parentId = "same-work";
  const sameP2 = progressEntry("same-p2", "same-call-2", state(
    { title: "Main X", status: "completed" },
    [{ title: "Same", status: "completed" }],
  ));
  const sameUser2 = messageEntry("u-same-2", "same-p2");
  const sameCall3 = progressCall("same-call-3");
  sameCall3.parentId = "u-same-2";
  const sameP3 = progressEntry("same-p3", "same-call-3", state(
    { title: "Main Y", status: "in_progress" },
    [{ title: "Same", status: "in_progress" }],
    [{ title: "Main X", status: "completed", completed: 1, total: 1 }],
  ));
  const sameWork2 = work("same-work-2", "same-p3");
  assert.deepEqual(
    readSessionProgressWithAnchors([u0, sameCall1, sameP1, sameWork, sameCall2, sameP2, sameUser2, sameCall3, sameP3, sameWork2], "same-work-2").anchors,
    { mainTask: "u-same-2", tasks: ["same-work-2"], history: ["u0"] },
  );
});

test("batched completions anchor at the work window or the completing marker", () => {
  const assistant = (id, parentId, content) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:02.000Z",
    message: { role: "assistant", content },
  });
  const progressCall = (id, parentId) => assistant(id, parentId, [
    { type: "toolCall", id: `call-${id}`, name: "update_progress", arguments: {} },
  ]);
  const work = (id, parentId) => assistant(id, parentId, [{ type: "text", text: id }]);

  // (a) P2 completes both tasks; B was never observed in_progress, so it anchors at P1's work window.
  const u0 = messageEntry("u0", null);
  const call1 = progressCall("call-1", "u0");
  const p1 = progressEntry("p1", "call-1", state(
    { title: "Main A", status: "in_progress" },
    [
      { title: "A", status: "in_progress" },
      { title: "B", status: "pending" },
    ],
  ));
  const work1 = work("work-1", "p1");
  const call2 = progressCall("call-2", "work-1");
  const p2 = progressEntry("p2", "call-2", state(
    { title: "Main A", status: "completed" },
    [
      { title: "A", status: "completed" },
      { title: "B", status: "completed" },
    ],
  ));
  const work2 = work("work-2", "p2");
  const batchEntries = [u0, call1, p1, work1, call2, p2, work2];
  assert.deepEqual(readSessionProgressWithAnchors(batchEntries, "p2").anchors, {
    mainTask: "u0",
    tasks: ["work-1", "work-1"],
    history: [],
  });

  // (b) B closes at P3 after a later work window, so it anchors at the message after P2, not P3's marker.
  const workA = work("work-a", "p1");
  const call2b = progressCall("call-2b", "work-a");
  const p2b = progressEntry("p2b", "call-2b", state(
    { title: "Main A", status: "in_progress" },
    [
      { title: "A", status: "completed" },
      { title: "B", status: "pending" },
    ],
  ));
  const workB = work("work-b", "p2b");
  const call3 = progressCall("call-3", "work-b");
  const p3 = progressEntry("p3", "call-3", state(
    { title: "Main A", status: "completed" },
    [
      { title: "A", status: "completed" },
      { title: "B", status: "completed" },
    ],
  ));
  const stagedEntries = [u0, call1, p1, workA, call2b, p2b, workB, call3, p3];
  assert.deepEqual(readSessionProgressWithAnchors(stagedEntries, "p3").anchors, {
    mainTask: "u0",
    tasks: ["work-a", "work-b"],
    history: [],
  });

  // (c) A task already completed in the first snapshot falls back to that snapshot's marker.
  const callFirst = progressCall("call-first", "u0");
  const first = progressEntry("first", "call-first", state(
    { title: "Main First", status: "in_progress" },
    [
      { title: "A", status: "completed" },
      { title: "B", status: "pending" },
    ],
  ));
  assert.deepEqual(
    readSessionProgressWithAnchors([u0, callFirst, first], "first").anchors,
    { mainTask: "u0", tasks: ["call-first", null], history: [] },
  );

  // (d) The completing marker carries the batched task's own work tool call (for
  // example a bash commit next to update_progress), so that task anchors at the
  // marker while the task already in progress keeps its earlier work window start.
  const workD = work("work-d", "p1");
  const callCommit = assistant("call-commit", "work-d", [
    { type: "toolCall", id: "call-bash", name: "bash", arguments: {} },
    { type: "toolCall", id: "call-progress", name: "update_progress", arguments: {} },
  ]);
  const pCommit = progressEntry("p-commit", "call-commit", state(
    { title: "Main A", status: "completed" },
    [
      { title: "A", status: "completed" },
      { title: "B", status: "completed" },
    ],
  ));
  assert.deepEqual(
    readSessionProgressWithAnchors([u0, call1, p1, workD, callCommit, pCommit], "p-commit").anchors,
    { mainTask: "u0", tasks: ["work-d", "call-commit"], history: [] },
  );
});

test("main task and history anchors point at the triggering user message", () => {
  const assistant = (id, parentId, content) => ({
    type: "message",
    id,
    parentId,
    timestamp: "2026-01-01T00:00:02.000Z",
    message: { role: "assistant", content },
  });
  const progressCall = (id, parentId) => assistant(id, parentId, [
    { type: "toolCall", id: `call-${id}`, name: "update_progress", arguments: {} },
  ]);
  const work = (id, parentId) => assistant(id, parentId, [{ type: "text", text: id }]);

  const u0 = messageEntry("u0", null);
  const call1 = progressCall("call-1", "u0");
  const p1 = progressEntry("p1", "call-1", state(
    { title: "Main A", status: "in_progress" },
    [
      { title: "T1", status: "in_progress" },
      { title: "T2", status: "pending" },
    ],
  ));
  const work1 = work("work-1", "p1");
  const u1 = messageEntry("u1", "work-1");
  const call2 = progressCall("call-2", "u1");
  const p2 = progressEntry("p2", "call-2", state(
    { title: "Main A", status: "completed" },
    [
      { title: "T1", status: "completed" },
      { title: "T2", status: "completed" },
    ],
  ));
  const work2 = work("work-2", "p2");
  const u2 = messageEntry("u2", "work-2");
  const call3 = progressCall("call-3", "u2");
  const p3 = progressEntry("p3", "call-3", state(
    { title: "Main B", status: "in_progress" },
    [{ title: "B1", status: "in_progress" }],
    [{ title: "Main A", status: "completed", completed: 2, total: 2 }],
  ));
  const work3 = work("work-3", "p3");
  const u3 = messageEntry("u3", "work-3");
  const call4 = progressCall("call-4", "u3");
  const p4 = progressEntry("p4", "call-4", state(
    { title: "Main B renamed", status: "in_progress" },
    [{ title: "B1", status: "in_progress" }],
    [{ title: "Main A", status: "completed", completed: 2, total: 2 }],
  ));
  const entries = [u0, call1, p1, work1, u1, call2, p2, work2, u2, call3, p3, work3, u3, call4, p4];

  assert.deepEqual(readSessionProgressWithAnchors(entries, "p1").anchors, {
    mainTask: "u0",
    tasks: ["call-1", null],
    history: [],
  });
  // Main B archives Main A with Main A's own trigger and uses the user message that started B.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p3").anchors, {
    mainTask: "u2",
    tasks: ["call-3"],
    history: ["u0"],
  });
  // A mid-run user message does not move the trigger of an open main task.
  assert.deepEqual(readSessionProgressWithAnchors(entries, "p4").anchors, {
    mainTask: "u2",
    tasks: ["work-3"],
    history: ["u0"],
  });

  // Without a preceding user message the anchors keep the interval-start fallback.
  const noUserCall = progressCall("no-user-call", null);
  const noUser = progressEntry("no-user", "no-user-call", state(
    { title: "Main U", status: "in_progress" },
    [{ title: "U1", status: "in_progress" }],
  ));
  assert.deepEqual(
    readSessionProgressWithAnchors([noUserCall, noUser], "no-user").anchors,
    { mainTask: "no-user-call", tasks: ["no-user-call"], history: [] },
  );
});

test("parses wire anchors and ignores malformed anchors without rejecting the plan", () => {
  const anchored = {
    ...state(
      { title: "Goal", status: "in_progress" },
      [{ title: "A", status: "completed" }, { title: "B", status: "pending" }],
      [{ title: "Earlier", status: "completed", completed: 1, total: 1 }],
    ),
    anchors: { mainTask: "e-main", tasks: ["e-a", null], history: ["e-earlier"] },
  };
  const roundTripped = parseProgressState(JSON.parse(JSON.stringify(anchored)));
  assert.deepEqual(roundTripped, anchored);
  assert.deepEqual(parseProgressState({
    ...anchored,
    anchors: { tasks: ["e-a", null], history: [null] },
  }).anchors, { tasks: ["e-a", null], history: [null] });

  for (const bad of [
    "nope",
    { mainTask: "e-main", tasks: ["e-a"], history: ["e-earlier"] },
    { mainTask: "e-main", tasks: ["e-a", null], history: ["e-earlier", null] },
    { mainTask: 42, tasks: ["e-a", null], history: ["e-earlier"] },
    { mainTask: "e-main", tasks: ["e-a", 7], history: ["e-earlier"] },
    { mainTask: "e-main", tasks: ["e-a", null], history: [{}] },
  ]) {
    const parsed = parseProgressState({ ...anchored, anchors: bad });
    assert.ok(parsed);
    assert.equal("anchors" in parsed, false);
    assert.deepEqual(parsed.tasks, anchored.tasks);
    assert.deepEqual(parsed.history, anchored.history);
  }

  const legacy = parseProgressState(legacyPlan(
    [{ title: "A", status: "in_progress" }],
    { anchors: { mainTask: "e-main", tasks: ["e-main"], history: [] } },
  ));
  assert.equal("anchors" in legacy, false);
});

test("maps custom entries for the live progress_update event", () => {
  assert.equal(progressStateFromCustomEntry(messageEntry("m", null)), undefined);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, state({ title: "Main", status: "in_progress" }, [{ title: "A", status: "in_progress" }]))).tasks[0].title, "A");
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, legacyPlan([{ title: "A", status: "in_progress" }]))).mainTask.title, "A");
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, createClearedProgressState())), null);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, legacyPlan([]))), null);
  assert.equal(progressStateFromCustomEntry(progressEntry("p", null, { version: 2, tasks: [{ title: "", status: "pending" }] })), undefined);
});
