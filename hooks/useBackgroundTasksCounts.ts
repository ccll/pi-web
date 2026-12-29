"use client";

import { useCallback, useEffect, useState } from "react";
import { usePageHidden } from "@/hooks/usePageHidden";

/** Same cadence as the open panel, so the badge and its counts agree. */
export const BACKGROUND_TASKS_COUNTS_POLL_MS = 1000;

export interface BackgroundTasksBadgeCounts {
  running: number;
  total: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizedCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

export function backgroundTasksCountsUrl(sessionId: string): string {
  const search = new URLSearchParams({ view: "list", limit: "1" });
  return `/api/sessions/${encodeURIComponent(sessionId)}/background-tasks?${search.toString()}`;
}

interface CountsSnapshot extends BackgroundTasksBadgeCounts {
  sessionId: string | null;
}

/**
 * The selected session's background-task counts for the top-bar badge (running
 * and total). Polls only while the panel is closed; when the panel is open it
 * reports its own counts through `reportCounts`, so a session never runs two
 * list pollers.
 */
export function useBackgroundTasksCounts(
  sessionId: string | null,
  poll: boolean,
): BackgroundTasksBadgeCounts & { reportCounts: (counts: BackgroundTasksBadgeCounts | null) => void } {
  const pageHidden = usePageHidden();
  const [snapshot, setSnapshot] = useState<CountsSnapshot>({ sessionId: null, running: 0, total: 0 });

  const reportCounts = useCallback((counts: BackgroundTasksBadgeCounts | null) => {
    if (!sessionId) return;
    const running = counts ? normalizedCount(counts.running) ?? 0 : 0;
    const total = counts ? normalizedCount(counts.total) ?? 0 : 0;
    setSnapshot((previous) => (
      previous.sessionId === sessionId && previous.running === running && previous.total === total
        ? previous
        : { sessionId, running, total }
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
        const response = await fetch(backgroundTasksCountsUrl(sessionId), {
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
            reportCounts(null);
          }
          return;
        }
        if (!isRecord(body) || body.available === false) {
          unavailable = true;
          reportCounts(null);
          return;
        }
        if (isRecord(body.counts)) {
          const running = normalizedCount(body.counts.running);
          const total = normalizedCount(body.counts.total);
          if (running !== null && total !== null) reportCounts({ running, total });
        }
      } catch {
        // Keep the last counts on a network error and try again on the next tick.
      } finally {
        inFlight = false;
      }
    };
    void pollOnce();
    const timer = setInterval(() => { void pollOnce(); }, BACKGROUND_TASKS_COUNTS_POLL_MS);
    return () => {
      disposed = true;
      controller.abort();
      clearInterval(timer);
    };
  }, [pageHidden, poll, reportCounts, sessionId]);

  const current = sessionId !== null && snapshot.sessionId === sessionId ? snapshot : null;
  return {
    running: current?.running ?? 0,
    total: current?.total ?? 0,
    reportCounts,
  };
}
