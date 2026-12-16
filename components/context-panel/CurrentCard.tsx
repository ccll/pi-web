import type { PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { compact, percent } from "@/lib/context-panel/format";
import { CAT_COLOR, CAT_KEYS, CardHead } from "./shared";

export function CurrentCard({ props }: { props: PanelProps }) {
  const copy = useContextPanelCopy();
  const { text } = copy;
  const measured = props.usage.percent !== null
    ? props.usage.percent
    : props.usage.tokens !== null && props.model.contextWindow > 0
      ? (props.usage.tokens / props.model.contextWindow) * 100
      : null;
  const scale = props.model.contextWindow > 0 ? props.model.contextWindow : Math.max(1, props.current.total);
  const free = props.model.contextWindow - props.current.total - (props.compaction?.reserve ?? 0);
  const legendTotal = Math.max(1, props.current.total);
  const modelLabel = `${props.model.provider} · ${props.model.id}${props.thinking !== null ? ` (${props.thinking})` : ""}`;

  return (
    <section className="ci-card" data-ci="current">
      <CardHead icon="current" title={text("current")}>
        <span className="ci-card-meta" title={modelLabel}>{modelLabel}</span>
      </CardHead>
      <div className="ci-occ-top">
        <span className="ci-occ-abs" data-ci="occ-abs">
          {`${props.usage.tokens === null ? "≈" : ""}${compact(props.usage.tokens ?? props.current.total)} / ${compact(props.model.contextWindow)}`}
        </span>
        <b className="ci-occ-pct" data-ci="occ-pct">{percent(measured)}</b>
        <span className="ci-occ-cap">{text("ofWindow")}</span>
      </div>

      <div
        className="ci-bar"
        data-ci="current-bar"
        data-total={String(props.current.total)}
        data-window={String(props.model.contextWindow)}
        data-reserve={String(props.compaction?.reserve ?? 0)}
        data-max-output={String(props.model.maxOutput)}
      >
        {props.current.buckets.map((bucket) => (
          <i
            key={bucket.key}
            data-ci="current-seg"
            data-cat={bucket.key}
            style={{ width: `${(bucket.tokens / scale) * 100}%`, background: CAT_COLOR[bucket.key] }}
            title={`${copy[CAT_KEYS[bucket.key]]} ≈${compact(bucket.tokens)}`}
          />
        ))}
        <i className="ci-spacer" aria-hidden="true" />
        {props.compaction !== null && props.compaction.enabled && props.compaction.reserve > 0 ? (
          <i
            className="mask"
            data-ci="reserve"
            style={{ width: `${Math.min(100, (props.compaction.reserve / scale) * 100)}%` }}
            title={`${text("reserve")} ≈${compact(props.compaction.reserve)}`}
          />
        ) : null}
        {props.model.maxOutput > 0 ? (
          <i
            className="out"
            data-ci="out-reserve"
            style={{ width: `${Math.min(100, (props.model.maxOutput / scale) * 100)}%` }}
            title={`${text("outputReserve")} ${compact(props.model.maxOutput)}`}
          />
        ) : null}
      </div>

      <div className="ci-foot-row">
        <span>{`${text("free")} ≈${compact(Math.max(0, free))}`}</span>
        {props.compaction !== null && props.compaction.reserve > 0 ? (
          <span>{`${text("reserve")} ≈${compact(props.compaction.reserve)}`}</span>
        ) : null}
      </div>

      <div className="ci-legend ci-legend-current">
        {props.current.buckets.map((bucket) => (
          <div key={bucket.key} className="ci-legend-row" data-ci="legend-row" data-cat={bucket.key}>
            <i className="ci-chip" style={{ background: CAT_COLOR[bucket.key] }} />
            <span className="ci-legend-name" title={copy[CAT_KEYS[bucket.key]]}>{copy[CAT_KEYS[bucket.key]]}</span>
            <span className="ci-legend-val">{`≈${compact(bucket.tokens)}`}</span>
            <span className="ci-legend-share">{percent((bucket.tokens / legendTotal) * 100)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
