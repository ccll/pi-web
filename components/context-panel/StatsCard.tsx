import type { CSSProperties } from "react";
import type { Category, PanelProps, Step } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { compact, duration, money } from "@/lib/context-panel/format";
import { topPrograms } from "./CommandsCard";
import { CAT_COLOR, CardHead } from "./shared";

interface Props {
  props: PanelProps;
  onJump: (cat: Category) => void;
}

/** Tool names by call count, largest first, from the per-step tool lists. */
export function topTools(steps: readonly Step[], limit = 4): [string, number][] {
  const counts = new Map<string, number>();
  for (const step of steps) {
    for (const tool of step.tools) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

const STAT_HUE: Record<string, string> = {
  turns: CAT_COLOR.toolResults,
  steps: CAT_COLOR.assistant,
  inputs: CAT_COLOR.user,
  toolCalls: CAT_COLOR.tools,
  toolErrors: "var(--danger)",
  cost: "var(--text)",
};

export function StatsCard({ props, onJump }: Props) {
  const { text } = useContextPanelCopy();
  const tile = (key: string, label: string, value: string) => (
    <div
      className="ci-tile"
      data-ci="stat"
      data-stat={key}
      style={{ "--ci-hue": STAT_HUE[key] } as CSSProperties}
    >
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );

  const tools = topTools(props.steps, 4);
  const toolCount = new Set(props.steps.flatMap((step) => step.tools)).size;
  const programs = topPrograms(props.commands, 4);
  const programCount = new Set(props.commands.map((run) => run.program)).size;

  return (
    <section className="ci-card" data-ci="stats">
      <CardHead icon="stats" title={text("stats")} />
      <div className="ci-grid">
        {tile("turns", text("turns"), String(props.stats.turns))}
        {tile("steps", text("requests"), String(props.stats.steps))}
        {tile("inputs", text("inputs"), String(props.stats.inputs))}
        {tile("toolCalls", text("toolCalls"), String(props.stats.toolCalls))}
        {tile("toolErrors", text("toolErrors"), String(props.stats.toolErrors))}
        {tile("cost", text("cost"), money(props.stats.cost))}
      </div>
      <div className="ci-ledger">
        <div className="ci-ledger-sec">
          <div className="ci-ledger-head">
            <button
              type="button"
              className="ci-ledger-label ci-ledger-btn"
              data-ci="jump"
              data-cat="user"
              onClick={() => onJump("user")}
            >
              {text("inputOutput")}
            </button>
            <b className="ci-ledger-total">{String(props.stats.inputs)}</b>
          </div>
          <div className="ci-ledger-chips">
            <span className="ci-ledger-chip">
              <i style={{ background: CAT_COLOR.system }} />
              <span className="ci-ledger-chip-label">{text("prompt")}</span>
              <b>{compact(props.tokens.prompt)}</b>
            </span>
            <span className="ci-ledger-chip">
              <i style={{ background: CAT_COLOR.assistant }} />
              <span className="ci-ledger-chip-label">{text("output")}</span>
              <b>{compact(props.tokens.output)}</b>
            </span>
            <span className="ci-ledger-chip">
              <i style={{ background: CAT_COLOR.injected }} />
              <span className="ci-ledger-chip-label">{text("fresh")}</span>
              <b>{compact(props.tokens.fresh)}</b>
            </span>
            <span className="ci-ledger-chip">
              <i style={{ background: CAT_COLOR.toolResults }} />
              <span className="ci-ledger-chip-label">{text("cache")}</span>
              <b>{compact(props.tokens.cacheRead)}</b>
            </span>
          </div>
        </div>

        <div className="ci-ledger-sec">
          <div className="ci-ledger-head">
            <button
              type="button"
              className="ci-ledger-label ci-ledger-btn"
              data-ci="jump"
              data-cat="toolCalls"
              onClick={() => onJump("toolCalls")}
            >
              {text("toolCalls")}
            </button>
            <b className="ci-ledger-total">{String(props.stats.toolCalls)}</b>
          </div>
          <div className="ci-ledger-chips">
            {tools.map(([name, count]) => (
              <button
                key={name}
                type="button"
                className="ci-ledger-chip ci-ledger-chip-btn"
                title={name}
                onClick={() => onJump("toolCalls")}
              >
                <i style={{ background: CAT_COLOR.toolCalls }} />
                <span className="ci-ledger-chip-label">{name}</span>
                <b>{String(count)}</b>
              </button>
            ))}
            {toolCount > tools.length ? (
              <button
                type="button"
                className="ci-ledger-chip ci-ledger-chip-btn ci-ledger-chip-more"
                onClick={() => onJump("toolCalls")}
              >
                <i style={{ background: "var(--text-dim)" }} />
                <span className="ci-ledger-chip-label">{text("more", { n: toolCount - tools.length })}</span>
              </button>
            ) : null}
            {tools.length === 0 ? <span className="ci-note">—</span> : null}
          </div>
        </div>

        <div className="ci-ledger-sec">
          <div className="ci-ledger-head">
            <span className="ci-ledger-label">{text("commands")}</span>
            <b className="ci-ledger-total">{String(props.commands.length)}</b>
          </div>
          <div className="ci-ledger-chips">
            {programs.map(([name, count]) => (
              <span key={name} className="ci-ledger-chip" title={name}>
                <i style={{ background: CAT_COLOR.toolResults }} />
                <span className="ci-ledger-chip-label">{`${name}×${count}`}</span>
              </span>
            ))}
            {programCount > programs.length ? (
              <span className="ci-ledger-chip ci-ledger-chip-more">
                <i style={{ background: "var(--text-dim)" }} />
                <span className="ci-ledger-chip-label">{text("more", { n: programCount - programs.length })}</span>
              </span>
            ) : null}
            {programs.length === 0 ? <span className="ci-note">—</span> : null}
          </div>
        </div>

        <div className="ci-ledger-sec">
          <div className="ci-ledger-head">
            <span className="ci-ledger-label">{text("summary")}</span>
          </div>
          <div className="ci-ledger-rows">
            <div className="ci-ledger-row">
              <span>{text("active")}</span>
              <b>{duration(props.stats.activeMs)}</b>
            </div>
            <div className="ci-ledger-row">
              <span>{text("elapsed")}</span>
              <b>{duration(props.stats.elapsedMs)}</b>
            </div>
            <div className="ci-ledger-row">
              <span>{text("billed")}</span>
              <b>{`${compact(props.tokens.total)} tokens`}</b>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
