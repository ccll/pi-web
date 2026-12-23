import { isRecord } from "./is-record";
import type { SessionEntry } from "./types";

// The native progress panel's data model. The agent updates it through the
// `update_progress` tool, which appends a `pi-web:progress` custom entry to the
// session's active branch; the snapshot, context and state reads rebuild the
// newest valid entry, so the panel follows reloads, forks and branch switches.
// Tasks keep the submitted plan order, and several may be in_progress at once.

export const PROGRESS_TOOL_NAME = "update_progress";
export const PROGRESS_ENTRY_TYPE = "pi-web:progress";
export const PROGRESS_DATA_VERSION = 1;
export const PROGRESS_MAX_TASKS = 40;
export const PROGRESS_MAX_TITLE_LENGTH = 200;
export const PROGRESS_MAX_SUMMARY_LENGTH = 200;

export const PROGRESS_TASK_STATUSES = ["completed", "in_progress", "pending"] as const;
export type ProgressTaskStatus = (typeof PROGRESS_TASK_STATUSES)[number];

export interface ProgressTask {
  title: string;
  status: ProgressTaskStatus;
}

export interface ProgressState {
  version: typeof PROGRESS_DATA_VERSION;
  tasks: ProgressTask[];
  summary?: string;
  updatedAt?: string;
}

export interface ProgressInput {
  tasks: ProgressTask[];
  summary?: string;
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

function checkTasks(raw: unknown): Checked<ProgressTask[]> {
  if (!Array.isArray(raw)) return invalid("tasks must be an array");
  if (raw.length > PROGRESS_MAX_TASKS) {
    return invalid(`tasks accepts at most ${PROGRESS_MAX_TASKS} items`);
  }
  const tasks: ProgressTask[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const item: unknown = raw[index];
    if (!isRecord(item)) return invalid(`tasks[${index}] must be an object`);
    if (typeof item.title !== "string") return invalid(`tasks[${index}].title must be a string`);
    const title = item.title.trim();
    if (title === "") return invalid(`tasks[${index}].title must not be empty`);
    if (title.length > PROGRESS_MAX_TITLE_LENGTH) {
      return invalid(`tasks[${index}].title must be at most ${PROGRESS_MAX_TITLE_LENGTH} characters`);
    }
    if (!isProgressTaskStatus(item.status)) {
      return invalid(`tasks[${index}].status must be one of: ${PROGRESS_TASK_STATUSES.join(", ")}`);
    }
    tasks.push({ title, status: item.status });
  }
  return { ok: true, value: tasks };
}

function checkSummary(raw: unknown): Checked<string | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return invalid("summary must be a string");
  const summary = raw.trim();
  if (summary === "") return { ok: true, value: undefined };
  if (summary.length > PROGRESS_MAX_SUMMARY_LENGTH) {
    return invalid(`summary must be at most ${PROGRESS_MAX_SUMMARY_LENGTH} characters`);
  }
  return { ok: true, value: summary };
}

/** Validate and normalize the tool's arguments. Throws with a model-readable reason. */
export function validateProgressInput(input: unknown): ProgressInput {
  if (!isRecord(input)) throw new Error("update_progress requires an object of arguments");
  const tasks = checkTasks(input.tasks);
  if (!tasks.ok) throw new Error(tasks.error);
  const summary = checkSummary(input.summary);
  if (!summary.ok) throw new Error(summary.error);
  return { tasks: tasks.value, ...(summary.value !== undefined ? { summary: summary.value } : {}) };
}

/** Build the state a tool call persists. */
export function createProgressState(input: ProgressInput, updatedAt = new Date().toISOString()): ProgressState {
  return {
    version: PROGRESS_DATA_VERSION,
    tasks: input.tasks,
    ...(input.summary !== undefined ? { summary: input.summary } : {}),
    updatedAt,
  };
}

/** Safe parse for persisted entries and wire payloads; undefined when malformed. */
export function parseProgressState(data: unknown): ProgressState | undefined {
  if (!isRecord(data) || data.version !== PROGRESS_DATA_VERSION) return undefined;
  const tasks = checkTasks(data.tasks);
  if (!tasks.ok) return undefined;
  const summary = checkSummary(data.summary);
  if (!summary.ok) return undefined;
  if (data.updatedAt !== undefined && typeof data.updatedAt !== "string") return undefined;
  return {
    version: PROGRESS_DATA_VERSION,
    tasks: tasks.value,
    ...(summary.value !== undefined ? { summary: summary.value } : {}),
    ...(data.updatedAt !== undefined ? { updatedAt: data.updatedAt } : {}),
  };
}

/** The progress view of a completed `update_progress` tool call's arguments, for its card. */
export function progressStateFromInput(input: unknown): ProgressState | undefined {
  if (!isRecord(input) || !("tasks" in input)) return undefined;
  const tasks = checkTasks(input.tasks);
  if (!tasks.ok) return undefined;
  const summary = checkSummary(input.summary);
  if (!summary.ok) return undefined;
  return {
    version: PROGRESS_DATA_VERSION,
    tasks: tasks.value,
    ...(summary.value !== undefined ? { summary: summary.value } : {}),
  };
}

/**
 * A progress custom entry as the wrapper emits it: `undefined` for any other
 * entry (or a malformed one, which the panel ignores), `null` when the tool
 * cleared the panel.
 */
export function progressStateFromCustomEntry(entry: SessionEntry): ProgressState | null | undefined {
  if (entry.type !== "custom" || entry.customType !== PROGRESS_ENTRY_TYPE) return undefined;
  const state = parseProgressState(entry.data);
  if (state === undefined) return undefined;
  return state.tasks.length > 0 ? state : null;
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
      // A cleared panel wins over anything above it; a malformed entry is skipped.
      if (state !== undefined) return state.tasks.length > 0 ? state : null;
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

/** Tasks being worked on now, in plan order; parallel work may mark several. */
export function progressInProgressTasks(state: Pick<ProgressState, "tasks">): ProgressTask[] {
  return state.tasks.filter((task) => task.status === "in_progress");
}

function inProgressTitles(state: Pick<ProgressState, "tasks">): string {
  return progressInProgressTasks(state).map((task) => task.title).join(", ");
}

/** One-line preview for the tool card header: count and the tasks being worked on. */
export function progressPreviewText(state: Pick<ProgressState, "tasks" | "summary">): string {
  if (state.tasks.length === 0) return "";
  const counts = progressCounts(state);
  const lead = inProgressTitles(state)
    || state.summary
    || state.tasks.find((task) => task.status === "pending")?.title
    || state.tasks[0]?.title
    || "";
  return lead === "" ? `${counts.completed}/${counts.total}` : `${counts.completed}/${counts.total} · ${lead}`;
}

/** The text the tool returns to the model after persisting the state. */
export function progressResultText(state: ProgressState): string {
  if (state.tasks.length === 0) return "Progress panel cleared.";
  const counts = progressCounts(state);
  const inProgress = inProgressTitles(state);
  return `Progress updated: ${counts.completed}/${counts.total} done${inProgress ? `, in progress: ${inProgress}` : ""}.`;
}

/** Numbered task rows in plan order, so a reminder echoes the complete list the model must resend. */
export function progressTaskListText(state: Pick<ProgressState, "tasks">): string {
  return state.tasks.map((task, index) => `${index + 1}. [${task.status}] ${task.title}`).join("\n");
}

function progressReminderBlock(text: string): string {
  return `<progress-reminder>\n${text}\n</progress-reminder>`;
}

/** Appended to a tool result when work has run on for a while without any progress list. */
export function progressNoPlanReminderText(): string {
  return progressReminderBlock([
    "No progress list yet. If this work needs 3+ distinct actions or will take more than a few minutes, call update_progress now with the steps you know, marking the current task in_progress and sending the complete list in plan order.",
    "Ignore this if the task is trivial or nearly done.",
  ].join(" "));
}

/** Appended to a tool result when a plan exists but has not moved for several tool calls. */
export function progressStaleReminderText(state: ProgressState, toolCalls: number): string {
  return progressReminderBlock([
    `update_progress has not been updated for ${toolCalls} tool calls. Current list (send the complete list in plan order when you call it):`,
    progressTaskListText(state),
    "Mark finished tasks completed and the task being worked on in_progress; never batch completions.",
  ].join("\n"));
}

/** Injected once into the first model request after a compaction that hid the plan from context. */
export function progressCompactionResyncText(state: ProgressState): string {
  return progressReminderBlock([
    "Your progress list survived compaction. Current list (send the complete list in plan order when you call it):",
    progressTaskListText(state),
    "Continue from the current task and call update_progress with the complete list as work advances.",
  ].join("\n"));
}
