import { useState } from "react";
import type { EventKind, PanelEvent, PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy, type ContextText } from "@/lib/context-panel/copy";
import { clock, compact, signed } from "@/lib/context-panel/format";
import { FLAG_ICON, CardHead } from "./shared";

function eventKindLabel(kind: EventKind, text: ContextText): string {
  return kind === "compaction"
    ? text("compaction")
    : kind === "model"
      ? text("model")
      : kind === "thinking"
        ? text("thinkingKind")
        : text("edit");
}

export function eventLabel(event: PanelEvent, text: ContextText): string {
  const kind = eventKindLabel(event.kind, text);
  const parts = [kind];
  if (event.value !== null) parts.push(event.value);
  if (event.tokensBefore !== null) parts.push(`${text("before")} ≈${compact(event.tokensBefore)}`);
  if (event.delta !== null) parts.push(signed(event.delta));
  return parts.join(" · ");
}

export function EventsCard({ props, onSelectStep }: { props: PanelProps; onSelectStep: (step: number | null) => void }) {
  const { text } = useContextPanelCopy();
  const [eventKind, setEventKind] = useState<"all" | EventKind>("all");
  const counts: Record<"all" | EventKind, number> = { all: props.events.length, compaction: 0, model: 0, thinking: 0, edit: 0, usage: 0 };
  for (const event of props.events) counts[event.kind] += 1;
  const kinds: ("all" | EventKind)[] = ["all", "compaction", "model", "thinking", "edit"];
  const shown = props.events.filter((event) => eventKind === "all" || event.kind === eventKind);

  return (
    <section className="ci-card" data-ci="events">
      <CardHead icon="events" title={text("events")}>
        <div className="ci-tabs">
          {kinds.map((kind) => {
            const label = kind === "all" ? text("all") : eventKindLabel(kind, text);
            return (
              <button
                key={kind}
                type="button"
                className={`ci-chip-toggle ci-kind-${kind}`}
                data-ci="event-chip"
                data-kind={kind}
                aria-pressed={eventKind === kind ? "true" : "false"}
                onClick={() => setEventKind(kind)}
              >
                {`${label} ${counts[kind]}`}
              </button>
            );
          })}
        </div>
      </CardHead>
      <div className="ci-events">
        {shown.length === 0 ? <p className="ci-empty">{text("noEvents")}</p> : null}
        {shown.map((event, index) => {
          const step = event.step >= 0
            ? props.steps.find((entry) => entry.i === event.step) ?? props.steps[event.step]
            : undefined;
          const message = [
            event.value,
            event.tokensBefore !== null ? `${text("before")} ≈${compact(event.tokensBefore)}` : null,
          ].filter(Boolean).join(" · ");
          return (
            <button
              key={`${event.kind}-${event.step}-${event.ts}-${index}`}
              type="button"
              className="ci-event"
              data-ci="event"
              data-kind={event.kind}
              data-step={String(event.step)}
              onClick={() => {
                if (event.step >= 0) onSelectStep(event.step);
              }}
            >
              <span className={`ci-event-icon ci-kind-${event.kind}`} aria-hidden="true">
                {FLAG_ICON[event.kind] ?? "•"}
              </span>
              <span className={`ci-kind-pill ci-kind-${event.kind}`}>{eventKindLabel(event.kind, text)}</span>
              <span className="ci-event-label">{message || "—"}</span>
              <span className="ci-event-right">
                {step !== undefined ? (
                  <span className="ci-event-step">{`T${step.turn + 1} S${step.i + 1}`}</span>
                ) : event.step >= 0 ? (
                  <span className="ci-event-step">{`#${event.step + 1}`}</span>
                ) : null}
                {event.delta !== null ? (
                  <span className={`ci-event-delta ${event.delta >= 0 ? "up" : "down"}`}>{signed(event.delta)}</span>
                ) : null}
                <span className="ci-event-time">{clock(event.ts)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
