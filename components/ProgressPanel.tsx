"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  progressCounts,
  progressIsComplete,
  progressMainTaskStatus,
  type ProgressAnchors,
  type ProgressHistoryItem,
  type ProgressState,
  type ProgressTaskStatus,
} from "@/lib/progress";
import { useProgressCopy } from "@/lib/progress-copy";

export const PROGRESS_MODE_STORAGE_KEY = "pi-web:progress-panel-mode";
export const PROGRESS_RESTORE_STORAGE_KEY = "pi-web:progress-panel-restore-mode";
const LEGACY_COLLAPSED_STORAGE_KEY = "pi-web:progress-panel-collapsed";
/** Below this active share the active arc is too short to read, so the whole ring breathes instead. */
export const PROGRESS_RING_MIN_ACTIVE_SHARE = 0.1;

export type ProgressPanelMode = "expanded" | "collapsed" | "minimized";
export type ProgressPanelVisibleMode = "expanded" | "collapsed";
export type ProgressPanelModeAction = "toggle" | "minimize" | "restore";

export interface ProgressPanelModeState {
  mode: ProgressPanelMode;
  /** The visible mode the circle returns to when restored. */
  restore: ProgressPanelVisibleMode;
}

function readModePreference(): ProgressPanelModeState {
  if (typeof window === "undefined") return { mode: "expanded", restore: "expanded" };
  try {
    const storedMode = window.localStorage.getItem(PROGRESS_MODE_STORAGE_KEY);
    const storedRestore = window.localStorage.getItem(PROGRESS_RESTORE_STORAGE_KEY);
    const restore: ProgressPanelVisibleMode = storedRestore === "collapsed" ? "collapsed" : "expanded";
    if (storedMode === "minimized") return { mode: "minimized", restore };
    if (storedMode === "expanded" || storedMode === "collapsed") return { mode: storedMode, restore: storedMode };
    const collapsed = window.localStorage.getItem(LEGACY_COLLAPSED_STORAGE_KEY) === "1";
    return collapsed ? { mode: "collapsed", restore: "collapsed" } : { mode: "expanded", restore: "expanded" };
  } catch {
    return { mode: "expanded", restore: "expanded" };
  }
}

function writeModePreference(state: ProgressPanelModeState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROGRESS_MODE_STORAGE_KEY, state.mode);
    window.localStorage.setItem(PROGRESS_RESTORE_STORAGE_KEY, state.restore);
  } catch {
    // Storage being unavailable leaves the panel's current state in place.
  }
}

/**
 * Header clicks toggle expanded <-> title bar; the minimize button jumps
 * straight to the circle; the circle restores the visible mode it came from.
 */
export function nextProgressPanelModeState(
  state: ProgressPanelModeState,
  action: ProgressPanelModeAction,
): ProgressPanelModeState {
  switch (action) {
    case "toggle": {
      if (state.mode === "minimized") return state;
      const mode: ProgressPanelVisibleMode = state.mode === "expanded" ? "collapsed" : "expanded";
      return { mode, restore: mode };
    }
    case "minimize":
      if (state.mode === "minimized") return state;
      return { mode: "minimized", restore: state.mode };
    case "restore":
      if (state.mode !== "minimized") return state;
      return { mode: state.restore, restore: state.restore };
  }
}

function ProgressSpinnerDots() {
  return (
    <>
      {Array.from({ length: 8 }, (_, index) => {
        const angle = (index / 8) * Math.PI * 2;
        return (
          <circle
            key={index}
            cx={8 + Math.sin(angle) * 6.0667}
            cy={8 - Math.cos(angle) * 6.0667}
            r="1.6"
            fill="currentColor"
            opacity={0.22 + index * 0.11}
          />
        );
      })}
    </>
  );
}

// The pending frame uses a 1:1 CSS-pixel grid (12px viewBox) with integer dot
// centres so every dot has the same fractional pixel phase and rasterizes the
// same size at DPR 1; the fractional coordinates of the rotating spinner made
// some static dots look wider than others on a 1080p screen.
const PENDING_DOT_RADIUS = 0.8;
const PENDING_DOT_POSITIONS: readonly (readonly [number, number])[] = [
  [6, 2],
  [9, 3],
  [10, 6],
  [9, 9],
  [6, 10],
  [3, 9],
  [2, 6],
  [3, 3],
];

function ProgressPendingDots() {
  return (
    <>
      {PENDING_DOT_POSITIONS.map(([cx, cy], index) => (
        <circle
          key={index}
          cx={cx}
          cy={cy}
          r={PENDING_DOT_RADIUS}
          fill="currentColor"
          opacity="1"
        />
      ))}
    </>
  );
}

function ProgressStatusIcon({
  status,
  mainRing = false,
}: {
  status: ProgressTaskStatus;
  mainRing?: boolean;
}) {
  if (status === "completed") {
    return (
      <svg className="progress-task-icon is-completed" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" className="progress-task-icon-fill" />
        <path d="M4.8 8.2l2.1 2.1 4.3-4.6" className="progress-task-icon-check" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="progress-spinner" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 16 16">
          <ProgressSpinnerDots />
        </svg>
      </span>
    );
  }
  if (!mainRing) {
    return (
      <span className="progress-spinner-static" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 12 12">
          <ProgressPendingDots />
        </svg>
      </span>
    );
  }
  return (
    <>
      <span className="progress-task-dot" aria-hidden="true" />
      <svg className="progress-task-dot-mobile" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <circle className="progress-task-dot-ring" cx="6" cy="6" r="5" />
      </svg>
    </>
  );
}

function ProgressRowLink({ anchor, onOpenAnchor, children }: {
  anchor: string;
  onOpenAnchor: (entryId: string) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="progress-row-link"
      data-progress-anchor={anchor}
      onClick={() => onOpenAnchor(anchor)}
    >
      {children}
    </button>
  );
}

/** Archived main tasks in history order: the green circular check and the title only. */
function ProgressHistoryRows({ history, anchors, onOpenAnchor }: {
  history: readonly ProgressHistoryItem[];
  anchors?: readonly (string | null)[];
  onOpenAnchor?: (entryId: string) => void;
}) {
  if (history.length === 0) return null;
  return (
    <ul className="progress-history-list">
      {history.map((item, index) => {
        const content = (
          <>
            <ProgressStatusIcon status="completed" />
            <span className="progress-history-title">{item.title}</span>
          </>
        );
        const anchor = anchors?.[index];
        return (
          <li
            key={`${item.title}-${index}`}
            className="progress-history-item"
            data-progress-history-status="completed"
          >
            {onOpenAnchor && anchor
              ? <ProgressRowLink anchor={anchor} onOpenAnchor={onOpenAnchor}>{content}</ProgressRowLink>
              : content}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The hierarchical task rows shared by the floating panel and an
 * `update_progress` tool card: archived main tasks first in history order
 * (green check rows), then the current main task row (solid hollow SVG ring while
 * open, green check once complete) with its plan-ordered subtasks indented beneath it.
 */
export function ProgressTaskList({
  progress,
  className,
  onOpenAnchor,
}: {
  progress: Pick<ProgressState, "mainTask" | "tasks"> & {
    history?: readonly ProgressHistoryItem[];
    anchors?: ProgressAnchors;
  };
  className?: string;
  onOpenAnchor?: (entryId: string) => void;
}) {
  const history = progress.history ?? [];
  const mainComplete = progressIsComplete(progress);
  const mainAnchor = progress.anchors?.mainTask;
  const mainContent = (
    <>
      <ProgressStatusIcon status={mainComplete ? "completed" : "pending"} mainRing />
      <span className="progress-main-title">{progress.mainTask.title}</span>
    </>
  );
  return (
    <div className={`progress-tasks${className ? ` ${className}` : ""}`}>
      <ProgressHistoryRows
        history={history}
        anchors={progress.anchors?.history}
        onOpenAnchor={onOpenAnchor}
      />
      <div
        className="progress-main-task"
        data-progress-main-task
        data-progress-main-status={progressMainTaskStatus(progress)}
        data-progress-main-expanded="true"
        data-progress-main-complete={mainComplete ? "true" : undefined}
      >
        <div className="progress-main-row">
          {onOpenAnchor && mainAnchor
            ? <ProgressRowLink anchor={mainAnchor} onOpenAnchor={onOpenAnchor}>{mainContent}</ProgressRowLink>
            : mainContent}
        </div>
        {progress.tasks.length > 0 && (
          <ul className="progress-task-list">
            {progress.tasks.map((task, index) => {
              const content = (
                <>
                  <ProgressStatusIcon status={task.status} />
                  <span className="progress-task-title">{task.title}</span>
                </>
              );
              const anchor = progress.anchors?.tasks[index];
              return (
                <li
                  key={`${task.status}-${index}`}
                  className="progress-task"
                  data-progress-status={task.status}
                >
                  {onOpenAnchor && anchor && task.status !== "pending"
                    ? <ProgressRowLink anchor={anchor} onOpenAnchor={onOpenAnchor}>{content}</ProgressRowLink>
                    : content}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function ProgressRing({
  completedShare,
  activeShare,
  complete,
}: {
  completedShare: number;
  activeShare: number;
  complete: boolean;
}) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const active = activeShare > 0 && !complete;
  const activeSlice = activeShare >= PROGRESS_RING_MIN_ACTIVE_SHARE;
  const ringClass = [
    "progress-panel-ring",
    complete ? "is-complete" : "",
    active ? "is-active" : "",
    active ? (activeSlice ? "is-active-slice" : "is-active-ring") : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={ringClass} aria-hidden="true">
      <svg width="21" height="21" viewBox="0 0 24 24">
        <circle className="progress-panel-ring-track" cx="12" cy="12" r={radius} />
        {complete ? (
          <path className="progress-panel-ring-check" d="M7.6 12.3l3 3 5.8-6" />
        ) : (
          <>
            {completedShare > 0 && (
              <circle
                className="progress-panel-ring-fill"
                cx="12"
                cy="12"
                r={radius}
                strokeDasharray={`${completedShare * circumference} ${circumference}`}
              />
            )}
            {active && (
              <circle
                className="progress-panel-ring-active"
                cx="12"
                cy="12"
                r={radius}
                strokeDasharray={`${activeShare * circumference} ${circumference}`}
                strokeDashoffset={-completedShare * circumference}
              />
            )}
          </>
        )}
      </svg>
    </span>
  );
}

export interface ProgressPanelViewProps {
  progress: ProgressState;
  mode: ProgressPanelMode;
  onToggle: () => void;
  onMinimize: () => void;
  onRestore: () => void;
  className?: string;
  onOpenAnchor?: (entryId: string) => void;
}

/** The presentational panel: tests render it in any of the three states without storage or timers. */
export function ProgressPanelView({ progress, mode, onToggle, onMinimize, onRestore, className, onOpenAnchor }: ProgressPanelViewProps) {
  const copy = useProgressCopy();
  const bodyId = useId();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const scrollKey = progress?.mainTask
    ? [
        progressMainTaskStatus(progress),
        progress.mainTask.title,
        ...progress.tasks.map((task) => `${task.status}:${task.title}`),
        ...(progress.history ?? []).map((item) => `${item.title}:${item.completed}/${item.total}`),
      ].join("\u0000")
    : "";
  // On every task-state change (and when reopening), keep the newest part of
  // the plan (the current main task and its latest subtasks) in view.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    body.scrollTop = body.scrollHeight;
  }, [scrollKey, mode]);
  if (!progress?.mainTask) return null;
  const counts = progressCounts(progress);
  const complete = progressIsComplete(progress);
  const completedShare = counts.total === 0 ? (complete ? 1 : 0) : counts.completed / counts.total;
  const activeShare = counts.total === 0 ? 0 : counts.inProgress / counts.total;
  const active = activeShare > 0 && !complete;
  if (mode === "minimized") {
    const countLabel = complete ? copy.allDone : copy.text("count", { done: counts.completed, total: counts.total });
    return (
      <button
        type="button"
        className={`progress-panel is-minimized${complete ? " is-complete" : ""}${className ? ` ${className}` : ""}`}
        aria-label={`${copy.title} ${countLabel} · ${copy.expand}`}
        title={`${copy.title} ${countLabel} · ${copy.expand}`}
        data-progress-panel
        data-progress-mode="minimized"
        data-progress-minimized="true"
        data-progress-complete={complete ? "true" : undefined}
        onClick={onRestore}
      >
        <ProgressRing completedShare={completedShare} activeShare={activeShare} complete={complete} />
      </button>
    );
  }
  const collapsed = mode === "collapsed";
  // The header always names the current main task; the subtasks carry the detail.
  const heading = progress.mainTask.title;
  const countLabel = complete ? copy.allDone : copy.text("count", { done: counts.completed, total: counts.total });
  const toggleLabel = collapsed ? copy.expand : copy.collapse;
  return (
    <aside
      className={`progress-panel${collapsed ? " is-collapsed" : ""}${complete ? " is-complete" : ""}${className ? ` ${className}` : ""}`}
      aria-label={copy.title}
      data-progress-panel
      data-progress-mode={mode}
      data-progress-collapsed={collapsed ? "true" : undefined}
      data-progress-complete={complete ? "true" : undefined}
    >
      <div className="progress-panel-header">
        <button
          type="button"
          className="progress-panel-toggle"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          title={`${copy.title} · ${toggleLabel}`}
          onClick={onToggle}
        >
          <span className="progress-panel-heading">
            {heading !== "" && <span className="progress-panel-title">{heading}</span>}
          </span>
          <span className="progress-panel-count">{countLabel}</span>
        </button>
        <button
          type="button"
          className="progress-panel-minimize"
          title={copy.minimize}
          aria-label={copy.minimize}
          onClick={onMinimize}
        >
          <ProgressRing completedShare={completedShare} activeShare={activeShare} complete={complete} />
        </button>
      </div>
      <div className={`progress-panel-meter${active ? " is-active" : ""}`} aria-hidden="true">
        <div className="progress-panel-meter-fill" style={{ width: `${completedShare * 100}%` }} />
        {active && (
          <div
            className="progress-panel-meter-active"
            style={{ left: `${completedShare * 100}%`, width: `${activeShare * 100}%` }}
          />
        )}
      </div>
      {!collapsed && (
        <div id={bodyId} ref={bodyRef} className="progress-panel-body">
          <ProgressTaskList progress={progress} onOpenAnchor={onOpenAnchor} />
        </div>
      )}
    </aside>
  );
}

/**
 * The progress panel. Starts expanded when a session has a plan; header clicks
 * toggle expanded <-> title bar, the header's rightmost progress ring minimizes
 * to the circle, and the circle returns to the mode it came from. The mode and
 * the restore target are remembered per browser. The panel unmounts once the
 * tool clears the plan, and a new plan adopts the remembered mode.
 */
export function ProgressPanel({ progress, className, onOpenAnchor }: {
  progress: ProgressState;
  className?: string;
  onOpenAnchor?: (entryId: string) => void;
}) {
  // Start expanded so the server-rendered markup matches the first client render,
  // then adopt the browser's remembered mode after mount.
  const [state, setState] = useState<ProgressPanelModeState>({ mode: "expanded", restore: "expanded" });
  useEffect(() => {
    const stored = readModePreference();
    setState((current) => current.mode === stored.mode && current.restore === stored.restore ? current : stored);
  }, []);
  const dispatch = useCallback((action: ProgressPanelModeAction) => {
    setState((current) => {
      const next = nextProgressPanelModeState(current, action);
      if (next === current) return current;
      writeModePreference(next);
      return next;
    });
  }, []);
  const toggle = useCallback(() => dispatch("toggle"), [dispatch]);
  const minimize = useCallback(() => dispatch("minimize"), [dispatch]);
  const restore = useCallback(() => dispatch("restore"), [dispatch]);
  if (!progress?.mainTask) return null;
  return (
    <ProgressPanelView
      progress={progress}
      mode={state.mode}
      onToggle={toggle}
      onMinimize={minimize}
      onRestore={restore}
      className={className}
      onOpenAnchor={onOpenAnchor}
    />
  );
}
