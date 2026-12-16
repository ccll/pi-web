import { Fragment, useState, type CSSProperties } from "react";
import type { Category, Item, PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { compact, percent, signed } from "@/lib/context-panel/format";
import { CATS, CAT_COLOR, CAT_KEYS, CardHead } from "./shared";

export type BrowserSort = "size" | "name" | "order";

export interface BrowserUi {
  filter: string;
  sort: BrowserSort;
  dna: boolean;
  catFocus: Category | null;
  expanded: ReadonlySet<string>;
  groupOpen: ReadonlySet<Category>;
}

/** Filter and sort the browser's items: focus narrows to one category, search reads label/meta/body. */
export function filterBrowserItems(
  items: readonly Item[],
  ui: { catFocus: Category | null; filter: string; sort: BrowserSort },
): Item[] {
  const query = ui.filter.trim().toLowerCase();
  let result = items.filter((item) => {
    if (ui.catFocus !== null && item.cat !== ui.catFocus) return false;
    if (query === "") return true;
    return `${item.label} ${item.meta ?? ""} ${item.body ?? ""}`.toLowerCase().includes(query);
  });
  if (ui.sort === "size") result = result.slice().sort((a, b) => b.tokens - a.tokens);
  if (ui.sort === "name") result = result.slice().sort((a, b) => a.label.localeCompare(b.label));
  return result;
}

interface Props {
  props: PanelProps;
  ui: BrowserUi;
  onFilter: (value: string) => void;
  onSort: (value: BrowserSort) => void;
  onDna: (value: boolean) => void;
  onToggleExpanded: (key: string) => void;
  onToggleGroup: (cat: Category) => void;
  onSelectStep: (step: number | null) => void;
}

export function BrowserCard({
  props,
  ui,
  onFilter,
  onSort,
  onDna,
  onToggleExpanded,
  onToggleGroup,
  onSelectStep,
}: Props) {
  const copy = useContextPanelCopy();
  const { text } = copy;
  const browser = props.browser;
  const selected = browser.selected;
  const [view, setView] = useState<"total" | "delta">("total");
  const items = filterBrowserItems(browser.items, ui);
  const shownItems = view === "delta"
    ? items.filter((item) => browser.diffs.some((diff) => diff.cat === item.cat))
    : items;
  const currentStep = selected === null ? null : props.steps.find((step) => step.i === selected) ?? props.steps[selected] ?? null;
  const shownTotal = shownItems.reduce((sum, item) => sum + item.tokens, 0);
  // The meta line compares whole-request figures: the estimated snapshot (every window item,
  // not only the listed or filtered rows) against the provider-reported token count.
  const snapshotEstimate = currentStep !== null
    ? currentStep.cats.reduce((sum, value) => sum + value, 0)
    : props.current.total;
  const estimateTotal = snapshotEstimate > 0 ? snapshotEstimate : shownTotal;
  const shownScale = Math.max(1, view === "delta" ? shownTotal : estimateTotal);
  const prevStep = selected === null ? null : [...props.steps].reverse().find((step) => step.i < selected) ?? null;
  const prevTurn = currentStep === null
    ? null
    : [...props.steps].reverse().find((step) => step.turn < currentStep.turn) ?? null;
  const nextStep = selected === null ? null : props.steps.find((step) => step.i > selected) ?? null;
  const actual = currentStep !== null
    ? currentStep.prompt
    : props.usage.tokens ?? props.current.total;

  const categoryTokens = CATS.map((cat) => ({
    cat,
    tokens: shownItems.filter((item) => item.cat === cat).reduce((sum, item) => sum + item.tokens, 0),
  })).filter((entry) => entry.tokens > 0);

  const itemRow = (item: Item) => {
    const open = ui.expanded.has(item.key);
    return (
      <div key={item.key} className="ci-item" data-ci="browser-item" data-key={item.key} data-cat={item.cat}>
        <button
          type="button"
          className="ci-item-head"
          data-ci="browser-item-head"
          aria-expanded={open ? "true" : "false"}
          onClick={() => onToggleExpanded(item.key)}
        >
          <span className="ci-item-label">{item.label}</span>
          {item.meta !== null ? <span className="ci-item-meta ci-tag">{item.meta}</span> : null}
          <span className="ci-item-tokens">{`≈${compact(item.tokens)}`}</span>
          <span className="ci-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
        </button>
        {open && item.body !== null ? (
          <pre className="ci-body" data-ci="browser-body">{item.body}</pre>
        ) : null}
      </div>
    );
  };

  const categoryGroup = (cat: Category, group: Item[]) => {
    const open = ui.groupOpen.has(cat);
    const tokens = group.reduce((sum, item) => sum + item.tokens, 0);
    const diff = browser.diffs.find((entry) => entry.cat === cat);
    return (
      <div
        key={cat}
        className="ci-group"
        data-ci="browser-group"
        data-cat={cat}
        style={{ "--ci-cat": CAT_COLOR[cat] } as CSSProperties}
      >
        <button
          type="button"
          className="ci-group-head"
          data-ci="browser-group-head"
          aria-expanded={open ? "true" : "false"}
          onClick={() => onToggleGroup(cat)}
        >
          <span className="ci-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
          <i className="ci-chip" style={{ background: CAT_COLOR[cat] }} />
          <span className="ci-group-name">{copy[CAT_KEYS[cat]]}</span>
          <span className="ci-group-count">{text("itemCount", { n: group.length })}</span>
          {diff !== undefined ? (
            <span className="ci-diff">
              {diff.added > 0 ? <span className="ci-diff-pill up">{`+${diff.added}`}</span> : null}
              {diff.delta !== 0 ? (
                <span className={`ci-diff-pill ${diff.delta >= 0 ? "up" : "down"}`}>{signed(diff.delta)}</span>
              ) : null}
              {diff.removed > 0 ? <span className="ci-diff-pill down">{`−${diff.removed}`}</span> : null}
            </span>
          ) : null}
          <span className="ci-group-tokens">{`≈${compact(tokens)}`}</span>
          <span className="ci-group-pct">{percent((tokens / shownScale) * 100, 0)}</span>
        </button>
        {open ? (
          <div className="ci-items">
            {group.length === 0 ? <p className="ci-empty">{text("noMatch")}</p> : null}
            {group.map(itemRow)}
          </div>
        ) : null}
      </div>
    );
  };

  const dnaList = (list: Item[]) => {
    const ordered = list.slice().reverse();
    return (
      <div className="ci-items ci-dna-list" data-ci="dna-list">
        {ordered.map((item, index) => (
          <Fragment key={item.key}>
            <button
              type="button"
              className="ci-dna-row"
              data-ci="dna-row"
              data-cat={item.cat}
              data-key={item.key}
              onClick={() => onToggleExpanded(item.key)}
            >
              <span className="ci-dna-pos">{`#${ordered.length - index}`}</span>
              <i className="ci-chip" style={{ background: CAT_COLOR[item.cat] }} />
              <span className="ci-item-label">{item.label}</span>
              <span className="ci-item-tokens">{`≈${compact(item.tokens)}`}</span>
              <span className="ci-dna-step">{`s${item.step + 1}`}</span>
            </button>
            {ui.expanded.has(item.key) && item.body !== null ? (
              <pre className="ci-body" data-ci="browser-body">{item.body}</pre>
            ) : null}
          </Fragment>
        ))}
        {ordered.length === 0 ? <p className="ci-empty">{text("noMatch")}</p> : null}
      </div>
    );
  };

  return (
    <section className="ci-card ci-browser-card" data-ci="browser">
      <CardHead icon="browser" title={text("browser")}>
        <button
          type="button"
          className="ci-btn"
          data-ci="dna"
          aria-pressed={ui.dna ? "true" : "false"}
          onClick={() => onDna(!ui.dna)}
        >
          {text("dna")}
        </button>
      </CardHead>

      <div className="ci-browser-ctl">
        <select
          className="ci-input ci-pick"
          data-ci="browser-pick"
          value={selected === null ? "live" : String(selected)}
          onChange={(event) => {
            const value = event.target.value;
            onSelectStep(value === "live" ? null : Number(value));
          }}
        >
          <option value="live">{text("live")}</option>
          {props.steps.map((step) => (
            <option key={step.i} value={String(step.i)}>{text("openStep", { n: step.i + 1 })}</option>
          ))}
        </select>
        <button
          type="button"
          className="ci-btn"
          data-ci="browser-prev"
          disabled={prevStep === null}
          onClick={() => {
            if (prevStep !== null) onSelectStep(prevStep.i);
          }}
        >
          {text("prevStep")}
        </button>
        <button
          type="button"
          className="ci-btn"
          data-ci="browser-prev-turn"
          disabled={prevTurn === null}
          onClick={() => {
            if (prevTurn !== null) onSelectStep(prevTurn.i);
          }}
        >
          {text("prevTurn")}
        </button>
        <button
          type="button"
          className="ci-btn"
          data-ci="browser-next"
          aria-label={text("nextStep")}
          title={text("nextStep")}
          disabled={nextStep === null}
          onClick={() => {
            if (nextStep !== null) onSelectStep(nextStep.i);
          }}
        >
          ▶
        </button>
        <button
          type="button"
          className="ci-btn"
          data-ci="browser-live"
          aria-pressed={selected === null ? "true" : "false"}
          onClick={() => onSelectStep(null)}
        >
          {text("verLive")}
        </button>
        <div className="ci-seg">
          {(["total", "delta"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="ci-seg-btn"
              data-ci="browser-view"
              data-view={option}
              aria-pressed={view === option ? "true" : "false"}
              onClick={() => setView(option)}
            >
              {text(option)}
            </button>
          ))}
        </div>
      </div>

      <div className="ci-filters ci-browser-filters">
        <input
          className="ci-input"
          data-ci="browser-filter"
          placeholder={text("search")}
          value={ui.filter}
          onChange={(event) => onFilter(event.target.value)}
        />
        <select
          className="ci-input ci-sort-select"
          data-ci="browser-sort"
          value={ui.sort}
          onChange={(event) => onSort(event.target.value as BrowserSort)}
        >
          <option value="size">{text("sortSize")}</option>
          <option value="name">{text("sortName")}</option>
          <option value="order">{text("sortOrder")}</option>
        </select>
      </div>

      <div className="ci-browser-meta">
        <b data-ci="browser-label">
          {selected === null ? text("browserLive") : text("openStep", { n: selected + 1 })}
        </b>
        <span className="ci-browser-est" data-ci="browser-est">{`${text("estimatedLabel")} ≈${compact(estimateTotal)}`}</span>
        <span className="ci-browser-actual" data-ci="browser-actual">{`${text("actualLabel")} ${compact(actual)}`}</span>
      </div>

      <div className="ci-bar ci-browser-bar" data-ci="browser-bar">
        {categoryTokens.map((entry) => (
          <i
            key={entry.cat}
            data-cat={entry.cat}
            style={{ width: `${(entry.tokens / shownScale) * 100}%`, background: CAT_COLOR[entry.cat] }}
          />
        ))}
      </div>

      {browser.approximate ? <p className="ci-note warn">{text("approximate")}</p> : null}
      {selected === null ? <p className="ci-note">{text("pick")}</p> : null}

      <div className="ci-browser-scroll">
        {ui.dna ? dnaList(shownItems) : (
          <>
            <div className="ci-groups">
              {CATS.map((cat) => {
                const group = shownItems.filter((item) => item.cat === cat);
                const focus = ui.catFocus === cat;
                if (group.length === 0 && !focus) return null;
                return categoryGroup(cat, group);
              })}
            </div>
            {shownItems.length === 0 ? <p className="ci-empty">{text("noMatch")}</p> : null}
          </>
        )}

        {browser.truncated ? (
          <p className="ci-note">{text("truncated", { n: browser.items.length, total: browser.total })}</p>
        ) : null}
      </div>
    </section>
  );
}
