"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { ContextPanelBody } from "./context-panel/ContextPanelBody";
import { PanelHead } from "./context-panel/PanelHead";

export interface ContextPanelProps {
  sessionId: string;
  refreshKey?: number;
  running?: boolean;
}

export interface ContextPanelViewProps {
  props: PanelProps | null;
  selected: number | null;
  error?: string | null;
  onSelectStep: (step: number | null) => void;
  onRefresh: () => void;
}

/** The panel's presentational shell: head, the nine cards, foot. Tests render it from a fixture. */
export function ContextPanelView({ props, selected, error = null, onSelectStep, onRefresh }: ContextPanelViewProps) {
  const { text } = useContextPanelCopy();
  return (
    <div className="ci">
      <PanelHead props={props} onRefresh={onRefresh} />
      {props === null ? (
        <p className="ci-empty">{error === null ? text("waiting") : `${text("error")}: ${error}`}</p>
      ) : (
        <>
          {error !== null ? <p className="ci-note warn">{`${text("error")}: ${error}`}</p> : null}
          <ContextPanelBody props={props} selected={selected} onSelectStep={onSelectStep} />
          <p className="ci-foot">{text("foot")}</p>
        </>
      )}
    </div>
  );
}

/** Remount per session so a new session starts unselected with empty filters. */
export function ContextPanel({ sessionId, refreshKey = 0, running = false }: ContextPanelProps) {
  return <ContextPanelSession key={sessionId} sessionId={sessionId} refreshKey={refreshKey} running={running} />;
}

function ContextPanelSession({ sessionId, refreshKey, running }: Required<ContextPanelProps>) {
  const [props, setProps] = useState<PanelProps | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    const query = selected === null ? "" : `?selected=${encodeURIComponent(String(selected))}`;
    const url = `/api/sessions/${encodeURIComponent(sessionId)}/context-panel${query}`;
    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          let detail = `HTTP ${response.status}`;
          try {
            const body: unknown = await response.json();
            if (typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string") {
              detail = (body as { error: string }).error;
            }
          } catch {
            // A non-JSON error body still has the status.
          }
          throw new Error(detail);
        }
        const data = (await response.json()) as PanelProps;
        if (seq !== requestSeq.current) return;
        setProps(data);
        setError(null);
      } catch (failure) {
        if (controller.signal.aborted || seq !== requestSeq.current) return;
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    })();
    return () => controller.abort();
  }, [sessionId, refreshKey, selected, nonce]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setNonce((value) => value + 1);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [running]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);
  const selectStep = useCallback((step: number | null) => setSelected(step), []);

  return (
    <ContextPanelView
      props={props}
      selected={selected}
      error={error}
      onSelectStep={selectStep}
      onRefresh={refresh}
    />
  );
}
