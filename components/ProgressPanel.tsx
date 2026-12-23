"use client";

import { useCallback, useEffect, useId, useState } from "react";
import {
  progressCounts,
  progressCurrentTask,
  progressSections,
  type ProgressState,
  type ProgressTaskStatus,
} from "@/lib/progress";
import { useProgressCopy, type ProgressCopy } from "@/lib/progress-copy";

export const PROGRESS_COLLAPSED_STORAGE_KEY = "pi-web:progress-panel-collapsed";

function readCollapsedPreference(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PROGRESS_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsedPreference(collapsed: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PROGRESS_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage being unavailable leaves the panel's current state in place.
  }
}

function sectionTitle(copy: ProgressCopy, status: ProgressTaskStatus): string {
  switch (status) {
    case "in_progress":
      return copy.inProgress;
    case "pending":
      return copy.pending;
    case "completed":
      return copy.completed;
  }
}

function ProgressStatusIcon({ status }: { status: ProgressTaskStatus }) {
  if (status === "completed") {
    return (
      <svg className="progress-task-icon is-completed" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" className="progress-task-icon-fill" />
        <path d="M4.8 8.2l2.1 2.1 4.3-4.6" className="progress-task-icon-check" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return <span className="progress-spinner" aria-hidden="true" />;
  }
  return <span className="progress-task-dot" aria-hidden="true" />;
}

/** The grouped task rows shared by the floating panel and an `update_progress` tool card. */
export function ProgressTaskList({
  progress,
  className,
}: {
  progress: Pick<ProgressState, "tasks" | "summary">;
  className?: string;
}) {
  const copy = useProgressCopy();
  const sections = progressSections(progress);
  if (sections.length === 0) return null;
  return (
    <div className={`progress-task-sections${className ? ` ${className}` : ""}`}>
      {progress.summary !== undefined && progress.summary !== "" && (
        <p className="progress-summary">{progress.summary}</p>
      )}
      {sections.map((section) => (
        <section
          key={section.status}
          className="progress-section"
          data-progress-group={section.status}
          aria-label={sectionTitle(copy, section.status)}
        >
          <h3 className="progress-section-title">{sectionTitle(copy, section.status)}</h3>
          <ul className="progress-task-list">
            {section.tasks.map((task, index) => (
              <li
                key={`${section.status}-${index}`}
                className="progress-task"
                data-progress-status={section.status}
              >
                <ProgressStatusIcon status={section.status} />
                <span className="progress-task-title">{task.title}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function ProgressRing({ percent, active, complete }: { percent: number; active: boolean; complete: boolean }) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  return (
    <span className={`progress-panel-ring${complete ? " is-complete" : ""}`} aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24">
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
      {active && !complete && <span className="progress-panel-ring-pulse" />}
    </span>
  );
}

export interface ProgressPanelViewProps {
  progress: ProgressState;
  collapsed: boolean;
  onToggle: () => void;
  className?: string;
}

/** The presentational panel: tests render it in either state without storage or timers. */
export function ProgressPanelView({ progress, collapsed, onToggle, className }: ProgressPanelViewProps) {
  const copy = useProgressCopy();
  const bodyId = useId();
  if (progress.tasks.length === 0) return null;
  const counts = progressCounts(progress);
  const complete = counts.total > 0 && counts.completed === counts.total;
  const current = progressCurrentTask(progress);
  const subtitle = complete
    ? copy.allDone
    : current?.title
      ?? progress.summary
      ?? progress.tasks.find((task) => task.status === "pending")?.title
      ?? "";
  const toggleLabel = collapsed ? copy.expand : copy.collapse;
  return (
    <aside
      className={`progress-panel${collapsed ? " is-collapsed" : ""}${complete ? " is-complete" : ""}${className ? ` ${className}` : ""}`}
      aria-label={copy.title}
      data-progress-panel
      data-progress-collapsed={collapsed ? "true" : undefined}
      data-progress-complete={complete ? "true" : undefined}
    >
      <button
        type="button"
        className="progress-panel-header"
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        title={`${copy.title} · ${toggleLabel}`}
        onClick={onToggle}
      >
        <ProgressRing percent={counts.percent} active={counts.inProgress > 0} complete={complete} />
        <span className="progress-panel-heading">
          <span className="progress-panel-title">{copy.title}</span>
          {subtitle !== "" && <span className="progress-panel-subtitle">{subtitle}</span>}
        </span>
        <span className="progress-panel-count">{copy.text("count", { done: counts.completed, total: counts.total })}</span>
        <svg
          className="progress-panel-chevron"
          width="12"
          height="12"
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
 * The floating top-right progress panel. Expands by default when a session has
 * a plan; a manual collapse is remembered per browser. The panel unmounts
 * (and returns expanded next time) once the tool clears the plan.
 */
export function ProgressPanel({ progress, className }: { progress: ProgressState; className?: string }) {
  // Start expanded so the server-rendered markup matches the first client render,
  // then adopt the browser's remembered preference after mount.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (readCollapsedPreference()) setCollapsed(true);
  }, []);
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      writeCollapsedPreference(next);
      return next;
    });
  }, []);
  if (progress.tasks.length === 0) return null;
  return <ProgressPanelView progress={progress} collapsed={collapsed} onToggle={toggle} className={className} />;
}
