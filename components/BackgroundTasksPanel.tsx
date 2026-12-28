"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { copyText } from "@/lib/clipboard";
import { usePageHidden } from "@/hooks/usePageHidden";
import { useBackgroundTasksCopy } from "@/lib/background-tasks-copy";
import {
  BACKGROUND_TASKS_MAX_LOG_BYTES,
  compactWhitespace,
  formatBytes,
  formatContextUsage,
  formatDuration,
  formatTokenUsage,
  formatToolUsage,
  fusionFailureMessage,
  sortTaskViewsForUi,
  taskDisplayName,
  taskRuntimeMs,
  type BackgroundTaskCounts,
  type BackgroundTaskDetailResult,
  type BackgroundTaskListResult,
  type BackgroundTaskLogsResult,
  type BackgroundTaskResultView,
  type BackgroundTaskRerunResult,
  type BackgroundTaskSnapshot,
  type BackgroundTaskStatus,
  type BackgroundTaskStopAllResult,
  type BackgroundTaskStopResult,
  type BackgroundTaskView,
} from "@/lib/background-tasks-types";

type Availability = "loading" | "available" | "unavailable";
type LogsState = "idle" | "loading" | "ready" | "unavailable" | "error";
type ResultState = "idle" | "loading" | "ready" | "error";

interface ResultError {
  message: string;
  code?: string;
}

export interface BackgroundTasksPanelViewProps {
  availability: Availability;
  tasks: BackgroundTaskView[];
  counts: BackgroundTaskCounts | null;
  nextCursor: string | null;
  loadingOlder: boolean;
  listError: string | null;
  selectedTaskId: string | null;
  selected: BackgroundTaskView | null;
  detailError: string | null;
  logs: BackgroundTaskLogsResult | null;
  logsState: LogsState;
  logsError: string | null;
  follow: boolean;
  result: BackgroundTaskResultView | null;
  resultState: ResultState;
  resultError: ResultError | null;
  actionMessage: string | null;
  actionError: string | null;
  actionBusy: boolean;
  stopAllArmed: boolean;
  onRefresh: () => void;
  onRetry: () => void;
  onLoadOlder: () => void;
  onOpenTask: (view: BackgroundTaskView) => void;
  onBack: () => void;
  onStop: (view: BackgroundTaskView) => void;
  onStopAll: () => void;
  onRerun: (view: BackgroundTaskView) => void;
  onCopyOutputPath: (view: BackgroundTaskView) => void;
  onLoadResult: (view: BackgroundTaskView) => void;
  onResumeFollow: () => void;
  logsRef?: RefObject<HTMLPreElement | null>;
  onLogsScroll?: () => void;
  now: number;
}

class PanelRequestError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = "PanelRequestError";
    this.code = code;
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function panelUrl(sessionId: string, view?: string, params?: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  if (view !== undefined) search.set("view", view);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) search.set(key, String(value));
  }
  const query = search.toString();
  return `/api/sessions/${encodeURIComponent(sessionId)}/background-tasks${query ? `?${query}` : ""}`;
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A non-JSON error body still carries its HTTP status.
  }
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : `HTTP ${response.status}`;
    const code = isRecord(body) && typeof body.code === "string" ? body.code : undefined;
    throw new PanelRequestError(message, code, response.status);
  }
  return body;
}

async function postAction(sessionId: string, payload: Record<string, unknown>): Promise<unknown> {
  const body = await fetchJson(panelUrl(sessionId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (isRecord(body) && body.available === false) {
    throw new PanelRequestError("background tasks are not available in this session", "UNAVAILABLE");
  }
  return body;
}

function mergeTaskView(list: BackgroundTaskView[], view: BackgroundTaskView): BackgroundTaskView[] {
  const exists = list.some((item) => item.task.id === view.task.id);
  const next = exists
    ? list.map((item) => (item.task.id === view.task.id ? view : item))
    : [...list, view];
  return sortTaskViewsForUi(next);
}

function mergePolledTasks(
  previous: BackgroundTaskView[],
  fresh: BackgroundTaskView[],
  keepOlder: boolean,
): BackgroundTaskView[] {
  if (!keepOlder) return sortTaskViewsForUi(fresh);
  const byId = new Map(fresh.map((view) => [view.task.id, view]));
  for (const view of previous) {
    if (!byId.has(view.task.id)) byId.set(view.task.id, view);
  }
  return sortTaskViewsForUi([...byId.values()]);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusLabelKey(status: BackgroundTaskStatus): "statusRunning" | "statusCompleted" | "statusFailed" | "statusKilled" {
  if (status === "running") return "statusRunning";
  if (status === "completed") return "statusCompleted";
  if (status === "failed") return "statusFailed";
  return "statusKilled";
}

function ResultSection({
  result,
  resultState,
  resultError,
  text,
}: {
  result: BackgroundTaskResultView | null;
  resultState: ResultState;
  resultError: ResultError | null;
  text: ReturnType<typeof useBackgroundTasksCopy>["text"];
}) {
  return (
    <section className="bg-tasks-result" data-bgtasks-section="result">
      <h3 className="bg-tasks-section-title">{text("result")}</h3>
      {resultState === "loading" && <p className="bg-tasks-muted">{text("loadingResult")}</p>}
      {resultState === "error" && resultError && (
        <p className="bg-tasks-result-error" role="alert">
          {resultError.code === "RESULT_INVALID"
            ? text("resultInvalid", { message: resultError.message })
            : resultError.message}
        </p>
      )}
      {resultState === "ready" && result && result.state === "running" && (
        <p className="bg-tasks-muted">{text("resultRunning")}</p>
      )}
      {resultState === "ready" && result && result.state === "committed" && (
        result.delivery === "inline" && result.text !== undefined ? (
          <pre className="bg-tasks-result-text">{result.text}</pre>
        ) : (
          <div className="bg-tasks-result-artifact">
            <span className="bg-tasks-fact-label">{text("artifact")}</span>
            <code>{result.artifactPath}</code>
          </div>
        )
      )}
      {resultState === "ready" && result && (result.state === "failed" || result.state === "cancelled") && (
        <div className="bg-tasks-result-noanswer">
          <p>{text(result.state === "cancelled" ? "resultCancelled" : "resultFailed")}</p>
          {result.errorCode !== undefined && (
            <p className="bg-tasks-result-code">{text("resultErrorCode", { code: result.errorCode })}</p>
          )}
          {result.message !== undefined && <p>{text("resultMessage", { message: result.message })}</p>}
          {result.fusionFailure !== undefined && fusionFailureMessage(result.fusionFailure) !== undefined && (
            <p>{text("resultMessage", { message: fusionFailureMessage(result.fusionFailure) ?? "" })}</p>
          )}
        </div>
      )}
    </section>
  );
}

/** Pure presentational view; tests render it from a fixture with I18nProvider. */
export function BackgroundTasksPanelView({
  availability,
  tasks,
  counts,
  nextCursor,
  loadingOlder,
  listError,
  selectedTaskId,
  selected,
  detailError,
  logs,
  logsState,
  logsError,
  follow,
  result,
  resultState,
  resultError,
  actionMessage,
  actionError,
  actionBusy,
  stopAllArmed,
  onRefresh,
  onRetry,
  onLoadOlder,
  onOpenTask,
  onBack,
  onStop,
  onStopAll,
  onRerun,
  onCopyOutputPath,
  onLoadResult,
  onResumeFollow,
  logsRef,
  onLogsScroll,
  now,
}: BackgroundTasksPanelViewProps) {
  const { text } = useBackgroundTasksCopy();

  if (availability === "unavailable") {
    return (
      <div className="bg-tasks-panel" data-bgtasks-panel>
        <div className="bg-tasks-unavailable" role="status">
          <p>{text("unavailable")}</p>
          <button type="button" className="bg-tasks-btn" onClick={onRetry}>{text("retry")}</button>
        </div>
      </div>
    );
  }

  if (availability === "loading" && tasks.length === 0) {
    return (
      <div className="bg-tasks-panel" data-bgtasks-panel>
        <p className="bg-tasks-muted bg-tasks-loading">{text("loading")}</p>
      </div>
    );
  }

  const running = counts?.running ?? 0;
  const done = counts?.completed ?? 0;
  const failed = counts?.failed ?? 0;
  const stopped = counts?.killed ?? 0;
  const unread = counts ? counts.unseenCompleted + counts.unseenFailed + counts.unseenKilled : 0;
  const sortedTasks = sortTaskViewsForUi(tasks);
  const detailTask = selected;
  const detailName = detailTask ? taskDisplayName(detailTask.task) : "";

  return (
    <div className="bg-tasks-panel" data-bgtasks-panel>
      <header className="bg-tasks-header">
        <div className="bg-tasks-heading">
          <h2 className="bg-tasks-title">{text("title")}</h2>
          {counts && (
            <div className="bg-tasks-counts">
              <span className="bg-tasks-count is-running"><b>{running}</b> {text("running")}</span>
              <span className="bg-tasks-count is-completed"><b>{done}</b> {text("done")}</span>
              <span className="bg-tasks-count is-failed"><b>{failed}</b> {text("failed")}</span>
              <span className="bg-tasks-count is-killed"><b>{stopped}</b> {text("stopped")}</span>
              <span className="bg-tasks-count is-unread"><b>{unread}</b> {text("unread")}</span>
            </div>
          )}
        </div>
        <div className="bg-tasks-header-actions">
          <button type="button" className="bg-tasks-btn" onClick={onRefresh}>{text("refresh")}</button>
          <button
            type="button"
            className={`bg-tasks-btn${stopAllArmed ? " is-armed" : ""}`}
            aria-pressed={stopAllArmed}
            disabled={actionBusy}
            onClick={onStopAll}
          >
            {stopAllArmed ? text("stopAllConfirm") : text("stopAll")}
          </button>
          {nextCursor !== null && (
            <button type="button" className="bg-tasks-btn" disabled={loadingOlder || actionBusy} onClick={onLoadOlder}>
              {loadingOlder ? text("loadingOlder") : text("loadOlder")}
            </button>
          )}
        </div>
      </header>

      {actionMessage !== null && <div className="bg-tasks-action" role="status">{actionMessage}</div>}
      {actionError !== null && <div className="bg-tasks-action-error" role="alert">{actionError}</div>}

      {listError !== null && (
        <div className="bg-tasks-error-banner" role="alert">
          <span>{text("loadError", { message: listError })}</span>
          <button type="button" className="bg-tasks-btn" onClick={onRetry}>{text("retry")}</button>
        </div>
      )}

      {selectedTaskId === null ? (
        <div className="bg-tasks-list-wrap">
          {sortedTasks.length === 0 ? (
            <p className="bg-tasks-empty">{text("noTasks")}</p>
          ) : (
            <ul className="bg-tasks-list">
              {sortedTasks.map((view) => {
                const task = view.task;
                const unseen = task.status !== "running" && !view.seen;
                return (
                  <li key={task.id} className="bg-tasks-row-item">
                    <button
                      type="button"
                      className="bg-tasks-row"
                      data-task-id={task.id}
                      onClick={() => onOpenTask(view)}
                    >
                      <span className={`bg-tasks-unread${unseen ? " is-unseen" : ""}`} aria-hidden="true" />
                      <span className="bg-tasks-kind">{view.kind}</span>
                      <span className="bg-tasks-name">{taskDisplayName(task)}</span>
                      <span className="bg-tasks-id">{task.id}</span>
                      <span className={`bg-tasks-status is-${task.status}`}>{text(statusLabelKey(task.status))}</span>
                      <span className="bg-tasks-runtime">{formatDuration(taskRuntimeMs(task, now))}</span>
                      <span className="bg-tasks-bytes">{formatBytes(task.bytesWritten)}</span>
                      {task.status !== "running" && typeof task.exitCode === "number" && (
                        <span className="bg-tasks-exit">{`exit ${task.exitCode}`}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="bg-tasks-detail">
          <div className="bg-tasks-detail-head">
            <button type="button" className="bg-tasks-btn bg-tasks-back" onClick={onBack}>{text("back")}</button>
            {detailTask && (
              <div className="bg-tasks-detail-identity">
                <span className="bg-tasks-name">{detailName}</span>
                <span className="bg-tasks-id">{detailTask.task.id}</span>
                <span className="bg-tasks-kind">{detailTask.kind}</span>
                <span className={`bg-tasks-status is-${detailTask.task.status}`}>
                  {text(statusLabelKey(detailTask.task.status))}
                </span>
              </div>
            )}
          </div>

          {detailError !== null && (
            <div className="bg-tasks-error-banner" role="alert">
              <span>{text("detailLoadError", { message: detailError })}</span>
              <button type="button" className="bg-tasks-btn" onClick={onRefresh}>{text("retry")}</button>
            </div>
          )}

          {!detailTask ? (
            <p className="bg-tasks-muted bg-tasks-loading">{text("detailLoading")}</p>
          ) : (
            <>
              <div className="bg-tasks-detail-actions">
                {detailTask.task.status === "running" && (
                  <button
                    type="button"
                    className="bg-tasks-btn"
                    disabled={actionBusy}
                    onClick={() => onStop(detailTask)}
                  >
                    {text("stop")}
                  </button>
                )}
                {detailTask.canRerun && (
                  <button
                    type="button"
                    className="bg-tasks-btn"
                    disabled={actionBusy}
                    onClick={() => onRerun(detailTask)}
                  >
                    {text("rerun")}
                  </button>
                )}
                <button
                  type="button"
                  className="bg-tasks-btn"
                  onClick={() => onCopyOutputPath(detailTask)}
                >
                  {text("copyPath")}
                </button>
                {detailTask.canReadResult && (
                  <button
                    type="button"
                    className="bg-tasks-btn"
                    disabled={resultState === "loading"}
                    onClick={() => onLoadResult(detailTask)}
                  >
                    {resultState === "loading" ? text("loadingResult") : text("loadResult")}
                  </button>
                )}
              </div>

              <dl className="bg-tasks-facts">
                <div className="bg-tasks-fact">
                  <dt>{text("runtime")}</dt>
                  <dd>{formatDuration(taskRuntimeMs(detailTask.task, now))}</dd>
                </div>
                <div className="bg-tasks-fact">
                  <dt>{text("started")}</dt>
                  <dd>{new Date(detailTask.task.startTime).toLocaleString()}</dd>
                </div>
                {detailTask.task.endTime !== undefined && (
                  <div className="bg-tasks-fact">
                    <dt>{text("ended")}</dt>
                    <dd>{new Date(detailTask.task.endTime).toLocaleString()}</dd>
                  </div>
                )}
                {detailTask.task.status !== "running" && typeof detailTask.task.exitCode === "number" && (
                  <div className="bg-tasks-fact">
                    <dt>{text("exit")}</dt>
                    <dd>{detailTask.task.exitCode}</dd>
                  </div>
                )}
                {detailTask.task.signal && (
                  <div className="bg-tasks-fact">
                    <dt>{text("signal")}</dt>
                    <dd>{detailTask.task.signal}</dd>
                  </div>
                )}
                {typeof detailTask.task.pid === "number" && (
                  <div className="bg-tasks-fact">
                    <dt>{text("pid")}</dt>
                    <dd>{detailTask.task.pid}</dd>
                  </div>
                )}
                <div className="bg-tasks-fact">
                  <dt>{text("outputPath")}</dt>
                  <dd className="bg-tasks-path">{detailTask.task.outputPath}</dd>
                </div>
                <div className="bg-tasks-fact">
                  <dt>{text("cwd")}</dt>
                  <dd className="bg-tasks-path">{detailTask.task.cwd}</dd>
                </div>
                {detailTask.task.description && compactWhitespace(detailTask.task.description) !== compactWhitespace(detailName) && (
                  <div className="bg-tasks-fact">
                    <dt>{text("description")}</dt>
                    <dd>{detailTask.task.description}</dd>
                  </div>
                )}
                {detailTask.task.model && (
                  <div className="bg-tasks-fact">
                    <dt>{text("model")}</dt>
                    <dd>{detailTask.task.model}</dd>
                  </div>
                )}
                {formatContextUsage(detailTask.task) !== undefined && (
                  <div className="bg-tasks-fact">
                    <dt>{text("context")}</dt>
                    <dd>{formatContextUsage(detailTask.task)}</dd>
                  </div>
                )}
                {formatTokenUsage(detailTask.task) !== undefined && (
                  <div className="bg-tasks-fact">
                    <dt>{text("tokens")}</dt>
                    <dd>{formatTokenUsage(detailTask.task)}</dd>
                  </div>
                )}
                {formatToolUsage(detailTask.task) !== undefined && (
                  <div className="bg-tasks-fact">
                    <dt>{text("tools")}</dt>
                    <dd>{formatToolUsage(detailTask.task)}</dd>
                  </div>
                )}
                {detailTask.task.telemetryUnavailableReason && (
                  <div className="bg-tasks-fact">
                    <dt>{text("error")}</dt>
                    <dd className="bg-tasks-muted">
                      {text("telemetryUnavailable", { reason: detailTask.task.telemetryUnavailableReason })}
                    </dd>
                  </div>
                )}
                {detailTask.task.error && (
                  <div className="bg-tasks-fact is-error">
                    <dt>{text("error")}</dt>
                    <dd>{detailTask.task.error}</dd>
                  </div>
                )}
              </dl>

              <div className="bg-tasks-command-block">
                <div className="bg-tasks-fact-label">{text("command")}</div>
                <pre className="bg-tasks-command">{detailTask.task.command}</pre>
              </div>

              {detailTask.canReadResult && (
                <ResultSection
                  result={result}
                  resultState={resultState}
                  resultError={resultError}
                  text={text}
                />
              )}

              <section className="bg-tasks-output" data-bgtasks-section="output">
                <div className="bg-tasks-section-head">
                  <h3 className="bg-tasks-section-title">{text("outputTail")}</h3>
                  {!follow && (
                    <button type="button" className="bg-tasks-btn" onClick={onResumeFollow}>{text("follow")}</button>
                  )}
                </div>
                {logsState === "unavailable" ? (
                  <p className="bg-tasks-output-empty">
                    {detailTask.task.status === "running" ? text("noOutputYet") : text("outputNotFound")}
                  </p>
                ) : logsState === "error" ? (
                  <p className="bg-tasks-output-error">{logsError ?? text("outputError")}</p>
                ) : logsState === "loading" && !logs ? (
                  <p className="bg-tasks-output-empty">{text("outputLoading")}</p>
                ) : logs ? (
                  <pre
                    ref={logsRef}
                    className={`bg-tasks-output-pre${logs.text.length === 0 ? " is-empty" : ""}`}
                    onScroll={onLogsScroll}
                  >
                    {logs.text.length > 0 ? logs.text : text("noOutputYet")}
                  </pre>
                ) : (
                  <p className="bg-tasks-output-empty">{text("noOutputYet")}</p>
                )}
                {logs && (
                  <div className="bg-tasks-output-meta">
                    <span>
                      {logs.truncated
                        ? text("outputWindow", {
                            start: logs.windowStart,
                            end: logs.windowEnd,
                            total: logs.totalBytes,
                          })
                        : text("outputBytes", { bytes: formatBytes(logs.totalBytes) })}
                    </span>
                    <span>{`${formatBytes(logs.bytesWritten)} · ${formatDuration(taskRuntimeMs(logs.task, now))}`}</span>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export interface BackgroundTasksPanelProps {
  sessionId: string;
  active: boolean;
}

/** Effectful panel: remounts per session so a session change clears every bit of state. */
export function BackgroundTasksPanel({ sessionId, active }: BackgroundTasksPanelProps) {
  return <BackgroundTasksPanelSession key={sessionId} sessionId={sessionId} active={active} />;
}

function BackgroundTasksPanelSession({ sessionId, active }: BackgroundTasksPanelProps) {
  const { text } = useBackgroundTasksCopy();
  const pageHidden = usePageHidden();
  const [availability, setAvailability] = useState<Availability>("loading");
  const [tasks, setTasks] = useState<BackgroundTaskView[]>([]);
  const [counts, setCounts] = useState<BackgroundTaskCounts | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selected, setSelected] = useState<BackgroundTaskView | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [logs, setLogs] = useState<BackgroundTaskLogsResult | null>(null);
  const [logsState, setLogsState] = useState<LogsState>("idle");
  const [logsError, setLogsError] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [result, setResult] = useState<BackgroundTaskResultView | null>(null);
  const [resultState, setResultState] = useState<ResultState>("idle");
  const [resultError, setResultError] = useState<ResultError | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [stopAllArmed, setStopAllArmed] = useState(false);
  const [now, setNow] = useState(0);

  const generationRef = useRef(0);
  const tasksRef = useRef<BackgroundTaskView[]>([]);
  tasksRef.current = tasks;
  const nextCursorRef = useRef<string | null>(null);
  nextCursorRef.current = nextCursor;
  const selectedTaskIdRef = useRef<string | null>(null);
  selectedTaskIdRef.current = selectedTaskId;
  const loadedOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const actionBusyRef = useRef(false);
  const resultLoadingRef = useRef(false);
  const markedSeenRef = useRef(new Set<string>());
  const resultStatusKeyRef = useRef<string | null>(null);
  const logsPreRef = useRef<HTMLPreElement | null>(null);
  const stopAllTimerRef = useRef<number | null>(null);
  const runCycleOnceRef = useRef<() => Promise<void>>(async () => {});
  const cycleRunningRef = useRef<Promise<void> | null>(null);
  const cycleQueuedRef = useRef(false);

  useEffect(() => () => {
    generationRef.current += 1;
    cycleQueuedRef.current = false;
    if (stopAllTimerRef.current !== null) {
      window.clearTimeout(stopAllTimerRef.current);
      stopAllTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!follow) return;
    const element = logsPreRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [logs?.text, logs?.windowEnd, follow]);

  const handleLogsScroll = useCallback(() => {
    const element = logsPreRef.current;
    if (!element) return;
    const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= 4;
    setFollow((previous) => {
      if (atBottom && !previous) return true;
      if (!atBottom && previous) return false;
      return previous;
    });
  }, []);

  const applyTaskSnapshot = useCallback((snapshot: BackgroundTaskSnapshot) => {
    setSelected((previous) => (
      previous && previous.task.id === snapshot.id
        ? { ...previous, task: { ...previous.task, ...snapshot } }
        : previous
    ));
    setTasks((previous) => {
      const next = sortTaskViewsForUi(previous.map((view) => (
        view.task.id === snapshot.id ? { ...view, task: { ...view.task, ...snapshot } } : view
      )));
      tasksRef.current = next;
      return next;
    });
  }, []);

  const runCycleOnce = useCallback(async () => {
    const generation = generationRef.current;
    const alive = () => generation === generationRef.current;
    try {
      const listBody = await fetchJson(panelUrl(sessionId, "list"));
      if (!alive()) return;
      if (isRecord(listBody) && listBody.available === false) {
        setAvailability("unavailable");
        setListError(null);
        setTasks([]);
        tasksRef.current = [];
        setCounts(null);
        nextCursorRef.current = null;
        setNextCursor(null);
        loadedOlderRef.current = false;
        selectedTaskIdRef.current = null;
        setSelectedTaskId(null);
        setSelected(null);
        return;
      }
      if (!isRecord(listBody) || !Array.isArray(listBody.tasks)) {
        throw new PanelRequestError("malformed background task list response");
      }
      const list = listBody as unknown as BackgroundTaskListResult;
      setNow(Date.now());
      setAvailability("available");
      setListError(null);
      setCounts(isRecord(list.counts) ? (list.counts as unknown as BackgroundTaskCounts) : null);
      const merged = mergePolledTasks(tasksRef.current, list.tasks, loadedOlderRef.current);
      tasksRef.current = merged;
      setTasks(merged);
      if (!loadedOlderRef.current) {
        nextCursorRef.current = list.nextCursor ?? null;
        setNextCursor(list.nextCursor ?? null);
      } else if (list.nextCursor === null) {
        loadedOlderRef.current = false;
        nextCursorRef.current = null;
        setNextCursor(null);
      }

      const taskId = selectedTaskIdRef.current;
      if (taskId === null) return;

      let detailView: BackgroundTaskView | null = null;
      try {
        const detailBody = await fetchJson(panelUrl(sessionId, "detail", { taskId }));
        if (!alive()) return;
        if (!isRecord(detailBody) || !isRecord(detailBody.task)) {
          throw new PanelRequestError("malformed background task detail response");
        }
        detailView = (detailBody as unknown as BackgroundTaskDetailResult).task;
        setDetailError(null);
        setSelected(detailView);
        setTasks((previous) => {
          const next = mergeTaskView(previous, detailView as BackgroundTaskView);
          tasksRef.current = next;
          return next;
        });
      } catch (error) {
        if (!alive()) return;
        setDetailError(errorText(error));
      }

      if (detailView && detailView.task.status !== "running" && !detailView.seen && !markedSeenRef.current.has(detailView.task.id)) {
        try {
          const markedBody = await postAction(sessionId, { action: "mark_seen", taskIds: [detailView.task.id] });
          if (!alive()) return;
          markedSeenRef.current.add(detailView.task.id);
          if (isRecord(markedBody) && isRecord(markedBody.counts)) {
            setCounts(markedBody.counts as unknown as BackgroundTaskCounts);
          }
          const id = detailView.task.id;
          setSelected((previous) => (
            previous && previous.task.id === id ? { ...previous, seen: true } : previous
          ));
          setTasks((previous) => {
            const next = previous.map((view) => (view.task.id === id ? { ...view, seen: true } : view));
            tasksRef.current = next;
            return next;
          });
        } catch {
          // Marking seen is an acknowledgement, never a reason to break the panel.
        }
      }

      try {
        const logsBody = await fetchJson(panelUrl(sessionId, "logs", {
          taskId,
          maxBytes: BACKGROUND_TASKS_MAX_LOG_BYTES,
          tail: "true",
        }));
        if (!alive() || selectedTaskIdRef.current !== taskId) return;
        if (!isRecord(logsBody)) throw new PanelRequestError("malformed background task logs response");
        setLogs(logsBody as unknown as BackgroundTaskLogsResult);
        setLogsState("ready");
        setLogsError(null);
      } catch (error) {
        if (!alive() || selectedTaskIdRef.current !== taskId) return;
        if (error instanceof PanelRequestError && error.code === "LOG_UNAVAILABLE") {
          setLogs(null);
          setLogsState("unavailable");
          setLogsError(null);
        } else {
          setLogsState("error");
          setLogsError(errorText(error));
        }
      }

      if (detailView?.canReadResult) {
        const key = `${detailView.task.id}:${detailView.task.status}`;
        if (resultStatusKeyRef.current !== key) {
          resultStatusKeyRef.current = key;
          setResultState("loading");
          setResultError(null);
          try {
            const resultBody = await fetchJson(panelUrl(sessionId, "result", { taskId }));
            if (!alive() || selectedTaskIdRef.current !== taskId) return;
            setResult(resultBody as BackgroundTaskResultView);
            setResultState("ready");
          } catch (error) {
            if (!alive() || selectedTaskIdRef.current !== taskId) return;
            setResult(null);
            setResultState("error");
            setResultError(
              error instanceof PanelRequestError
                ? { message: error.message, ...(error.code ? { code: error.code } : {}) }
                : { message: errorText(error) },
            );
          }
        }
      }
    } catch (error) {
      if (!alive()) return;
      if (error instanceof PanelRequestError && error.code === "UNAVAILABLE") {
        setAvailability("unavailable");
        setListError(null);
        return;
      }
      setAvailability((previous) => (previous === "loading" ? "available" : previous));
      setListError(errorText(error));
    }
  }, [sessionId]);

  runCycleOnceRef.current = runCycleOnce;

  const requestCycle = useCallback((queueIfBusy = false): Promise<void> => {
    const running = cycleRunningRef.current;
    if (running) {
      if (queueIfBusy) cycleQueuedRef.current = true;
      return queueIfBusy ? running : Promise.resolve();
    }
    const work = (async () => {
      do {
        cycleQueuedRef.current = false;
        await runCycleOnceRef.current();
      } while (cycleQueuedRef.current);
    })();
    const loop = work.finally(() => {
      if (cycleRunningRef.current === loop) cycleRunningRef.current = null;
    });
    cycleRunningRef.current = loop;
    return loop;
  }, []);

  useEffect(() => {
    if (!active) return;
    void requestCycle(true);
  }, [active, requestCycle]);

  useEffect(() => {
    if (!active || pageHidden || availability !== "available") return;
    const timer = window.setInterval(() => {
      void requestCycle(false);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, availability, pageHidden, requestCycle]);

  const handleRefresh = useCallback(() => {
    void requestCycle(true);
  }, [requestCycle]);

  const handleRetry = useCallback(() => {
    setAvailability("loading");
    setListError(null);
    void requestCycle(true);
  }, [requestCycle]);

  const handleOpenTask = useCallback((view: BackgroundTaskView) => {
    const id = view.task.id;
    selectedTaskIdRef.current = id;
    setSelectedTaskId(id);
    setSelected(view);
    setDetailError(null);
    setLogs(null);
    setLogsState("loading");
    setLogsError(null);
    setFollow(true);
    setResult(null);
    setResultState("idle");
    setResultError(null);
    resultStatusKeyRef.current = null;
    setActionMessage(null);
    setActionError(null);
    void requestCycle(true);
  }, [requestCycle]);

  const handleBack = useCallback(() => {
    selectedTaskIdRef.current = null;
    setSelectedTaskId(null);
    setSelected(null);
    setDetailError(null);
    setLogs(null);
    setLogsState("idle");
    setLogsError(null);
    setResult(null);
    setResultState("idle");
    setResultError(null);
    resultStatusKeyRef.current = null;
    setFollow(true);
  }, []);

  const handleResumeFollow = useCallback(() => {
    setFollow(true);
    const element = logsPreRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    void requestCycle(true);
  }, [requestCycle]);

  const handleLoadOlder = useCallback(async () => {
    const cursor = nextCursorRef.current;
    if (!cursor || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const generation = generationRef.current;
    try {
      const body = await fetchJson(panelUrl(sessionId, "list", { cursor }));
      if (generation !== generationRef.current) return;
      if (isRecord(body) && body.available === false) {
        setAvailability("unavailable");
        return;
      }
      if (!isRecord(body) || !Array.isArray(body.tasks)) {
        throw new PanelRequestError("malformed background task list response");
      }
      const list = body as unknown as BackgroundTaskListResult;
      const byId = new Map(tasksRef.current.map((view) => [view.task.id, view]));
      for (const view of list.tasks) byId.set(view.task.id, view);
      const merged = sortTaskViewsForUi([...byId.values()]);
      tasksRef.current = merged;
      setTasks(merged);
      if (isRecord(list.counts)) setCounts(list.counts);
      loadedOlderRef.current = true;
      nextCursorRef.current = list.nextCursor ?? null;
      setNextCursor(list.nextCursor ?? null);
      setListError(null);
    } catch (error) {
      if (generation !== generationRef.current) return;
      setListError(errorText(error));
    } finally {
      if (generation === generationRef.current) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [sessionId]);

  const handleActionFailure = useCallback((error: unknown) => {
    if (error instanceof PanelRequestError && error.code === "UNAVAILABLE") {
      setAvailability("unavailable");
      setListError(null);
      return;
    }
    return error;
  }, []);

  const handleStop = useCallback(async (view: BackgroundTaskView) => {
    if (actionBusyRef.current || view.task.status !== "running") return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(text("stopping", { name: taskDisplayName(view.task) }));
    const generation = generationRef.current;
    try {
      const body = await postAction(sessionId, { action: "stop", taskId: view.task.id });
      if (generation !== generationRef.current) return;
      if (!isRecord(body) || !isRecord(body.task)) throw new PanelRequestError("malformed stop response");
      const stopped = body as unknown as BackgroundTaskStopResult;
      setActionMessage(text("stoppedTask", { name: taskDisplayName(stopped.task) }));
      applyTaskSnapshot(stopped.task);
      await requestCycle(true);
    } catch (error) {
      if (generation !== generationRef.current) return;
      const visible = handleActionFailure(error);
      if (visible) setActionError(text("stopFailed", { message: errorText(visible) }));
    } finally {
      if (generation === generationRef.current) {
        actionBusyRef.current = false;
        setActionBusy(false);
      }
    }
  }, [applyTaskSnapshot, text, handleActionFailure, requestCycle, sessionId]);

  const clearStopAllTimer = useCallback(() => {
    if (stopAllTimerRef.current !== null) {
      window.clearTimeout(stopAllTimerRef.current);
      stopAllTimerRef.current = null;
    }
  }, []);

  const runStopAll = useCallback(async () => {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(text("stoppingAll"));
    const generation = generationRef.current;
    try {
      const ids: string[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < 20; page += 1) {
        const body = await fetchJson(panelUrl(sessionId, "list", {
          ...(cursor !== undefined ? { cursor } : {}),
          limit: 50,
        }));
        if (generation !== generationRef.current) return;
        if (isRecord(body) && body.available === false) {
          setAvailability("unavailable");
          return;
        }
        if (!isRecord(body) || !Array.isArray(body.tasks)) {
          throw new PanelRequestError("malformed background task list response");
        }
        for (const view of body.tasks as BackgroundTaskView[]) {
          if (view.task.status === "running" && !seen.has(view.task.id)) {
            seen.add(view.task.id);
            ids.push(view.task.id);
          }
        }
        const next = isRecord(body) && typeof body.nextCursor === "string" ? body.nextCursor : null;
        if (!next || ids.length >= 1000) break;
        cursor = next;
      }
      if (ids.length === 0) {
        setActionMessage(text("noRunning"));
        return;
      }
      const body = await postAction(sessionId, { action: "stop_all", taskIds: ids.slice(0, 1000) });
      if (generation !== generationRef.current) return;
      if (!isRecord(body) || typeof body.stopped !== "number") {
        throw new PanelRequestError("malformed stop_all response");
      }
      const stopped = body as unknown as BackgroundTaskStopAllResult;
      if (stopped.failed > 0) {
        setActionMessage(text("stoppedAllPartial", { stopped: stopped.stopped, failed: stopped.failed }));
        const failures = stopped.results
          .filter((entry) => entry.outcome === "failed" && entry.error)
          .map((entry) => entry.error)
          .join("; ");
        if (failures) setActionError(failures);
      } else {
        setActionMessage(text("stoppedAll", { count: stopped.stopped }));
      }
      await requestCycle(true);
    } catch (error) {
      if (generation !== generationRef.current) return;
      const visible = handleActionFailure(error);
      if (visible) setActionError(text("stopAllFailed", { message: errorText(visible) }));
    } finally {
      if (generation === generationRef.current) {
        actionBusyRef.current = false;
        setActionBusy(false);
      }
    }
  }, [text, handleActionFailure, requestCycle, sessionId]);

  const handleStopAll = useCallback(() => {
    if (actionBusyRef.current) return;
    if ((counts?.running ?? 0) === 0) {
      clearStopAllTimer();
      setStopAllArmed(false);
      setActionMessage(text("noRunning"));
      return;
    }
    if (!stopAllArmed) {
      setStopAllArmed(true);
      clearStopAllTimer();
      stopAllTimerRef.current = window.setTimeout(() => {
        stopAllTimerRef.current = null;
        setStopAllArmed(false);
      }, 4000);
      return;
    }
    clearStopAllTimer();
    setStopAllArmed(false);
    void runStopAll();
  }, [clearStopAllTimer, text, counts?.running, runStopAll, stopAllArmed]);

  const handleRerun = useCallback(async (view: BackgroundTaskView) => {
    if (actionBusyRef.current || !view.canRerun) return;
    actionBusyRef.current = true;
    setActionBusy(true);
    setActionError(null);
    setActionMessage(text("rerunning", { name: taskDisplayName(view.task) }));
    const generation = generationRef.current;
    try {
      const body = await postAction(sessionId, { action: "rerun", taskId: view.task.id });
      if (generation !== generationRef.current) return;
      if (!isRecord(body) || !isRecord(body.task)) throw new PanelRequestError("malformed rerun response");
      const rerun = body as unknown as BackgroundTaskRerunResult;
      setActionMessage(text("reran", { name: taskDisplayName(rerun.task) }));
      selectedTaskIdRef.current = rerun.task.id;
      setSelectedTaskId(rerun.task.id);
      setSelected(null);
      setDetailError(null);
      setLogs(null);
      setLogsState("loading");
      setLogsError(null);
      setFollow(true);
      setResult(null);
      setResultState("idle");
      setResultError(null);
      resultStatusKeyRef.current = null;
      await requestCycle(true);
    } catch (error) {
      if (generation !== generationRef.current) return;
      const visible = handleActionFailure(error);
      if (visible) setActionError(text("rerunFailed", { message: errorText(visible) }));
    } finally {
      if (generation === generationRef.current) {
        actionBusyRef.current = false;
        setActionBusy(false);
      }
    }
  }, [text, handleActionFailure, requestCycle, sessionId]);

  const handleCopyOutputPath = useCallback(async (view: BackgroundTaskView) => {
    try {
      await copyText(view.task.outputPath);
      setActionError(null);
      setActionMessage(text("copied"));
    } catch {
      setActionError(text("copyFailed"));
    }
  }, [text]);

  const handleLoadResult = useCallback(async (view: BackgroundTaskView) => {
    if (resultLoadingRef.current) return;
    resultLoadingRef.current = true;
    setResultState("loading");
    setResultError(null);
    const generation = generationRef.current;
    try {
      const body = await fetchJson(panelUrl(sessionId, "result", { taskId: view.task.id }));
      if (generation !== generationRef.current) return;
      setResult(body as BackgroundTaskResultView);
      setResultState("ready");
      resultStatusKeyRef.current = `${view.task.id}:${view.task.status}`;
    } catch (error) {
      if (generation !== generationRef.current) return;
      setResult(null);
      setResultState("error");
      setResultError(
        error instanceof PanelRequestError
          ? { message: error.message, ...(error.code ? { code: error.code } : {}) }
          : { message: errorText(error) },
      );
    } finally {
      resultLoadingRef.current = false;
    }
  }, [sessionId]);

  return (
    <BackgroundTasksPanelView
      availability={availability}
      tasks={tasks}
      counts={counts}
      nextCursor={nextCursor}
      loadingOlder={loadingOlder}
      listError={listError}
      selectedTaskId={selectedTaskId}
      selected={selected}
      detailError={detailError}
      logs={logs}
      logsState={logsState}
      logsError={logsError}
      follow={follow}
      result={result}
      resultState={resultState}
      resultError={resultError}
      actionMessage={actionMessage}
      actionError={actionError}
      actionBusy={actionBusy}
      stopAllArmed={stopAllArmed}
      onRefresh={handleRefresh}
      onRetry={handleRetry}
      onLoadOlder={() => { void handleLoadOlder(); }}
      onOpenTask={handleOpenTask}
      onBack={handleBack}
      onStop={(view) => { void handleStop(view); }}
      onStopAll={handleStopAll}
      onRerun={(view) => { void handleRerun(view); }}
      onCopyOutputPath={(view) => { void handleCopyOutputPath(view); }}
      onLoadResult={(view) => { void handleLoadResult(view); }}
      onResumeFollow={handleResumeFollow}
      logsRef={logsPreRef}
      onLogsScroll={handleLogsScroll}
      now={now}
    />
  );
}
