import type { PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy } from "@/lib/context-panel/copy";
import { compact } from "@/lib/context-panel/format";

export function PanelHead({ props, onRefresh }: { props: PanelProps | null; onRefresh: () => void }) {
  const { text } = useContextPanelCopy();
  return (
    <header className="ci-head" data-ci="head">
      <div className="ci-title-row">
        <i className="ci-dot" title={text("live")} />
        <h1 className="ci-title">{text("title")}</h1>
        <div className="ci-actions">
          <button type="button" className="ci-btn" data-ci="refresh" title={text("refresh")} onClick={onRefresh}>
            ↻
          </button>
        </div>
      </div>
      <div className="ci-sub">
        {props !== null ? (
          <>
            <b>{`${props.model.provider}/${props.model.id}`}</b>
            <span>{`${text("window")} ${compact(props.model.contextWindow)}`}</span>
            {props.thinking !== null ? <span>{`${text("thinking")} ${props.thinking}`}</span> : null}
            {props.session.name !== null ? <span>{props.session.name}</span> : null}
          </>
        ) : null}
      </div>
    </header>
  );
}
