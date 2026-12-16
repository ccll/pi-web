import type { Category, PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy, type ContextCopyKey } from "@/lib/context-panel/copy";
import { compact, percent } from "@/lib/context-panel/format";
import { CAT_COLOR, CardHead, Donut } from "./shared";

export type TokenRowKey = Category | "reasoning";

/** Fixed row order for the billed legend, matching the donut's reading order. */
const BILLED_ORDER: readonly TokenRowKey[] = [
  "system",
  "skills",
  "tools",
  "injected",
  "user",
  "toolCalls",
  "assistant",
  "reasoning",
  "images",
];

export interface TokenRow {
  key: TokenRowKey;
  tokens: number;
}

/**
 * Split the measured billed total into the dsh-style rows: prompt shares carry the categories,
 * tool results and tool-call arguments fold into toolCalls, the answer folds into assistant and
 * reasoning stays its own row. Any rounding residue lands on system so the rows sum to total.
 */
export function billedSplit(tokens: PanelProps["tokens"]): TokenRow[] {
  const promptShare = new Map(tokens.promptShares.map((entry) => [entry.key, entry.share]));
  const outputShare = new Map(tokens.outputShares.map((entry) => [entry.key, entry.share]));
  const prompt = tokens.prompt;
  const output = tokens.output;
  const valueOf = (key: TokenRowKey): number => {
    if (key === "reasoning") return (outputShare.get("reasoning") ?? 0) * output;
    if (key === "toolCalls") {
      const promptPart = (promptShare.get("toolCalls") ?? 0) + (promptShare.get("toolResults") ?? 0);
      return promptPart * prompt + (outputShare.get("toolCalls") ?? 0) * output;
    }
    if (key === "assistant") {
      return (promptShare.get("assistant") ?? 0) * prompt + (outputShare.get("answer") ?? 0) * output;
    }
    return (promptShare.get(key) ?? 0) * prompt;
  };
  const rows = BILLED_ORDER.map((key) => ({ key, tokens: Math.max(0, valueOf(key)) }));
  const sum = rows.reduce((total, row) => total + row.tokens, 0);
  const diff = tokens.total - sum;
  if (Math.abs(diff) > 1e-6) {
    const target = rows.find((row) => row.key === "system") ?? rows[0];
    target.tokens = Math.max(0, target.tokens + diff);
  }
  return rows.filter((row) => row.tokens > 0);
}

const ROW_LABEL: Record<TokenRowKey, ContextCopyKey> = {
  system: "cat.system",
  skills: "cat.skills",
  tools: "cat.tools",
  injected: "cat.injected",
  user: "cat.user",
  assistant: "cat.assistant",
  toolCalls: "cat.toolCalls",
  toolResults: "cat.toolResults",
  images: "cat.images",
  reasoning: "reasoning",
};

/** Token Stats colours follow dsh-context's card: Tool Calls teal (results folded in), Answers
 * pink, Reasoning violet; the other rows share the category palette. */
export const ROW_COLOR: Record<TokenRowKey, string> = {
  ...CAT_COLOR,
  toolCalls: "#00bba7", // teal-500, same as dsh Tool Calls
  assistant: "#f6339a", // pink-500, dsh Answers
  reasoning: "#8e51ff", // violet-500, dsh Reasoning
};

export function TokensCard({ props }: { props: PanelProps }) {
  const copy = useContextPanelCopy();
  const { text } = copy;
  const tokens = props.tokens;
  const rows = billedSplit(tokens);
  const totalScale = tokens.total > 0 ? tokens.total : 1;

  return (
    <section className="ci-card" data-ci="tokens">
      <CardHead icon="tokens" title={text("tokenStats")}>
        <span className="ci-card-meta">
          {`${text("cacheHit")} ${percent(tokens.cacheHit === null ? null : tokens.cacheHit * 100)}`}
        </span>
      </CardHead>
      <div className="ci-donut-row">
        <Donut parts={rows.map((row) => ({ key: row.key, value: row.tokens, color: ROW_COLOR[row.key] }))}>
          <b data-ci="tokens-total">{compact(tokens.total)}</b>
          <span>{text("billed")}</span>
        </Donut>
        <div className="ci-legend ci-legend-donut">
          {rows.map((row) => (
            <div key={row.key} className="ci-legend-row" data-ci="tokens-row" data-cat={row.key}>
              <i className="ci-chip" style={{ background: ROW_COLOR[row.key] }} />
              <span className="ci-legend-name" title={copy[ROW_LABEL[row.key]]}>
                {copy[ROW_LABEL[row.key]]}
              </span>
              <span className="ci-legend-val">{`≈${compact(row.tokens)}`}</span>
              <span className="ci-legend-share">{percent((row.tokens / totalScale) * 100)}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
