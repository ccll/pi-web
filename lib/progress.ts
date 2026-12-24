import { isRecord } from "./is-record";
import type { SessionEntry } from "./types";

// The native progress panel's data model. The agent updates it through the
// `update_progress` tool, which appends a `pi-web:progress` custom entry to the
// session's active branch; the snapshot, context and state reads rebuild the
// newest valid entry, so the panel follows reloads, forks and branch switches.
//
// The state is a current main task with its plan-ordered subtasks plus a
// history of completed main tasks (title and completion counts only; their
// subtasks are not carried). Several subtasks may be in progress at once.
// Version 1 entries (a flat task list with an optional summary) still parse
// into a single current main task.

export const PROGRESS_TOOL_NAME = "update_progress";
export const PROGRESS_ENTRY_TYPE = "pi-web:progress";
export const PROGRESS_DATA_VERSION = 2;
export const PROGRESS_MAX_TASKS = 40;
export const PROGRESS_MAX_TITLE_LENGTH = 200;
export const PROGRESS_MAX_HISTORY = 100;

export const PROGRESS_TASK_STATUSES = ["completed", "in_progress", "pending"] as const;
export type ProgressTaskStatus = (typeof PROGRESS_TASK_STATUSES)[number];

export interface ProgressTask {
  title: string;
  status: ProgressTaskStatus;
}

export interface ProgressMainTask {
  title: string;
  status: ProgressTaskStatus;
}

export interface ProgressHistoryItem {
  title: string;
  status: "completed";
  completed: number;
  total: number;
}

export interface ProgressState {
  version: typeof PROGRESS_DATA_VERSION;
  mainTask: ProgressMainTask;
  tasks: ProgressTask[];
  history: ProgressHistoryItem[];
  updatedAt?: string;
}

export interface ProgressInput {
  /** Absent only when the call clears the panel with an empty task list. */
  mainTask?: ProgressMainTask;
  tasks: ProgressTask[];
}

export interface ProgressCounts {
  total: number;
  completed: number;
  inProgress: number;
  pending: number;
  /** Completed share, 0-100. */
  percent: number;
}

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

function invalid<T>(error: string): Checked<T> {
  return { ok: false, error };
}

export function isProgressTaskStatus(value: unknown): value is ProgressTaskStatus {
  return PROGRESS_TASK_STATUSES.some((status) => status === value);
}

function checkTitle(raw: unknown, label: string): Checked<string> {
  if (typeof raw !== "string") return invalid(`${label} must be a string`);
  const title = raw.trim();
  if (title === "") return invalid(`${label} must not be empty`);
  if (title.length > PROGRESS_MAX_TITLE_LENGTH) {
    return invalid(`${label} must be at most ${PROGRESS_MAX_TITLE_LENGTH} characters`);
  }
  return { ok: true, value: title };
}

function checkTasks(raw: unknown): Checked<ProgressTask[]> {
  if (!Array.isArray(raw)) return invalid("tasks must be an array");
  if (raw.length > PROGRESS_MAX_TASKS) {
    return invalid(`tasks accepts at most ${PROGRESS_MAX_TASKS} items`);
  }
  const tasks: ProgressTask[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return invalid(`tasks[${index}] must be an object`);
    const title = checkTitle(item.title, `tasks[${index}].title`);
    if (!title.ok) return title;
    if (!isProgressTaskStatus(item.status)) {
      return invalid(`tasks[${index}].status must be one of: ${PROGRESS_TASK_STATUSES.join(", ")}`);
    }
    tasks.push({ title: title.value, status: item.status });
  }
  return { ok: true, value: tasks };
}

function checkMainTask(raw: unknown): Checked<ProgressMainTask> {
  if (!isRecord(raw)) return invalid("mainTask must be an object");
  const title = checkTitle(raw.title, "mainTask.title");
  if (!title.ok) return title;
  if (!isProgressTaskStatus(raw.status)) {
    return invalid(`mainTask.status must be one of: ${PROGRESS_TASK_STATUSES.join(", ")}`);
  }
  return { ok: true, value: { title: title.value, status: raw.status } };
}

function checkHistory(raw: unknown): Checked<ProgressHistoryItem[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return invalid("history must be an array");
  if (raw.length > PROGRESS_MAX_HISTORY) {
    return invalid(`history accepts at most ${PROGRESS_MAX_HISTORY} items`);
  }
  const history: ProgressHistoryItem[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return invalid(`history[${index}] must be an object`);
    const title = checkTitle(item.title, `history[${index}].title`);
    if (!title.ok) return title;
    if (item.status !== "completed") return invalid(`history[${index}].status must be completed`);
    if (
      !Number.isInteger(item.completed)
      || !Number.isInteger(item.total)
      || (item.completed as number) < 0
      || (item.total as number) < (item.completed as number)
      || (item.total as number) > PROGRESS_MAX_TASKS
    ) {
      return invalid(`history[${index}] counts must be integers with 0 <= completed <= total <= ${PROGRESS_MAX_TASKS}`);
    }
    history.push({
      title: title.value,
      status: "completed",
      completed: item.completed as number,
      total: item.total as number,
    });
  }
  return { ok: true, value: history };
}

function checkLegacySummary(raw: unknown): Checked<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return invalid("summary must be a string");
  const summary = raw.trim();
  if (summary === "") return { ok: true, value: undefined };
  if (summary.length > PROGRESS_MAX_TITLE_LENGTH) {
    return invalid(`summary must be at most ${PROGRESS_MAX_TITLE_LENGTH} characters`);
  }
  return { ok: true, value: summary };
}

/** Validate and normalize the tool's arguments. Throws with a model-readable reason. */
export function validateProgressInput(input: unknown): ProgressInput {
  if (!isRecord(input)) throw new Error("update_progress requires an object of arguments");
  const tasks = checkTasks(input.tasks);
  if (!tasks.ok) throw new Error(tasks.error);
  if (input.mainTask === undefined || input.mainTask === null) {
    if (tasks.value.length > 0) throw new Error("mainTask is required when tasks are present");
    return { tasks: [] };
  }
  const mainTask = checkMainTask(input.mainTask);
  if (!mainTask.ok) throw new Error(mainTask.error);
  if (
    mainTask.value.status === "completed"
    && tasks.value.length > 0
    && !tasks.value.every((task) => task.status === "completed")
  ) {
    throw new Error("mainTask.status completed requires all subtasks completed");
  }
  return { mainTask: mainTask.value, tasks: tasks.value };
}

/** The cleared panel entry: no current main task, so reads return null. */
export function createClearedProgressState(updatedAt = new Date().toISOString()): {
  version: typeof PROGRESS_DATA_VERSION;
  tasks: [];
  history: [];
  updatedAt: string;
} {
  return { version: PROGRESS_DATA_VERSION, tasks: [], history: [], updatedAt };
}

/**
 * Build the state a tool call persists. A title change while the previous main
 * task is complete archives it (title and subtask counts only); a title change
 * while the previous main task is still open edits the current main task and
 * leaves history alone. Clearing returns null.
 */
export function nextProgressState(
  previous: ProgressState | null,
  input: ProgressInput,
  updatedAt = new Date().toISOString(),
): ProgressState | null {
  if (!input.mainTask) return null;
  const mainTask = input.mainTask;
  const base: ProgressState = {
    version: PROGRESS_DATA_VERSION,
    mainTask,
    tasks: input.tasks,
    history: previous?.history ?? [],
    updatedAt,
  };
  if (!previous || previous.mainTask.title === mainTask.title) return base;
  const previousComplete = progressIsComplete(previous);
  if (!previousComplete) return base;
  const counts = progressCounts(previous);
  const archived: ProgressHistoryItem = {
    title: previous.mainTask.title,
    status: "completed",
    completed: counts.completed,
    total: counts.total,
  };
  return { ...base, history: [...base.history, archived].slice(-PROGRESS_MAX_HISTORY) };
}

function parseLegacyProgressState(data: Record<string, unknown>): ProgressState | null | undefined {
  const tasks = checkTasks(data.tasks);
  if (!tasks.ok) return undefined;
  const summary = checkLegacySummary(data.summary);
  if (!summary.ok) return undefined;
  if (data.updatedAt !== undefined && typeof data.updatedAt !== "string") return undefined;
  if (tasks.value.length === 0) return null;
  const active = tasks.value.find((task) => task.status === "in_progress");
  const complete = tasks.value.every((task) => task.status === "completed");
  return {
    version: PROGRESS_DATA_VERSION,
    mainTask: {
      title: summary.value ?? active?.title ?? tasks.value[0].title,
      status: complete ? "completed" : "in_progress",
    },
    tasks: tasks.value,
    history: [],
    ...(data.updatedAt !== undefined ? { updatedAt: data.updatedAt as string } : {}),
  };
}

/**
 * Safe parse for persisted entries and wire payloads. `null` is a cleared
 * entry (which masks older plans), `undefined` is malformed or unknown.
 */
export function parseProgressState(data: unknown): ProgressState | null | undefined {
  if (!isRecord(data)) return undefined;
  if (data.version === 1) return parseLegacyProgressState(data);
  if (data.version !== PROGRESS_DATA_VERSION) return undefined;
  if (data.mainTask === undefined || data.mainTask === null) {
    const tasks = checkTasks(data.tasks);
    if (!tasks.ok || tasks.value.length > 0) return undefined;
    const history = checkHistory(data.history);
    if (!history.ok || history.value.length > 0) return undefined;
    if (data.updatedAt !== undefined && typeof data.updatedAt !== "string") return undefined;
    return null;
  }
  const mainTask = checkMainTask(data.mainTask);
  if (!mainTask.ok) return undefined;
  const tasks = checkTasks(data.tasks);
  if (!tasks.ok) return undefined;
  const history = checkHistory(data.history);
  if (!history.ok) return undefined;
  if (data.updatedAt !== undefined && typeof data.updatedAt !== "string") return undefined;
  return {
    version: PROGRESS_DATA_VERSION,
    mainTask: mainTask.value,
    tasks: tasks.value,
    history: history.value,
    ...(data.updatedAt !== undefined ? { updatedAt: data.updatedAt } : {}),
  };
}

/** The progress view of a completed `update_progress` tool call's arguments, for its card. */
export function progressStateFromInput(input: unknown): ProgressState | undefined {
  if (!isRecord(input) || input.mainTask === undefined || input.mainTask === null) return undefined;
  let parsed: ProgressInput;
  try {
    parsed = validateProgressInput(input);
  } catch {
    return undefined;
  }
  if (!parsed.mainTask) return undefined;
  return {
    version: PROGRESS_DATA_VERSION,
    mainTask: parsed.mainTask,
    tasks: parsed.tasks,
    history: [],
  };
}

/**
 * A progress custom entry as the wrapper emits it: `undefined` for any other
 * entry (or a malformed one, which the panel ignores), `null` when the tool
 * cleared the panel.
 */
export function progressStateFromCustomEntry(entry: SessionEntry): ProgressState | null | undefined {
  if (entry.type !== "custom" || entry.customType !== PROGRESS_ENTRY_TYPE) return undefined;
  return parseProgressState(entry.data);
}

/** The newest valid progress state along the active branch (root walk from `leafId`), or null. */
export function readSessionProgress(entries: readonly SessionEntry[], leafId?: string | null): ProgressState | null {
  if (entries.length === 0) return null;
  const byId = new Map<string, SessionEntry>();
  for (const entry of entries) byId.set(entry.id, entry);
  let current: SessionEntry | undefined;
  if (leafId === undefined) current = entries[entries.length - 1];
  else if (leafId !== null) current = byId.get(leafId);
  while (current) {
    if (current.type === "custom" && current.customType === PROGRESS_ENTRY_TYPE) {
      const state = parseProgressState(current.data);
      // A cleared entry wins over anything above it; a malformed entry is skipped.
      if (state !== undefined) return state;
    }
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return null;
}

export function progressCounts(state: Pick<ProgressState, "tasks">): ProgressCounts {
  let completed = 0;
  let inProgress = 0;
  let pending = 0;
  for (const task of state.tasks) {
    switch (task.status) {
      case "completed":
        completed += 1;
        break;
      case "in_progress":
        inProgress += 1;
        break;
      case "pending":
        pending += 1;
        break;
    }
  }
  const total = state.tasks.length;
  return {
    total,
    completed,
    inProgress,
    pending,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
  };
}

/** A plan with subtasks is complete only when every subtask is completed; without subtasks the main task's status decides. */
export function progressIsComplete(state: Pick<ProgressState, "mainTask" | "tasks">): boolean {
  if (state.tasks.length > 0) return state.tasks.every((task) => task.status === "completed");
  return state.mainTask.status === "completed";
}

/**
 * The state to persist when a run settles after finishing: an open main task
 * whose remaining subtasks are in progress closes them and the main task; a
 * main task already marked completed closes any stale open subtasks. A pending
 * subtask means the run stopped before the plan was done, so the plan stays
 * open (null), as does an already complete plan.
 */
export function completeProgressOnSettle(
  state: ProgressState,
  updatedAt = new Date().toISOString(),
): ProgressState | null {
  if (progressIsComplete(state)) return null;
  if (state.mainTask.status === "completed") {
    return {
      ...state,
      tasks: state.tasks.map((task) => task.status === "completed" ? task : { ...task, status: "completed" }),
      updatedAt,
    };
  }
  if (state.tasks.some((task) => task.status === "pending")) return null;
  return {
    ...state,
    mainTask: { ...state.mainTask, status: "completed" },
    tasks: state.tasks.map((task) => task.status === "in_progress" ? { ...task, status: "completed" } : task),
    updatedAt,
  };
}

/** Tasks being worked on now, in plan order; parallel work may mark several. */
export function progressInProgressTasks(state: Pick<ProgressState, "tasks">): ProgressTask[] {
  return state.tasks.filter((task) => task.status === "in_progress");
}

function inProgressTitles(state: Pick<ProgressState, "tasks">): string {
  return progressInProgressTasks(state).map((task) => task.title).join(", ");
}

/** One-line preview for the tool card header: count and the current main task title. */
export function progressPreviewText(state: Pick<ProgressState, "mainTask" | "tasks">): string {
  if (state.tasks.length === 0) return state.mainTask.title;
  const counts = progressCounts(state);
  return `${counts.completed}/${counts.total} · ${state.mainTask.title}`;
}

/** The text the tool returns to the model after persisting the state. */
export function progressResultText(state: ProgressState): string {
  if (state.tasks.length === 0) {
    return `Progress updated: main task "${state.mainTask.title}" (${state.mainTask.status}), no subtasks.`;
  }
  const counts = progressCounts(state);
  const inProgress = inProgressTitles(state);
  return `Progress updated for "${state.mainTask.title}" (${state.mainTask.status}): ${counts.completed}/${counts.total} done${inProgress ? `, in progress: ${inProgress}` : ""}.`;
}

/** Main task line and numbered subtasks in plan order, so reminders echo the complete plan. */
export function progressTaskListText(state: Pick<ProgressState, "mainTask" | "tasks">): string {
  const main = `Main task: [${state.mainTask.status}] ${state.mainTask.title}`;
  if (state.tasks.length === 0) return main;
  return [
    main,
    ...state.tasks.map((task, index) => `${index + 1}. [${task.status}] ${task.title}`),
  ].join("\n");
}

function progressReminderBlock(text: string): string {
  return `<progress-reminder>\n${text}\n</progress-reminder>`;
}

/** Appended to a tool result when work has run on for a while without any progress list. */
export function progressNoPlanReminderText(): string {
  return progressReminderBlock([
    "No progress list yet. If this work needs 3+ distinct actions or will take more than a few minutes, call update_progress now with the main task (title and status) and the steps you know, marking the current subtask in_progress and sending the complete subtask list in plan order.",
    "Ignore this if the task is trivial or nearly done.",
  ].join(" "));
}

/** Appended to a tool result when a plan exists but has not moved for several tool calls. */
export function progressStaleReminderText(state: ProgressState, toolCalls: number): string {
  return progressReminderBlock([
    `update_progress has not been updated for ${toolCalls} tool calls. Current list (send the current main task and the complete subtask list in plan order when you call it):`,
    progressTaskListText(state),
    "Mark finished subtasks completed and the subtask being worked on in_progress; never batch completions. Mark the main task completed once its block of work is done.",
  ].join("\n"));
}

/** Injected once into the first model request after a compaction that hid the plan from context. */
export function progressCompactionResyncText(state: ProgressState): string {
  return progressReminderBlock([
    "Your progress list survived compaction. Current list (send the current main task and the complete subtask list in plan order when you call it):",
    progressTaskListText(state),
    "Continue from the current subtask and call update_progress as work advances.",
  ].join("\n"));
}
