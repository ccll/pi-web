/**
 * Shared, browser-safe types and formatting helpers for the fork's native
 * background-tasks panel. The wire types mirror the public
 * `pi-background-tasks:host:*:v1` EventBus API; nothing here imports the
 * extension package or any server-only module.
 */

import { shortenText } from "./text-cut";

export const BACKGROUND_TASKS_HOST_REQUEST_CHANNEL = "pi-background-tasks:host:request:v1";
export const BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL = "pi-background-tasks:host:response:v1";
export const BACKGROUND_TASKS_HOST_REQUEST_SCHEMA = "pi-background-tasks.host-request.v1";
export const BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA = "pi-background-tasks.host-response.v1";
export const BACKGROUND_TASKS_MAX_PAGE_SIZE = 50;
export const BACKGROUND_TASKS_MAX_LOG_BYTES = 65536;

export type BackgroundTaskStatus = "running" | "completed" | "failed" | "killed";
export type BackgroundTaskKind = "shell" | "agent-shell" | "delegate" | "fusion" | "attested" | "managed";
export type BackgroundTaskTruncatedField = "command" | "description" | "error";

export interface BackgroundTaskContextUsage {
  tokens: number | null;
  contextWindow: number;
  percent: number | null;
}

export interface BackgroundTaskTokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  costTotal?: number;
}

export interface BackgroundTaskToolUsage {
  total: number;
  failed: number;
  byName: Record<string, number>;
}

export interface BackgroundTaskDelegateOutcome {
  status: "committed" | "failed" | "cancelled";
  errorCode?: string;
  answerBytes?: number;
  turns?: number;
  toolCalls?: number;
}

export interface BackgroundTaskDelegateFacts {
  taskId?: string;
  artifactDir?: string;
  outcome?: BackgroundTaskDelegateOutcome;
}

export interface BackgroundTaskFusionFacts {
  runId?: string;
  workflow?: string;
  artifactDir?: string;
  state?: string;
  outcome?: { status?: "committed" | "failed" | "cancelled"; error?: string };
  usageDelivered?: boolean;
}

/** The snapshot fields the panel and route read from the extension host. */
export interface BackgroundTaskSnapshot {
  id: string;
  name?: string;
  command: string;
  description?: string;
  status: BackgroundTaskStatus;
  outputPath: string;
  cwd: string;
  startTime: number;
  endTime?: number;
  exitCode?: number | null;
  signal?: string | null;
  pid?: number;
  bytesWritten: number;
  isAgent: boolean;
  surviveReload: boolean;
  error?: string;
  model?: string;
  contextUsage?: BackgroundTaskContextUsage;
  tokenUsage?: BackgroundTaskTokenUsage;
  toolUsage?: BackgroundTaskToolUsage;
  telemetryUnavailableReason?: string;
  delegate?: BackgroundTaskDelegateFacts;
  fusion?: BackgroundTaskFusionFacts;
  timeoutSeconds?: number;
}

export interface BackgroundTaskCounts {
  running: number;
  completed: number;
  failed: number;
  killed: number;
  unseenCompleted: number;
  unseenFailed: number;
  unseenKilled: number;
  total: number;
}

/** The top bar's background-tasks badge: running while any run, else the total, like Agents. */
export function getBackgroundTasksBadge(
  counts: Pick<BackgroundTaskCounts, "running" | "total">,
): { count: number; running: boolean } | null {
  if (counts.running > 0) return { count: counts.running, running: true };
  return counts.total > 0 ? { count: counts.total, running: false } : null;
}

export interface BackgroundTaskView {
  task: BackgroundTaskSnapshot;
  kind: BackgroundTaskKind;
  seen: boolean;
  canRerun: boolean;
  canReadResult: boolean;
  truncatedFields: BackgroundTaskTruncatedField[];
}

export interface BackgroundTaskActivationFacts {
  activationId: string;
  sessionId: string;
  revision: number;
  observedAt: number;
  counts: BackgroundTaskCounts;
}

export interface BackgroundTaskSubscribeResult extends BackgroundTaskActivationFacts {
  leaseId: string;
}

export interface BackgroundTaskListResult extends BackgroundTaskActivationFacts {
  tasks: BackgroundTaskView[];
  nextCursor: string | null;
}

export interface BackgroundTaskDetailResult {
  task: BackgroundTaskView;
}

export interface BackgroundTaskLogsResult {
  task: BackgroundTaskSnapshot;
  path: string;
  text: string;
  tail: boolean;
  maxBytes: number;
  bytesRead: number;
  totalBytes: number;
  windowStart: number;
  windowEnd: number;
  truncated: boolean;
  bytesWritten: number;
}

export interface BackgroundTaskStopResult {
  task: BackgroundTaskSnapshot;
  alreadyTerminal: boolean;
}

export type BackgroundTaskStopAllOutcome = "stopped" | "already_terminal" | "not_found" | "failed";

export interface BackgroundTaskStopAllEntry {
  taskId: string;
  outcome: BackgroundTaskStopAllOutcome;
  status?: BackgroundTaskStatus;
  error?: string;
}

export interface BackgroundTaskStopAllResult {
  results: BackgroundTaskStopAllEntry[];
  stopped: number;
  alreadyTerminal: number;
  notFound: number;
  failed: number;
}

export interface BackgroundTaskRerunResult {
  sourceTaskId: string;
  task: BackgroundTaskSnapshot;
}

export type BackgroundTaskResultKind = "delegate" | "fusion";

export interface BackgroundTaskRunningResultView {
  taskId: string;
  kind: BackgroundTaskResultKind;
  state: "running";
  delivery: "none";
}

export interface BackgroundTaskCommittedResultView {
  taskId: string;
  kind: BackgroundTaskResultKind;
  state: "committed";
  delivery: "inline" | "artifact";
  answerBytes: number;
  answerSha256: string;
  artifactPath: string;
  text?: string;
}

export interface BackgroundTaskFusionFailureView {
  schema_version?: string;
  summary_status?: string;
  terminal_state?: string;
  failure?: {
    code?: string | null;
    stage?: string;
    slot?: number;
    attempt?: number;
    message?: {
      inline_message?: string;
      omission_reason?: string;
    };
  };
  summary_unavailable_reason?: string;
}

export interface BackgroundTaskNoAnswerResultView {
  taskId: string;
  kind: BackgroundTaskResultKind;
  state: "failed" | "cancelled";
  delivery: "none";
  errorCode?: string;
  message?: string;
  fusionFailure?: BackgroundTaskFusionFailureView;
}

export type BackgroundTaskResultView =
  | BackgroundTaskRunningResultView
  | BackgroundTaskCommittedResultView
  | BackgroundTaskNoAnswerResultView;

export type BackgroundTaskMarkSeenOutcome = "marked" | "already_seen" | "not_terminal" | "not_found";

export interface BackgroundTaskMarkSeenEntry {
  taskId: string;
  outcome: BackgroundTaskMarkSeenOutcome;
}

export interface BackgroundTaskMarkSeenResult {
  results: BackgroundTaskMarkSeenEntry[];
  revision: number;
  counts: BackgroundTaskCounts;
}

export type BackgroundTaskHostErrorCode =
  | "INVALID_REQUEST"
  | "UNKNOWN_OPERATION"
  | "UNAVAILABLE"
  | "CLOSED"
  | "LEASE_INVALID"
  | "LEASE_LIMIT"
  | "ACTIVATION_MISMATCH"
  | "STALE_REQUEST"
  | "CONFLICT"
  | "BUSY"
  | "NOT_FOUND"
  | "INVALID_CURSOR"
  | "NOT_RERUNNABLE"
  | "NO_RESULT"
  | "RESULT_INVALID"
  | "LOG_UNAVAILABLE"
  | "TOO_LARGE"
  | "OPERATION_FAILED"
  | "TIMEOUT"
  | "DISPOSED"
  | "PROTOCOL_ERROR";

// ---------------------------------------------------------------------------
// Display helpers (mirror the extension TUI's formatting where it matters)
// ---------------------------------------------------------------------------

function stripMatchingQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

export function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizeTaskName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = compactWhitespace(stripMatchingQuotes(value));
  if (!normalized) return undefined;
  return shortenText(normalized, 80);
}

function deriveTaskNameFromCommand(command: string): string {
  const normalized = compactWhitespace(stripMatchingQuotes(command));
  if (!normalized) return "Background task";

  const packageScript = /^(npm|pnpm|yarn|bun)\s+(?:(run)\s+)?([^\s;&|]+)/.exec(normalized);
  if (packageScript) {
    const runner = packageScript[1] ?? "npm";
    const run = packageScript[2] !== undefined ? " run" : "";
    const script = packageScript[3] ?? "";
    return shortenText(`${runner}${run} ${script}`, 48);
  }

  const words = normalized.split(/\s+/).slice(0, 5).join(" ");
  return shortenText(words.length > 0 ? words : normalized, 48);
}

export function taskDisplayName(task: {
  name?: string | undefined;
  description?: string | undefined;
  command?: string | undefined;
  id?: string | undefined;
}): string {
  const commandName = task.command && task.command.length > 0 ? deriveTaskNameFromCommand(task.command) : undefined;
  return (
    normalizeTaskName(task.name) ??
    normalizeTaskName(task.description) ??
    commandName ??
    task.id ??
    "Background task"
  );
}

export function taskSortRank(status: BackgroundTaskStatus): number {
  if (status === "running") return 0;
  if (status === "failed") return 1;
  if (status === "killed") return 2;
  return 3;
}

export interface BackgroundTaskSortable {
  status: BackgroundTaskStatus;
  startTime: number;
  endTime?: number;
}

export function compareTasksForUi(left: BackgroundTaskSortable, right: BackgroundTaskSortable): number {
  const rankDiff = taskSortRank(left.status) - taskSortRank(right.status);
  if (rankDiff !== 0) return rankDiff;
  return (right.endTime ?? right.startTime) - (left.endTime ?? left.startTime);
}

/** Running first, then failed, killed, completed; newest first within a rank. */
export function sortTasksForUi<T extends BackgroundTaskSortable>(tasks: readonly T[]): T[] {
  return [...tasks].sort(compareTasksForUi);
}

export function sortTaskViewsForUi(views: readonly BackgroundTaskView[]): BackgroundTaskView[] {
  return [...views].sort((left, right) => compareTasksForUi(left.task, right.task));
}

export function formatDuration(ms: number): string {
  const value = Math.max(0, Math.floor(Number.isFinite(ms) ? ms : 0));
  if (value < 1000) return `${value}ms`;
  const seconds = Math.floor(value / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = seconds % 60;
  if (minutes < 60) return `${minutes}m${remSeconds > 0 ? `${remSeconds}s` : ""}`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return `${hours}h${remMinutes > 0 ? `${remMinutes}m` : ""}`;
}

export function formatBytes(bytes: number): string {
  const value = Math.max(0, Math.floor(Number.isFinite(bytes) ? bytes : 0));
  if (value < 1024) return `${value}B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)}KB`;
  return `${(value / (1024 * 1024)).toFixed(1)}MB`;
}

export function formatCompactNumber(count: number): string {
  const normalized = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  if (normalized < 1000) return normalized.toString();
  if (normalized < 10000) return `${(normalized / 1000).toFixed(1)}k`;
  if (normalized < 1_000_000) return `${Math.round(normalized / 1000)}k`;
  if (normalized < 10_000_000) return `${(normalized / 1_000_000).toFixed(1)}M`;
  return `${Math.round(normalized / 1_000_000)}M`;
}

export function taskRuntimeMs(task: BackgroundTaskSnapshot, now: number): number {
  return Math.max(0, (task.endTime ?? now) - task.startTime);
}

export function formatContextUsage(task: BackgroundTaskSnapshot): string | undefined {
  const usage = task.contextUsage;
  if (!usage || !usage.contextWindow || usage.contextWindow <= 0) return undefined;
  const window = formatCompactNumber(usage.contextWindow);
  if (usage.percent === null || usage.tokens === null) return `unknown tokens / ${window}`;
  return `${usage.percent.toFixed(1)}% of ${window} (${formatCompactNumber(usage.tokens)} tokens)`;
}

export function formatTokenUsage(task: BackgroundTaskSnapshot): string | undefined {
  const usage = task.tokenUsage;
  if (!usage || usage.totalTokens <= 0) return undefined;
  const cache = (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
  return `in ${formatCompactNumber(usage.input)} · out ${formatCompactNumber(usage.output)} · cache ${formatCompactNumber(cache)} · total ${formatCompactNumber(usage.totalTokens)}`;
}

export function formatToolUsage(task: BackgroundTaskSnapshot): string | undefined {
  const usage = task.toolUsage;
  if (!usage || (usage.total <= 0 && usage.failed <= 0)) return undefined;
  const failed = usage.failed > 0 ? ` (${usage.failed} failed)` : "";
  return `${usage.total} total${failed}`;
}

export function fusionFailureMessage(view: BackgroundTaskFusionFailureView | undefined): string | undefined {
  if (!view) return undefined;
  const message = view.failure?.message?.inline_message;
  if (message) return message;
  const code = view.failure?.code;
  if (code) return code;
  const omitted = view.failure?.message?.omission_reason;
  if (omitted) return omitted;
  return view.summary_unavailable_reason ?? view.summary_status ?? view.terminal_state;
}

const BACKGROUND_TASKS_COMMAND_NAMES = new Set(["tasks", "bg-tasks"]);

export interface BackgroundTaskSlashCommandInfo {
  name: string;
  description?: string;
  source?: string;
}

/**
 * `/tasks` or `/bg-tasks` without arguments, for an extension command whose
 * description names background tasks. The main composer opens the native panel
 * instead of invoking the extension's TUI dock command.
 */
export function isBackgroundTasksSlashCommand(
  message: string,
  commands: readonly BackgroundTaskSlashCommandInfo[],
): boolean {
  const trimmed = message.trim();
  if (!trimmed.startsWith("/") || /\s/.test(trimmed)) return false;
  const name = trimmed.slice(1);
  if (!BACKGROUND_TASKS_COMMAND_NAMES.has(name)) return false;
  return commands.some(
    (command) =>
      command.name === name &&
      command.source === "extension" &&
      /background task/i.test(command.description ?? ""),
  );
}
