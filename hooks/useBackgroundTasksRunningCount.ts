"use client";

import { useCallback, useEffect, useState } from "react";
import { usePageHidden } from "@/hooks/usePageHidden";

/** Same cadence as the open panel, so the badge and its counts agree. */
export const BACKGROUND_TASKS_RUNNING_POLL_MS = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function backgroundTasksRunningCountUrl(sessionId: string): string {
  const search = new URLSearchParams({ view: "list", limit: "1" });
  return `/api/sessions/${encodeURIComponent(sessionId)}/background-tasks?${search.toString()}`;
}

interface RunningSnapshot {
  sessionId: string | null;
  running: number;
}

/**
 * The selected session's running background-task count for the top-bar badge.
 * Polls only while the panel is closed; when the panel is open it reports its own
 * count through `reportRunning`, so a session never runs two list pollers.
 */
export function useBackgroundTasksRunningCount(
  sessionId: string | null,
  poll: boolean,
): { running: number; reportRunning: (count: number) => void } {
  const pageHidden = usePageHidden();
  const [snapshot, setSnapshot] = useState<RunningSnapshot>({ sessionId: null, running: 0 });

  const reportRunning = useCallback((count: number) => {
    if (!sessionId) return;
    const running = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
    setSnapshot((previous) => (
      previous.sessionId === sessionId && previous.running === running
        ? previous
        : { sessionId, running }
    ));
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId || !poll || pageHidden) return;
    const controller = new AbortController();
    let disposed = false;
    let inFlight = false;
    let unavailable = false;
    const pollOnce = async () => {
      if (disposed || unavailable || inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(backgroundTasksRunningCountUrl(sessionId), {
          signal: controller.signal,
          cache: "no-store",
        });
        let body: unknown = null;
        try {
          body = await response.json();
        } catch {
          // A non-JSON error body still carries its HTTP status.
        }
        if (disposed) return;
        if (!response.ok) {
          if (isRecord(body) && body.code === "UNAVAILABLE") {
            unavailable = true;
            reportRunning(0);
          }
          return;
        }
        if (!isRecord(body) || body.available === false) {
          unavailable = true;
          reportRunning(0);
          return;
        }
        if (isRecord(body.counts) && typeof body.counts.running === "number") {
          reportRunning(body.counts.running);
        }
      } catch {
        // Keep the last count on a network error and try again on the next tick.
      } finally {
        inFlight = false;
      }
    };
    void pollOnce();
    const timer = setInterval(() => { void pollOnce(); }, BACKGROUND_TASKS_RUNNING_POLL_MS);
    return () => {
      disposed = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [pageHidden, poll, reportRunning, sessionId]);

  return {
    running: sessionId !== null && snapshot.sessionId === sessionId ? snapshot.running : 0,
    reportRunning,
  };
}
