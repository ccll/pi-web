import { useCallback, useState } from "react";
import type { CommandRun, PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { clock, duration, percent } from "@/lib/context-panel/format";
import { CATS, CAT_COLOR, CardHead } from "./shared";

/** Filter command runs by the failed-only toggle and by a case-insensitive command/program query. */
export function filterCommands(runs: readonly CommandRun[], failedOnly: boolean, filter: string): CommandRun[] {
  const query = filter.trim().toLowerCase();
  return runs.filter((run) => {
    if (failedOnly && run.ok) return false;
    return query === "" || `${run.command} ${run.program}`.toLowerCase().includes(query);
  });
}

/** The programs that ran most often, largest first. */
export function topPrograms(runs: readonly CommandRun[], limit = 4): [string, number][] {
  const counts = new Map<string, number>();
  for (const run of runs) counts.set(run.program, (counts.get(run.program) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

/** dsh-context counts a run as slow from ten seconds up. */
export const SLOW_MS = 10_000;

export type CommandSort = "latest" | "slowest";

/** Order command runs newest first, or slowest first with unmeasured runs last. */
export function sortCommands(runs: readonly CommandRun[], sort: CommandSort): CommandRun[] {
  const list = runs.slice();
  if (sort === "slowest") {
    list.sort((a, b) => (b.ms ?? -1) - (a.ms ?? -1) || b.step - a.step);
  } else {
    list.sort((a, b) => b.step - a.step);
  }
  return list;
}

function programCounts(runs: readonly CommandRun[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const run of runs) counts.set(run.program, (counts.get(run.program) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function CommandsCard({ props }: { props: PanelProps }) {
  const { text } = useContextPanelCopy();
  const [commandsFailedOnly, setCommandsFailedOnly] = useState(false);
  const [commandsSlowOnly, setCommandsSlowOnly] = useState(false);
  const [commandFilter, setCommandFilter] = useState("");
  const [commandSort, setCommandSort] = useState<CommandSort>("latest");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const toggleRun = useCallback((key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const failed = props.commands.filter((run) => !run.ok).length;
  const slow = props.commands.filter((run) => run.ms !== null && run.ms >= SLOW_MS).length;
  const totalMs = props.commands.reduce((sum, run) => sum + (run.ms ?? 0), 0);
  const runs = sortCommands(
    filterCommands(props.commands, commandsFailedOnly, commandFilter).filter(
      (run) => !commandsSlowOnly || (run.ms !== null && run.ms >= SLOW_MS),
    ),
    commandSort,
  );
  const programs = programCounts(props.commands);
  const maxCount = Math.max(1, ...programs.map(([, count]) => count));
  const slowest = props.commands.reduce<CommandRun | null>((best, run) => {
    if (run.ms === null) return best;
    if (best === null || best.ms === null || run.ms > best.ms) return run;
    return best;
  }, null);
  const firstFailed = props.commands.find((run) => !run.ok) ?? null;
  const repeats = programs.filter(([, count]) => count > 1);
  const filteredActive = commandsFailedOnly || commandsSlowOnly || commandFilter !== "";

  return (
    <section className="ci-card ci-commands-card" data-ci="commands">
      <CardHead icon="commands" title={text("commands")}>
        <div className="ci-tabs">
          <button
            type="button"
            className="ci-chip-toggle ci-kind-all"
            data-ci="command-all"
            aria-pressed={filteredActive ? "false" : "true"}
            onClick={() => {
              setCommandsFailedOnly(false);
              setCommandsSlowOnly(false);
            }}
          >
            {`${text("all")} ${props.commands.length}`}
          </button>
          <button
            type="button"
            className="ci-chip-toggle ci-kind-failed"
            data-ci="command-failed"
            aria-pressed={commandsFailedOnly ? "true" : "false"}
            onClick={() => setCommandsFailedOnly((value) => !value)}
          >
            {`${text("failed")} ${failed}`}
          </button>
          <button
            type="button"
            className="ci-chip-toggle ci-kind-slow"
            data-ci="command-slow"
            aria-pressed={commandsSlowOnly ? "true" : "false"}
            onClick={() => setCommandsSlowOnly((value) => !value)}
          >
            {`${text("slow")} ${slow}`}
          </button>
        </div>
      </CardHead>

      <div className="ci-cmd-body">
        <aside className="ci-cmd-rail">
          <div className="ci-cmd-sec">
            <div className="ci-cmd-h">{text("summary")}</div>
            <div className="ci-cmd-kpis">
              <div className="ci-kpi" data-ci="command-kpi" data-kpi="runs">
                <b>{String(props.commands.length)}</b>
                <span>{text("runs")}</span>
              </div>
              <div className="ci-kpi ci-kpi-time" data-ci="command-kpi" data-kpi="time">
                <b>{duration(totalMs)}</b>
                <span>{text("totalTime")}</span>
              </div>
              <div className="ci-kpi ci-kpi-fail" data-ci="command-kpi" data-kpi="failed">
                <b>{String(failed)}</b>
                <span>{`${text("failed")} · ${percent(props.commands.length > 0 ? (failed / props.commands.length) * 100 : null)}`}</span>
              </div>
              <div className="ci-kpi ci-kpi-slow" data-ci="command-kpi" data-kpi="slow">
                <b>{String(slow)}</b>
                <span>{text("slow")}</span>
              </div>
            </div>
          </div>

          <div className="ci-cmd-sec">
            <div className="ci-cmd-h">{text("attention")}</div>
            <div className="ci-cmd-attn">
              {slowest !== null ? (
                <div className="ci-attn-row ci-attn-slowest" data-ci="command-attention" data-kind="slowest">
                  <span className="ci-attn-dot" />
                  <span className="ci-attn-k">{text("slowest")}</span>
                  <span className="ci-attn-v" title={slowest.command}>{`${slowest.program} · ${slowest.command}`}</span>
                  <span className="ci-attn-n">{duration(slowest.ms)}</span>
                </div>
              ) : null}
              {firstFailed !== null ? (
                <div className="ci-attn-row ci-attn-failing" data-ci="command-attention" data-kind="failing">
                  <span className="ci-attn-dot" />
                  <span className="ci-attn-k">{text("failing")}</span>
                  <span className="ci-attn-v" title={firstFailed.command}>{`${firstFailed.program} · ${firstFailed.command}`}</span>
                  <span className="ci-attn-n">{duration(firstFailed.ms)}</span>
                </div>
              ) : null}
              {repeats.length > 0 ? (
                <div className="ci-attn-row ci-attn-repeats" data-ci="command-attention" data-kind="repeats">
                  <span className="ci-attn-dot" />
                  <span className="ci-attn-k">{text("repeats")}</span>
                  <span className="ci-attn-v">{repeats.map(([name, count]) => `${name}×${count}`).join(", ")}</span>
                </div>
              ) : null}
              {slowest === null && firstFailed === null && repeats.length === 0 ? <span className="ci-note">—</span> : null}
            </div>
          </div>

          <div className="ci-cmd-sec ci-cmd-progs-sec">
            <div className="ci-cmd-h">{`${text("programHeading")} · ${programs.length}`}</div>
            <div className="ci-cmd-progs">
              {programs.map(([name, count], index) => {
                const hue = CAT_COLOR[CATS[index % CATS.length]];
                return (
                  <button
                    key={name}
                    type="button"
                    className={`ci-cmd-prog${commandFilter === name ? " on" : ""}`}
                    data-ci="command-program"
                    title={name}
                    onClick={() => setCommandFilter(name)}
                  >
                    <i className="ci-cmd-prog-dot" style={{ background: hue }} />
                    <span className="ci-cmd-prog-name">{name}</span>
                    <span className="ci-cmd-prog-n">{`×${count}`}</span>
                    <span className="ci-cmd-prog-runs">{`${count} ${text("runs")}`}</span>
                    <span
                      className="ci-cmd-prog-bar"
                      style={{ width: `${(count / maxCount) * 100}%`, background: hue }}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
              {programs.length === 0 ? <span className="ci-note">{text("noCommands")}</span> : null}
            </div>
          </div>
        </aside>

        <div className="ci-cmd-main">
          <div className="ci-filters ci-cmd-ctl">
            <input
              className="ci-input"
              data-ci="command-filter"
              placeholder={text("search")}
              value={commandFilter}
              onChange={(event) => setCommandFilter(event.target.value)}
            />
            <div className="ci-seg">
              {(["latest", "slowest"] as const).map((sort) => (
                <button
                  key={sort}
                  type="button"
                  className="ci-seg-btn"
                  data-ci="command-sort"
                  data-sort={sort}
                  aria-pressed={commandSort === sort ? "true" : "false"}
                  onClick={() => setCommandSort(sort)}
                >
                  {sort === "latest" ? text("latestSort") : text("slowest")}
                </button>
              ))}
            </div>
          </div>

          {runs.length === 0 ? (
            <p className="ci-empty">{props.commands.length === 0 ? text("noCommands") : text("noMatch")}</p>
          ) : (
            <div className="ci-cmd-list">
              {runs.map((run, index) => {
                const key = `${run.step}-${run.command}-${index}`;
                const open = expanded.has(key);
                const step = props.steps.find((entry) => entry.i === run.step) ?? props.steps[run.step];
                const stepLabel = step !== undefined ? `T${step.turn + 1} S${step.i + 1}` : `#${run.step + 1}`;
                const time = step !== undefined ? clock(step.ts) : "—";
                return (
                  <div
                    key={key}
                    className={`ci-cmd-item${open ? " on" : ""}`}
                    data-ci="command-row"
                    data-program={run.program}
                  >
                    <button
                      type="button"
                      className="ci-cmd-row"
                      aria-expanded={open ? "true" : "false"}
                      onClick={() => toggleRun(key)}
                    >
                      <span className={`ci-cmd-status ${run.ok ? "ok" : "bad"}`}>{run.ok ? "✓" : "✗"}</span>
                      <span className="ci-cmd-text">{run.command}</span>
                      <span className="ci-cmd-badges">
                        <span className="ci-cmd-badge">{run.program}</span>
                        {run.exitCode !== null ? (
                          <span className="ci-cmd-badge">{`${text("exit")} ${run.exitCode}`}</span>
                        ) : run.note ? (
                          <span className="ci-cmd-badge">{run.note}</span>
                        ) : null}
                      </span>
                      <span className="ci-cmd-dur">{duration(run.ms)}</span>
                      <span className="ci-cmd-when">
                        {stepLabel}
                        <span className="ci-cmd-time">{` ${time}`}</span>
                      </span>
                    </button>
                    {open ? (
                      <div className="ci-cmd-detail" data-ci="command-detail">
                        <pre className="ci-cmd-full">{run.command}</pre>
                        <div className="ci-cmd-facts">
                          <span>{`${text("programHeading")} ${run.program}`}</span>
                          <span>{`${text("exit")} ${run.exitCode === null ? "—" : run.exitCode}`}</span>
                          {run.note ? <span>{`${text("note")} ${run.note}`}</span> : null}
                          <span>{`${text("span")} ${duration(run.ms)}`}</span>
                          <span>{`${stepLabel} · ${time}`}</span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
