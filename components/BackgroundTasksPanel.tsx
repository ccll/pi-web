"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { copyText } from "@/lib/clipboard";
import { openStackedDialog } from "@/lib/stacked-dialog";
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

export type BackgroundTasksConfirm =
  | { kind: "stop"; taskId: string; name: string }
  | { kind: "stopAll"; count: number };

type PanelIconName = "refresh" | "stop" | "stopAll" | "older" | "back" | "rerun" | "copy" | "result" | "follow" | "spinner";

function PanelIcon({ name }: { name: PanelIconName }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 14 14",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "spinner") {
    return (
      <svg {...common} className="bg-tasks-spin">
        <circle cx="7" cy="7" r="5" strokeWidth="2" opacity="0.25" />
        <path d="M12 7a5 5 0 0 0-5-5" strokeWidth="2" />
      </svg>
    );
  }
  if (name === "refresh") {
    return (
      <svg {...common}>
        <path d="M11.4 7a4.4 4.4 0 1 1-1.3-3.1" />
        <path d="M11.4 2.2v3h-3" />
      </svg>
    );
  }
  if (name === "stop") {
    return (
      <svg {...common}>
        <rect x="3.2" y="3.2" width="7.6" height="7.6" rx="1.4" />
      </svg>
    );
  }
  if (name === "stopAll") {
    return (
      <svg {...common}>
        <rect x="2.4" y="4.2" width="6.4" height="6.4" rx="1.2" />
        <rect x="5.2" y="2.4" width="6.4" height="6.4" rx="1.2" />
      </svg>
    );
  }
  if (name === "older") {
    return (
      <svg {...common}>
        <path d="M3 5.5 7 9.5 11 5.5" />
      </svg>
    );
  }
  if (name === "back") {
    return (
      <svg {...common}>
        <path d="M10.6 7H3.4" />
        <path d="M6.4 4 3.4 7l3 3" />
      </svg>
    );
  }
  if (name === "rerun") {
    return (
      <svg {...common}>
        <path d="M3.1 7a3.9 3.9 0 1 0 1.2-2.8" />
        <path d="M3.1 2.4v2.6h2.6" />
        <path d="M6.3 5.4 8.8 7l-2.5 1.6z" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (name === "copy") {
    return (
      <svg {...common}>
        <rect x="5" y="5" width="7" height="7" rx="1.4" />
        <path d="M9 5V3.5A1.5 1.5 0 0 0 7.5 2h-4A1.5 1.5 0 0 0 2 3.5v4A1.5 1.5 0 0 0 3.5 9H5" />
      </svg>
    );
  }
  if (name === "result") {
    return (
      <svg {...common}>
        <path d="M7 2.5v6.5" />
        <path d="M4.5 6.5 7 9l2.5-2.5" />
        <path d="M2.5 11.5h9" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M7 2.5v8" />
      <path d="M4 7.5 7 10.5l3-3" />
    </svg>
  );
}

function PanelIconButton({
  label,
  icon,
  onClick,
  disabled = false,
  danger = false,
  action,
}: {
  label: string;
  icon: PanelIconName;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  action: string;
}) {
  return (
    <button
      type="button"
      className={`bg-tasks-btn${danger ? " is-danger" : ""}`}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      data-bgtasks-action={action}
    >
      <PanelIcon name={icon} />
    </button>
  );
}

function RunningDots() {
  return (
    <span className="bg-tasks-running-dots" aria-hidden="true" data-bgtasks-running-dots>
      <span className="bg-tasks-running-dot is-1">.</span>
      <span className="bg-tasks-running-dot is-2">.</span>
      <span className="bg-tasks-running-dot is-3">.</span>
    </span>
  );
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
  confirm: BackgroundTasksConfirm | null;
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
  onConfirm: () => void;
  onCancelConfirm: () => void;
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
  confirm,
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
  onConfirm,
  onCancelConfirm,
  onResumeFollow,
  logsRef,
  onLogsScroll,
  now,
}: BackgroundTasksPanelViewProps) {
  const { text } = useBackgroundTasksCopy();
  const confirmRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!confirm) return;
    return openStackedDialog(document, confirmRef.current, onCancelConfirm);
  }, [confirm, onCancelConfirm]);

  if (availability === "unavailable") {
    return (
      <div className="bg-tasks-panel" data-bgtasks-panel>
        <div className="bg-tasks-unavailable" role="status">
          <p>{text("unavailable")}</p>
          <PanelIconButton label={text("retry")} icon="refresh" onClick={onRetry} action="retry" />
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
          <PanelIconButton label={text("refresh")} icon="refresh" onClick={onRefresh} action="refresh" />
          <PanelIconButton
            label={text("stopAll")}
            icon="stopAll"
            danger
            disabled={actionBusy}
            onClick={onStopAll}
            action="stop-all"
          />
          {nextCursor !== null && (
            <PanelIconButton
              label={loadingOlder ? text("loadingOlder") : text("loadOlder")}
              icon={loadingOlder ? "spinner" : "older"}
              disabled={loadingOlder || actionBusy}
              onClick={onLoadOlder}
              action="load-older"
            />
          )}
        </div>
      </header>

      {actionMessage !== null && <div className="bg-tasks-action" role="status">{actionMessage}</div>}
      {actionError !== null && <div className="bg-tasks-action-error" role="alert">{actionError}</div>}

      {listError !== null && (
        <div className="bg-tasks-error-banner" role="alert">
          <span>{text("loadError", { message: listError })}</span>
          <PanelIconButton label={text("retry")} icon="refresh" onClick={onRetry} action="retry" />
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
            <PanelIconButton label={text("back")} icon="back" onClick={onBack} action="back" />
            {detailTask && (
              <>
                <div className="bg-tasks-detail-identity">
                  <span className="bg-tasks-name">{detailName}</span>
                  <span className="bg-tasks-id">{detailTask.task.id}</span>
                  <span className="bg-tasks-kind">{detailTask.kind}</span>
                  <span className={`bg-tasks-status is-${detailTask.task.status}`}>
                    {text(statusLabelKey(detailTask.task.status))}
                  </span>
                </div>
                <div className="bg-tasks-detail-actions">
                  {detailTask.task.status === "running" && (
                    <PanelIconButton
                      label={text("stop")}
                      icon="stop"
                      danger
                      disabled={actionBusy}
                      onClick={() => onStop(detailTask)}
                      action="stop"
                    />
                  )}
                  {detailTask.canRerun && (
                    <PanelIconButton
                      label={text("rerun")}
                      icon="rerun"
                      disabled={actionBusy}
                      onClick={() => onRerun(detailTask)}
                      action="rerun"
                    />
                  )}
                  <PanelIconButton
                    label={text("copyPath")}
                    icon="copy"
                    onClick={() => onCopyOutputPath(detailTask)}
                    action="copy"
                  />
                  {detailTask.canReadResult && (
                    <PanelIconButton
                      label={resultState === "loading" ? text("loadingResult") : text("loadResult")}
                      icon={resultState === "loading" ? "spinner" : "result"}
                      disabled={resultState === "loading"}
                      onClick={() => onLoadResult(detailTask)}
                      action="load-result"
                    />
                  )}
                </div>
              </>
            )}
          </div>

          {detailError !== null && (
            <div className="bg-tasks-error-banner" role="alert">
              <span>{text("detailLoadError", { message: detailError })}</span>
              <PanelIconButton label={text("retry")} icon="refresh" onClick={onRefresh} action="retry" />
            </div>
          )}

          {!detailTask ? (
            <p className="bg-tasks-muted bg-tasks-loading">{text("detailLoading")}</p>
          ) : (
            <>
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
                <div className="bg-tasks-fact is-wide">
                  <dt>{text("outputPath")}</dt>
                  <dd className="bg-tasks-path">{detailTask.task.outputPath}</dd>
                </div>
                <div className="bg-tasks-fact is-wide">
                  <dt>{text("cwd")}</dt>
                  <dd className="bg-tasks-path">{detailTask.task.cwd}</dd>
                </div>
                {detailTask.task.description && compactWhitespace(detailTask.task.description) !== compactWhitespace(detailName) && (
                  <div className="bg-tasks-fact is-wide">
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
                  <div className="bg-tasks-fact is-wide">
                    <dt>{text("error")}</dt>
                    <dd className="bg-tasks-muted">
                      {text("telemetryUnavailable", { reason: detailTask.task.telemetryUnavailableReason })}
                    </dd>
                  </div>
                )}
                {detailTask.task.error && (
                  <div className="bg-tasks-fact is-wide is-error">
                    <dt>{text("error")}</dt>
                    <dd>{detailTask.task.error}</dd>
                  </div>
                )}
              </dl>

              <div className="bg-tasks-command-block">
                <div className="bg-tasks-fact-label">{text("command")}</div>
                <pre className="bg-tasks-command" title={detailTask.task.command}>{detailTask.task.command}</pre>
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
                    <PanelIconButton label={text("follow")} icon="follow" onClick={onResumeFollow} action="follow" />
                  )}
                </div>
                {logsState === "unavailable" ? (
                  <>
                    <p className="bg-tasks-output-empty">
                      {detailTask.task.status === "running" ? text("noOutputYet") : text("outputNotFound")}
                    </p>
                    {detailTask.task.status === "running" && <RunningDots />}
                  </>
                ) : logsState === "error" ? (
                  <>
                    <p className="bg-tasks-output-error">{logsError ?? text("outputError")}</p>
                    {detailTask.task.status === "running" && <RunningDots />}
                  </>
                ) : logsState === "loading" && !logs ? (
                  <>
                    <p className="bg-tasks-output-empty">{text("outputLoading")}</p>
                    {detailTask.task.status === "running" && <RunningDots />}
                  </>
                ) : logs ? (
                  <pre
                    ref={logsRef}
                    className={`bg-tasks-output-pre${logs.text.length === 0 ? " is-empty" : ""}`}
                    onScroll={onLogsScroll}
                  >
                    {logs.text.length > 0 ? logs.text : text("noOutputYet")}
                    {detailTask.task.status === "running" && <RunningDots />}
                  </pre>
                ) : (
                  <>
                    <p className="bg-tasks-output-empty">{text("noOutputYet")}</p>
                    {detailTask.task.status === "running" && <RunningDots />}
                  </>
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
      {confirm !== null && (
        <div
          className="bg-tasks-confirm-layer"
          onClick={(event) => {
            if (event.target === event.currentTarget) onCancelConfirm();
          }}
        >
          <div
            ref={confirmRef}
            className="bg-tasks-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="bg-tasks-confirm-message"
            tabIndex={-1}
            data-bgtasks-confirm={confirm.kind}
          >
            <p id="bg-tasks-confirm-message" className="bg-tasks-confirm-message">
              {confirm.kind === "stop"
                ? text("stopConfirm", { name: confirm.name })
                : text("stopAllConfirm", { count: confirm.count })}
            </p>
            <div className="bg-tasks-confirm-actions">
              <button type="button" className="bg-tasks-confirm-btn" onClick={onCancelConfirm}>
                {text("cancel")}
              </button>
              <button type="button" className="bg-tasks-confirm-btn is-danger" onClick={onConfirm}>
                {confirm.kind === "stopAll" ? text("stopAll") : text("stop")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface BackgroundTasksPanelProps {
  sessionId: string;
  active: boolean;
  /** The top-bar badge follows the panel's counts while it is open. */
  onCountsChange?: (counts: Pick<BackgroundTaskCounts, "running" | "total"> | null) => void;
}

/** Effectful panel: remounts per session so a session change clears every bit of state. */
export function BackgroundTasksPanel({ sessionId, active, onCountsChange }: BackgroundTasksPanelProps) {
  return (
    <BackgroundTasksPanelSession
      key={sessionId}
      sessionId={sessionId}
      active={active}
      onCountsChange={onCountsChange}
    />
  );
}

function BackgroundTasksPanelSession({ sessionId, active, onCountsChange }: BackgroundTasksPanelProps) {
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
  const [confirm, setConfirm] = useState<BackgroundTasksConfirm | null>(null);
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
  const runCycleOnceRef = useRef<() => Promise<void>>(async () => {});
  const cycleRunningRef = useRef<Promise<void> | null>(null);
  const cycleQueuedRef = useRef(false);

  useEffect(() => () => {
    generationRef.current += 1;
    cycleQueuedRef.current = false;
  }, []);

  const runningCount = counts?.running ?? 0;
  const totalCount = counts?.total ?? 0;
  const hasCounts = counts !== null;
  useEffect(() => {
    if (availability === "unavailable") onCountsChange?.(null);
    else if (availability === "available" && hasCounts) {
      onCountsChange?.({ running: runningCount, total: totalCount });
    }
  }, [availability, hasCounts, onCountsChange, runningCount, totalCount]);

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
    setConfirm(null);
    void requestCycle(true);
  }, [requestCycle]);

  const handleBack = useCallback(() => {
    selectedTaskIdRef.current = null;
    setConfirm(null);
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

  const runStop = useCallback(async (view: BackgroundTaskView) => {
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

  const handleStop = useCallback((view: BackgroundTaskView) => {
    if (actionBusyRef.current || view.task.status !== "running") return;
    setConfirm({ kind: "stop", taskId: view.task.id, name: taskDisplayName(view.task) });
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
    const running = counts?.running ?? 0;
    if (running === 0) {
      setActionMessage(text("noRunning"));
      return;
    }
    setConfirm({ kind: "stopAll", count: running });
  }, [text, counts?.running]);

  const handleCancelConfirm = useCallback(() => {
    setConfirm(null);
  }, []);

  const handleConfirm = useCallback(() => {
    const pending = confirm;
    setConfirm(null);
    if (!pending) return;
    if (pending.kind === "stopAll") {
      void runStopAll();
      return;
    }
    const view = selectedTaskIdRef.current === pending.taskId
      ? selected
      : tasksRef.current.find((item) => item.task.id === pending.taskId) ?? null;
    if (view) void runStop(view);
  }, [confirm, runStop, runStopAll, selected]);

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
      confirm={confirm}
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
      onConfirm={handleConfirm}
      onCancelConfirm={handleCancelConfirm}
      onResumeFollow={handleResumeFollow}
      logsRef={logsPreRef}
      onLogsScroll={handleLogsScroll}
      now={now}
    />
  );
}
