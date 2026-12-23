"use client";

import { useCallback, useEffect, useId, useState } from "react";
import {
  progressCounts,
  progressInProgressTasks,
  type ProgressState,
  type ProgressTaskStatus,
} from "@/lib/progress";
import { useProgressCopy } from "@/lib/progress-copy";

export const PROGRESS_MODE_STORAGE_KEY = "pi-web:progress-panel-mode";
const LEGACY_COLLAPSED_STORAGE_KEY = "pi-web:progress-panel-collapsed";

export type ProgressPanelMode = "expanded" | "collapsed" | "minimized";

function isProgressPanelMode(value: string | null): value is ProgressPanelMode {
  return value === "expanded" || value === "collapsed" || value === "minimized";
}

function readModePreference(): ProgressPanelMode {
  if (typeof window === "undefined") return "expanded";
  try {
    const stored = window.localStorage.getItem(PROGRESS_MODE_STORAGE_KEY);
    if (isProgressPanelMode(stored)) return stored;
    return window.localStorage.getItem(LEGACY_COLLAPSED_STORAGE_KEY) === "1" ? "collapsed" : "expanded";
  } catch {
    return "expanded";
  }
}

function writeModePreference(mode: ProgressPanelMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROGRESS_MODE_STORAGE_KEY, mode);
  } catch {
    // Storage being unavailable leaves the panel's current state in place.
  }
}

/** One click walks expanded -> title bar -> circle -> expanded. */
export function nextProgressPanelMode(mode: ProgressPanelMode): ProgressPanelMode {
  switch (mode) {
    case "expanded":
      return "collapsed";
    case "collapsed":
      return "minimized";
    case "minimized":
      return "expanded";
  }
}

function ProgressStatusIcon({ status }: { status: ProgressTaskStatus }) {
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
      <svg className="progress-spinner" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
        {Array.from({ length: 8 }, (_, index) => {
          const angle = (index / 8) * Math.PI * 2;
          return (
            <circle
              key={index}
              cx={8 + Math.sin(angle) * 5.2}
              cy={8 - Math.cos(angle) * 5.2}
              r="1.5"
              fill="currentColor"
              opacity={0.22 + index * 0.11}
            />
          );
        })}
      </svg>
    );
  }
  return <span className="progress-task-dot" aria-hidden="true" />;
}

/** The plan-ordered task rows shared by the floating panel and an `update_progress` tool card. */
export function ProgressTaskList({
  progress,
  className,
}: {
  progress: Pick<ProgressState, "tasks" | "summary">;
  className?: string;
}) {
  if (progress.tasks.length === 0) return null;
  return (
    <div className={`progress-tasks${className ? ` ${className}` : ""}`}>
      {progress.summary !== undefined && progress.summary !== "" && (
        <p className="progress-summary">{progress.summary}</p>
      )}
      <ul className="progress-task-list">
        {progress.tasks.map((task, index) => (
          <li
            key={`${task.status}-${index}`}
            className="progress-task"
            data-progress-status={task.status}
          >
            <ProgressStatusIcon status={task.status} />
            <span className="progress-task-title">{task.title}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ProgressRing({ percent, active, complete }: { percent: number; active: boolean; complete: boolean }) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className={`progress-panel-ring${complete ? " is-complete" : ""}${active && !complete ? " is-active" : ""}`} aria-hidden="true">
      <svg width="14" height="14" viewBox="0 0 24 24">
        <circle className="progress-panel-ring-track" cx="12" cy="12" r={radius} />
        {complete ? (
          <path className="progress-panel-ring-check" d="M7.6 12.3l3 3 5.8-6" />
        ) : (
          <circle
            className="progress-panel-ring-fill"
            cx="12"
            cy="12"
            r={radius}
            strokeDasharray={`${(percent / 100) * circumference} ${circumference}`}
          />
        )}
      </svg>
    </span>
  );
}

export interface ProgressPanelViewProps {
  progress: ProgressState;
  mode: ProgressPanelMode;
  onCycle: () => void;
  className?: string;
}

/** The presentational panel: tests render it in any of the three states without storage or timers. */
export function ProgressPanelView({ progress, mode, onCycle, className }: ProgressPanelViewProps) {
  const copy = useProgressCopy();
  const bodyId = useId();
  if (progress.tasks.length === 0) return null;
  const counts = progressCounts(progress);
  const complete = counts.total > 0 && counts.completed === counts.total;
  if (mode === "minimized") {
    const countLabel = copy.text("count", { done: counts.completed, total: counts.total });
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
        onClick={onCycle}
      >
        <ProgressRing percent={counts.percent} active={counts.inProgress > 0} complete={complete} />
      </button>
    );
  }
  const collapsed = mode === "collapsed";
  const activeTitles = progressInProgressTasks(progress).map((task) => task.title).join(", ");
  const heading = complete
    ? copy.allDone
    : activeTitles
      || progress.summary
      || progress.tasks.find((task) => task.status === "pending")?.title
      || "";
  const nextLabel = collapsed ? copy.minimize : copy.collapse;
  return (
    <aside
      className={`progress-panel${collapsed ? " is-collapsed" : ""}${complete ? " is-complete" : ""}${className ? ` ${className}` : ""}`}
      aria-label={copy.title}
      data-progress-panel
      data-progress-mode={mode}
      data-progress-collapsed={collapsed ? "true" : undefined}
      data-progress-complete={complete ? "true" : undefined}
    >
      <button
        type="button"
        className="progress-panel-header"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        title={`${copy.title} · ${nextLabel}`}
        onClick={onCycle}
      >
        <ProgressRing percent={counts.percent} active={counts.inProgress > 0} complete={complete} />
        <span className="progress-panel-heading">
          {heading !== "" && <span className="progress-panel-title">{heading}</span>}
        </span>
        <span className="progress-panel-count">{copy.text("count", { done: counts.completed, total: counts.total })}</span>
        <svg
          className="progress-panel-chevron"
          width="9"
          height="9"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="2.5 4.5 6 8 9.5 4.5" />
        </svg>
      </button>
      <div className="progress-panel-meter" aria-hidden="true">
        <div className="progress-panel-meter-fill" style={{ width: `${counts.percent}%` }} />
      </div>
      {!collapsed && (
        <div id={bodyId} className="progress-panel-body">
          <ProgressTaskList progress={progress} />
        </div>
      )}
    </aside>
  );
}

/**
 * The progress panel. Starts expanded when a session has a plan; each click
 * cycles expanded -> title bar -> circle -> expanded, remembered per browser.
 * The panel unmounts once the tool clears the plan, and a new plan adopts the
 * remembered mode.
 */
export function ProgressPanel({ progress, className }: { progress: ProgressState; className?: string }) {
  // Start expanded so the server-rendered markup matches the first client render,
  // then adopt the browser's remembered mode after mount.
  const [mode, setMode] = useState<ProgressPanelMode>("expanded");
  useEffect(() => {
    const stored = readModePreference();
    if (stored !== "expanded") setMode(stored);
  }, []);
  const cycle = useCallback(() => {
    setMode((current) => {
      const next = nextProgressPanelMode(current);
      writeModePreference(next);
      return next;
    });
  }, []);
  if (progress.tasks.length === 0) return null;
  return <ProgressPanelView progress={progress} mode={mode} onCycle={cycle} className={className} />;
}
