import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Category, PanelEvent, PanelProps, Step } from "@/lib/context-panel/analysis";
import { useContextPanelCopy, type ContextText } from "@/lib/context-panel/copy";
import { clock, compact, duration, money, percent, signed } from "@/lib/context-panel/format";
import { CATS, CAT_COLOR, CAT_KEYS, FLAG_ICON, CardHead } from "./shared";

export type Grain = "step" | "turn";
export type Mode = "total" | "delta";

export interface TimelineColumn {
  key: number;
  label: number;
  cats: number[];
  /** Per-category change against the previous column, in tokens. */
  change: number[];
  prompt: number;
  /** Bar height basis: the measured prompt, or the estimated window when usage was missing. */
  value: number;
  deltaPrompt: number | null;
  up: number;
  down: number;
  flags: string[];
  step: Step | null;
}

/** Fold one request per column (step grain) or one turn per column (turn grain). */
export function timelineColumns(steps: readonly Step[], grain: Grain): TimelineColumn[] {
  let bases: { key: number; label: number; cats: number[]; prompt: number; flags: string[]; step: Step }[];
  if (grain === "step") {
    bases = steps.map((step) => ({ key: step.i, label: step.i + 1, cats: step.cats, prompt: step.prompt, flags: step.flags, step }));
  } else {
    const turns = new Map<number, Step>();
    for (const step of steps) turns.set(step.turn, step);
    bases = [...turns.values()].map((step) => ({ key: step.turn, label: step.turn + 1, cats: step.cats, prompt: step.prompt, flags: step.flags, step }));
  }
  return bases.map((base, index) => {
    const previous = index > 0 ? bases[index - 1] : null;
    const change = CATS.map((_, at) => (base.cats[at] ?? 0) - (previous === null ? 0 : previous.cats[at] ?? 0));
    const value = base.prompt > 0 ? base.prompt : base.cats.reduce((sum, tokens) => sum + tokens, 0);
    return {
      ...base,
      value,
      change,
      deltaPrompt: previous === null || base.prompt === 0 || previous.prompt === 0 ? null : base.prompt - previous.prompt,
      up: change.reduce((sum, value) => sum + Math.max(0, value), 0),
      down: change.reduce((sum, value) => sum + Math.max(0, -value), 0),
    };
  });
}

/** Short label for a compaction marker above its timeline column: Compact + the prompt drop. */
export function compactionTag(event: PanelEvent, text: ContextText): string {
  return `${text("compaction")}${event.delta !== null ? ` ${signed(event.delta)}` : ""}`;
}

/** Full compaction line for tooltips and the selected-step chip. */
export function compactionTooltip(event: PanelEvent, text: ContextText): string {
  const parts = [text("compaction")];
  if (event.tokensBefore !== null) parts.push(`${text("before")} ≈${compact(event.tokensBefore)}`);
  if (event.delta !== null) parts.push(signed(event.delta));
  return parts.join(" · ");
}

export interface FitArea {
  cat: Category;
  /** SVG polygon points in the fit chart's viewBox (width x height). */
  points: string;
  /** Which side of the midline a delta band sits on; null in total mode. */
  half: "up" | "down" | null;
}

/**
 * The whole timeline as stacked area polygons for Overview mode (dsh-context's fit chart):
 * every column is one band position across the viewBox so the whole range fits the card.
 */
export function fitAreas(columns: readonly TimelineColumn[], mode: Mode, width = 1000, height = 112): FitArea[] {
  const count = columns.length;
  if (count === 0) return [];
  const x = (index: number) => ((index + 0.5) / count) * width;
  const areas: FitArea[] = [];
  if (mode === "total") {
    const values = columns.map((column) => {
      const sum = column.cats.reduce((total, tokens) => total + tokens, 0);
      return CATS.map((_, at) => {
        const tokens = column.cats[at] ?? 0;
        return sum > 0 ? (tokens / sum) * column.value : 0;
      });
    });
    const max = Math.max(1, ...values.map((bands) => bands.reduce((total, value) => total + value, 0)));
    const below = new Array<number>(count).fill(0);
    for (let at = 0; at < CATS.length; at += 1) {
      let has = false;
      const top: string[] = [];
      const bottom: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const seg = values[index][at] ?? 0;
        if (seg > 0) has = true;
        const low = height - (below[index] / max) * height;
        below[index] += seg;
        const high = height - (Math.min(max, below[index]) / max) * height;
        top.push(`${x(index).toFixed(2)},${high.toFixed(2)}`);
        bottom.push(`${x(index).toFixed(2)},${low.toFixed(2)}`);
      }
      if (has) areas.push({ cat: CATS[at], points: [...top, ...bottom.reverse()].join(" "), half: null });
    }
    return areas;
  }
  const max = Math.max(1, ...columns.map((column) => Math.max(column.up, column.down)));
  const mid = height / 2;
  const draw = (at: number, sign: 1 | -1): FitArea | null => {
    let has = false;
    const edge: string[] = [];
    const base: string[] = [];
    const cum = new Array<number>(count).fill(0);
    for (let index = 0; index < count; index += 1) {
      const raw = columns[index].change[at] ?? 0;
      const seg = sign > 0 ? Math.max(0, raw) : Math.max(0, -raw);
      if (seg > 0) has = true;
      const from = mid - sign * (cum[index] / max) * mid;
      cum[index] += seg;
      const to = mid - sign * (Math.min(max, cum[index]) / max) * mid;
      edge.push(`${x(index).toFixed(2)},${to.toFixed(2)}`);
      base.push(`${x(index).toFixed(2)},${from.toFixed(2)}`);
    }
    if (!has) return null;
    return { cat: CATS[at], points: [...edge, ...base.reverse()].join(" "), half: sign > 0 ? "up" : "down" };
  };
  for (let at = 0; at < CATS.length; at += 1) {
    const up = draw(at, 1);
    if (up !== null) areas.push(up);
    const down = draw(at, -1);
    if (down !== null) areas.push(down);
  }
  return areas;
}

export function columnTooltip(column: TimelineColumn, text: ContextText): string {
  const promptLine = column.prompt > 0
    ? `${text("prompt")} ${compact(column.prompt)} (${text("fresh")} ${compact(column.step?.fresh ?? 0)} · ${text("cache")} ${compact(column.step?.cache ?? 0)})`
    : `${text("prompt")} ≈${compact(column.value)} (${text("estimates")})`;
  const parts = [
    `${text("step")} ${column.label}${column.step === null ? "" : ` · ${clock(column.step.ts)}`}`,
    promptLine,
  ];
  if (column.deltaPrompt !== null) parts.push(`${text("jump")} ${signed(column.deltaPrompt)}`);
  if (column.step !== null && column.step.tools.length > 0) parts.push(`${text("toolCalls")}: ${column.step.tools.join(", ")}`);
  if (column.flags.length > 0) parts.push(column.flags.join(", "));
  return parts.join("\n");
}

interface Props {
  props: PanelProps;
  selected: number | null;
  onSelectStep: (step: number | null) => void;
  onJump: (cat: Category) => void;
}

export function TimelineCard({ props, selected, onSelectStep, onJump }: Props) {
  const { text } = useContextPanelCopy();
  const [mode, setMode] = useState<Mode>("total");
  const [grain, setGrain] = useState<Grain>("step");
  const [overview, setOverview] = useState(true);
  const [fitHover, setFitHover] = useState<number | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const fitRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef(0);
  const rows = useMemo(() => timelineColumns(props.steps, grain), [props.steps, grain]);
  // Compaction events keyed by the step that follows them (the same step whose column carries
  // the "compaction" flag); they feed the labelled marker and the drop line on the chart.
  const compactions = useMemo(() => {
    const map = new Map<number, PanelEvent>();
    for (const event of props.events) {
      if (event.kind === "compaction") map.set(event.step, event);
    }
    return map;
  }, [props.events]);

  // Keep the newest columns in view without yanking a reader who scrolled back.
  useEffect(() => {
    const chart = chartRef.current;
    if (chart === null) return;
    if (scrollRef.current > 0) chart.scrollLeft = scrollRef.current;
    else chart.scrollLeft = chart.scrollWidth;
  }, [props, grain, mode, overview]);

  const toggle = (nextGrain: Grain) => setGrain(nextGrain);
  const toggleMode = (nextMode: Mode) => setMode(nextMode);

  const brief = (step: Step | null | undefined, pinned: boolean) => {
    if (step === undefined || step === null) {
      return <div className="ci-brief" data-ci="brief" />;
    }
    const row = (kind: string, label: string, value: string, cat: Category) => (
      <button
        type="button"
        className="ci-brief-row"
        data-ci="brief-row"
        data-kind={kind}
        onClick={() => {
          onJump(cat);
          if (!pinned) onSelectStep(step.i);
        }}
      >
        <span className="ci-brief-key">{label}</span>
        <span className="ci-brief-text">{value || "—"}</span>
        <span className="ci-brief-step">{`#${step.i + 1}`}</span>
      </button>
    );
    const response = [step.reply ?? "", step.tools.length > 0 ? `→ ${step.tools.join(", ")}` : ""].filter(Boolean).join(" ");
    const estimate = step.cats.reduce((sum, value) => sum + value, 0);
    const totalSteps = props.steps.length + props.droppedSteps;
    const cachePct = step.prompt > 0 ? (step.cache / step.prompt) * 100 : null;
    const throughput = step.spanMs !== null && step.spanMs > 0 ? Math.round(step.output / (step.spanMs / 1000)) : null;
    const catRows = CATS.map((cat, at) => ({ cat, tokens: step.cats[at] ?? 0 })).filter((entry) => entry.tokens > 0);
    const catTotal = Math.max(1, estimate);
    const stepCompaction = compactions.get(step.i);
    return (
      <div className="ci-brief" data-ci="brief" data-step={String(step.i)}>
        <div className="ci-brief-head">
          <b>{text("turnStep", { turn: step.turn + 1, step: step.i + 1, total: totalSteps })}</b>
          <span className="ci-brief-time">{clock(step.ts)}</span>
        </div>
        <div className="ci-brief-metrics">
          <span className="ci-metric">{`${text("actuals")} ${compact(step.prompt)}`}</span>
          <span className="ci-metric">{`${text("output")} ${compact(step.output)}`}</span>
          <span className="ci-metric">{`${text("cache")} ${percent(cachePct)}`}</span>
          <span className="ci-metric">{`${text("span")} ${duration(step.spanMs)}`}</span>
          <span className="ci-metric">{`${text("cost")} ${money(step.cost)}`}</span>
          {throughput !== null ? (
            <span className="ci-metric">{`${text("throughput")} ${throughput} tok/s`}</span>
          ) : null}
          {stepCompaction !== undefined ? (
            <span
              className="ci-metric ci-metric-compaction"
              data-ci="compaction-detail"
              title={compactionTooltip(stepCompaction, text)}
            >
              {`⤓ ${compactionTooltip(stepCompaction, text)}`}
            </span>
          ) : null}
        </div>
        {row("user", text("briefUser"), step.user ?? "", "user")}
        {row("in", text("briefIn"), step.entered ?? "", "toolResults")}
        {row("out", text("briefOut"), response, "assistant")}
        {pinned ? (
          <div className="ci-detail" data-ci="detail" data-step={String(step.i)}>
            <div className="ci-detail-title" data-ci="detail-step">
              {`${text("openStep", { n: step.i + 1 })} · ${clock(step.ts)}`}
            </div>
            <div><span>{text("prompt")}</span><b>{`${compact(step.prompt)} ${text("actuals")}`}</b></div>
            <div><span>{text("estimates")}</span><b>{`≈${compact(estimate)}`}</b></div>
            <div><span>{text("fresh")}</span><b>{compact(step.fresh)}</b></div>
            <div><span>{text("cache")}</span><b>{compact(step.cache)}</b></div>
            <div><span>{text("output")}</span><b>{compact(step.output)}</b></div>
            <div><span>{text("reasoning")}</span><b>{step.reasoning === null ? "—" : compact(step.reasoning)}</b></div>
            <div><span>{text("cost")}</span><b>{money(step.cost)}</b></div>
            <div><span>{text("span")}</span><b>{duration(step.spanMs)}</b></div>
            <div><span>{text("jump")}</span><b>{signed(step.jump)}</b></div>
          </div>
        ) : null}
        {estimate > 0 ? (
          <>
            <div className="ci-bar ci-brief-bar">
              {catRows.map((entry) => (
                <i
                  key={entry.cat}
                  data-ci="brief-seg"
                  data-cat={entry.cat}
                  style={{ width: `${(entry.tokens / catTotal) * 100}%`, background: CAT_COLOR[entry.cat] }}
                />
              ))}
            </div>
            <div className="ci-legend ci-legend-brief">
              {catRows.map((entry) => (
                <div key={entry.cat} className="ci-legend-row" data-ci="brief-legend" data-cat={entry.cat}>
                  <i className="ci-chip" style={{ background: CAT_COLOR[entry.cat] }} />
                  <span className="ci-legend-name">{text(CAT_KEYS[entry.cat])}</span>
                  <span className="ci-legend-val">{`≈${compact(entry.tokens)}`}</span>
                  <span className="ci-legend-share">{percent((entry.tokens / catTotal) * 100, 0)}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
      </div>
    );
  };

  const selectedColumn = rows.find((column) => column.key === selected) ?? null;
  const newest = rows[rows.length - 1];
  const magnitude = mode === "total"
    ? Math.max(1, ...rows.map((row) => row.value))
    : Math.max(1, ...rows.map((row) => Math.max(row.up, row.down)));

  return (
    <section className="ci-card" data-ci="timeline">
      <CardHead icon="timeline" title={text("timeline")}>
        <div className="ci-timeline-ctl">
          <div className="ci-seg">
            {(["step", "turn"] as Grain[]).map((option) => (
              <button
                key={option}
                type="button"
                className="ci-seg-btn"
                data-ci="grain"
                data-grain={option}
                aria-pressed={grain === option ? "true" : "false"}
                onClick={() => toggle(option)}
              >
                {text(option)}
              </button>
            ))}
          </div>
          <div className="ci-seg">
            {(["total", "delta"] as Mode[]).map((option) => (
              <button
                key={option}
                type="button"
                className="ci-seg-btn"
                data-ci="mode"
                data-mode={option}
                aria-pressed={mode === option ? "true" : "false"}
                onClick={() => toggleMode(option)}
              >
                {text(option)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ci-seg-btn ci-seg-solo"
            data-ci="overview"
            aria-pressed={overview ? "true" : "false"}
            onClick={() => setOverview((value) => !value)}
          >
            {text("overview")}
          </button>
        </div>
      </CardHead>

      {rows.length === 0 ? (
        <p className="ci-empty" data-ci="emptyChart">{text("emptyChart")}</p>
      ) : (
        <>
          {overview ? (
            <div className="ci-chart-wrap">
              <div className="ci-axis">
                {mode === "total" ? (
                  <>
                    <span>{compact(magnitude)}</span>
                    <span>0</span>
                  </>
                ) : (
                  <>
                    <span>{`+${compact(magnitude)}`}</span>
                    <span>{`−${compact(magnitude)}`}</span>
                  </>
                )}
              </div>
              <div
                className="ci-chart-fit"
                data-ci="chart"
                data-overview="true"
                ref={fitRef}
                role="button"
                tabIndex={0}
                aria-label={text("timeline")}
                onMouseMove={(event) => {
                  const box = event.currentTarget.getBoundingClientRect();
                  if (box.width <= 0) return;
                  const ratio = Math.min(0.9999, Math.max(0, (event.clientX - box.left) / box.width));
                  setFitHover(Math.floor(ratio * rows.length));
                }}
                onMouseLeave={() => setFitHover(null)}
                onClick={(event) => {
                  // Read the click position directly: the hover state can lag a move by one frame
                  // and would select the previously hovered column.
                  const box = event.currentTarget.getBoundingClientRect();
                  if (box.width <= 0) return;
                  const ratio = Math.min(0.9999, Math.max(0, (event.clientX - box.left) / box.width));
                  const column = rows[Math.floor(ratio * rows.length)];
                  if (column !== undefined) onSelectStep(column.key);
                }}
                onKeyDown={(event) => {
                  const current = fitHover ?? (selected === null ? rows.length - 1 : rows.findIndex((column) => column.key === selected));
                  const at = current < 0 ? rows.length - 1 : current;
                  let next: number | null = null;
                  if (event.key === "ArrowLeft") next = Math.max(0, at - 1);
                  else if (event.key === "ArrowRight") next = Math.min(rows.length - 1, at + 1);
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = rows.length - 1;
                  if (next !== null) {
                    event.preventDefault();
                    setFitHover(next);
                    const column = rows[next];
                    if (column !== undefined) onSelectStep(column.key);
                    return;
                  }
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    const column = rows[at];
                    if (column !== undefined) onSelectStep(column.key);
                  }
                }}
              >
                <svg className="ci-fit-svg" viewBox="0 0 1000 112" preserveAspectRatio="none" aria-hidden="true">
                  {fitAreas(rows, mode).map((area, index) => (
                    <polygon
                      key={`${area.cat}-${area.half ?? "total"}-${index}`}
                      data-cat={area.cat}
                      points={area.points}
                      fill={CAT_COLOR[area.cat]}
                      stroke={CAT_COLOR[area.cat]}
                    />
                  ))}
                </svg>
                {mode === "delta" ? <i className="ci-midline ci-fit-mid" /> : null}
                {rows.map((column, index) => {
                  const compaction = column.step === null ? undefined : compactions.get(column.step.i);
                  if (compaction === undefined && !column.flags.includes("compaction")) return null;
                  const left = `${((index + 0.5) / rows.length) * 100}%`;
                  return (
                    <span key={`compaction-${column.key}`} className="ci-fit-compaction" style={{ left }}>
                      <span
                        className="ci-compaction-line ci-fit-line"
                        data-ci="compaction-line"
                        data-step={String(column.key)}
                        aria-hidden="true"
                      />
                      <span
                        className="ci-compaction-chip ci-fit-chip"
                        data-ci="compaction-flag"
                        data-step={String(column.key)}
                        title={compaction === undefined ? text("compaction") : compactionTooltip(compaction, text)}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectStep(column.key);
                        }}
                      >
                        {`⤓ ${compaction === undefined ? text("compaction") : compactionTag(compaction, text)}`}
                      </span>
                    </span>
                  );
                })}
                {(() => {
                  const selectedIndex = selected === null ? -1 : rows.findIndex((column) => column.key === selected);
                  const activeIndex = fitHover ?? selectedIndex;
                  const activeColumn = activeIndex >= 0 ? rows[activeIndex] : undefined;
                  return (
                    <>
                      {selectedIndex >= 0 ? (
                        <span
                          className="ci-fit-pin"
                          data-ci="fit-pin"
                          style={{ left: `${((selectedIndex + 0.5) / rows.length) * 100}%` }}
                        />
                      ) : null}
                      {activeIndex >= 0 ? (
                        <span
                          className="ci-fit-cursor"
                          style={{ left: `${((activeIndex + 0.5) / rows.length) * 100}%` }}
                        />
                      ) : null}
                      {activeColumn !== undefined ? (
                        <span className="ci-fit-readout" data-ci="fit-readout">
                          {`${text("step")} ${activeColumn.label} · ${activeColumn.prompt > 0 ? compact(activeColumn.prompt) : `≈${compact(activeColumn.value)}`}`}
                        </span>
                      ) : null}
                    </>
                  );
                })()}
              </div>
            </div>
          ) : (
          <div className="ci-chart-wrap">
            <div className="ci-axis">
              {mode === "total" ? (
                <>
                  <span>{compact(magnitude)}</span>
                  <span>0</span>
                </>
              ) : (
                <>
                  <span>{`+${compact(magnitude)}`}</span>
                  <span>{`−${compact(magnitude)}`}</span>
                </>
              )}
            </div>
            <div
              className="ci-chart-scroll"
              data-ci="chart"
              ref={chartRef}
              onScroll={(event) => {
                scrollRef.current = event.currentTarget.scrollLeft;
              }}
            >
              <div className="ci-chart">
                {mode === "delta" ? <i className="ci-midline" /> : null}
                {rows.map((column) => {
                  const compaction = column.step === null ? undefined : compactions.get(column.step.i);
                  const hasCompaction = compaction !== undefined || column.flags.includes("compaction");
                  const ups: [Category, number][] = [];
                  const downs: [Category, number][] = [];
                  if (mode === "delta") {
                    for (let at = 0; at < CATS.length; at += 1) {
                      const value = column.change[at] ?? 0;
                      if (value > 0) ups.push([CATS[at], value]);
                      else if (value < 0) downs.push([CATS[at], -value]);
                    }
                  }
                  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onSelectStep(column.key);
                    }
                  };
                  return (
                    <div
                      key={column.key}
                      className="ci-tcol"
                      data-ci="bar"
                      data-step={String(column.key)}
                      data-prompt={String(column.prompt)}
                      data-choice="bar"
                      data-up={String(column.up)}
                      data-down={String(column.down)}
                      tabIndex={0}
                      role="button"
                      aria-pressed={selected === column.key ? "true" : "false"}
                      title={columnTooltip(column, text)}
                      onClick={() => onSelectStep(column.key)}
                      onKeyDown={onKeyDown}
                    >
                      <span
                        className="ci-flag"
                        data-ci="flag"
                        data-step={String(column.key)}
                        title={column.flags.length > 0 ? column.flags.join(", ") : undefined}
                      >
                        {column.flags.filter((flag) => flag !== "compaction").map((flag) => FLAG_ICON[flag] ?? "•").join("") || null}
                      </span>
                      {hasCompaction ? (
                        <>
                          <span
                            className="ci-compaction-line"
                            data-ci="compaction-line"
                            data-step={String(column.key)}
                            aria-hidden="true"
                          />
                          <span
                            className="ci-compaction-chip"
                            data-ci="compaction-flag"
                            data-step={String(column.key)}
                            title={compaction === undefined ? text("compaction") : compactionTooltip(compaction, text)}
                          >
                            {`⤓ ${compaction === undefined ? text("compaction") : compactionTag(compaction, text)}`}
                          </span>
                        </>
                      ) : null}
                      {mode === "total" ? (
                        <div className="ci-stack" style={{ height: `${Math.max(1, (column.value / magnitude) * 100)}%` }}>
                          {CATS.map((cat, at) => {
                            const tokens = column.cats[at] ?? 0;
                            if (tokens <= 0) return null;
                            return (
                              <i
                                key={cat}
                                data-ci="seg"
                                data-cat={cat}
                                style={{ flex: `${tokens} 0 0`, background: CAT_COLOR[cat] }}
                              />
                            );
                          })}
                        </div>
                      ) : (
                        <>
                          {ups.length > 0 ? (
                            <div className="ci-up" style={{ height: `${(column.up / magnitude) * 50}%` }}>
                              {ups.map(([cat, value]) => (
                                <i
                                  key={cat}
                                  data-ci="seg"
                                  data-cat={cat}
                                  style={{ flex: `${value} 0 0`, background: CAT_COLOR[cat] }}
                                />
                              ))}
                            </div>
                          ) : null}
                          {downs.length > 0 ? (
                            <div className="ci-down" style={{ height: `${(column.down / magnitude) * 50}%` }}>
                              {downs.map(([cat, value]) => (
                                <i
                                  key={cat}
                                  data-ci="seg"
                                  data-cat={cat}
                                  style={{ flex: `${value} 0 0`, background: CAT_COLOR[cat] }}
                                />
                              ))}
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          )}

          {!overview && rows.length <= 24 ? (
            <div className="ci-marks">
              {rows.map((column) => (
                <div key={column.key} className="ci-mark" data-ci="mark" data-step={String(column.key)}>
                  {String(column.label)}
                </div>
              ))}
            </div>
          ) : null}

          {props.droppedSteps > 0 ? (
            <p className="ci-note">{text("dropped", { n: props.droppedSteps })}</p>
          ) : null}

          {brief(selectedColumn === null ? newest.step : selectedColumn.step, selectedColumn !== null)}
        </>
      )}
    </section>
  );
}

