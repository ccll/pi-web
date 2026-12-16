import type { PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy, type ContextCopyKey } from "@/lib/context-panel/copy";
import { duration, percent } from "@/lib/context-panel/format";
import { CAT_COLOR, CardHead, Donut } from "./shared";

export type TimingKey = "model" | "tool" | "other";

export interface TimingPart {
  key: TimingKey;
  ms: number;
  count: number;
}

/** The three timing slices the ring and strip draw, in display order. */
export function timingParts(timing: PanelProps["timing"]): TimingPart[] {
  return [
    { key: "model", ms: timing.modelMs, count: timing.modelCalls },
    { key: "tool", ms: timing.toolMs, count: timing.toolRuns },
    { key: "other", ms: timing.otherMs, count: 0 },
  ];
}

const PART_LABEL: Record<TimingKey, ContextCopyKey> = {
  model: "modelMs",
  tool: "toolMs",
  other: "otherMs",
};

/** dsh-context's Timing Stats hues: the model side blue-500, tool runs teal-500, overhead slate-400. */
const PART_COLOR: Record<TimingKey, string> = {
  model: CAT_COLOR.assistant,
  tool: CAT_COLOR.toolResults,
  other: CAT_COLOR.images,
};

export function TimingCard({ props }: { props: PanelProps }) {
  const { text } = useContextPanelCopy();
  const parts = timingParts(props.timing);
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.ms), 0);
  const scale = Math.max(1, total);

  return (
    <section className="ci-card" data-ci="timing">
      <CardHead icon="timing" title={text("timing")}>
        <span className="ci-card-meta">{`${text("active")} ${duration(props.stats.activeMs)}`}</span>
      </CardHead>
      <div className="ci-donut-row">
        <Donut parts={parts.map((part) => ({ key: part.key, value: part.ms, color: PART_COLOR[part.key] }))}>
          <b>{duration(total)}</b>
          <span>{text("elapsed")}</span>
        </Donut>
        <div className="ci-legend ci-legend-donut">
          {parts.map((part) => (
            <div key={part.key} className="ci-legend-row ci-timing-row" data-ci="timing-row" data-key={part.key}>
              <i className="ci-chip" style={{ background: PART_COLOR[part.key] }} />
              <span className="ci-legend-name">{text(PART_LABEL[part.key])}</span>
              <span className="ci-legend-vals">
                <span className="ci-legend-val">{duration(part.ms)}</span>
                {part.count > 0 ? (
                  <span className="ci-legend-sub">
                    {`${part.count} ${text(part.key === "model" ? "calls" : "runs")}`}
                  </span>
                ) : null}
              </span>
              <span className="ci-legend-share">{percent((part.ms / scale) * 100)}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="ci-bar ci-timing-bar">
        {parts.map((part) => {
          if (part.ms <= 0) return null;
          return (
            <i
              key={part.key}
              data-ci="timing-seg"
              data-key={part.key}
              style={{ width: `${(part.ms / scale) * 100}%`, background: PART_COLOR[part.key] }}
            />
          );
        })}
      </div>
    </section>
  );
}
