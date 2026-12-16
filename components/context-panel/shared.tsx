// Shared pieces of the context panel's cards: category order/colors, copy-key lookups,
// small inline card icons, the card heading every card uses and the donut ring.

import type { ReactNode } from "react";
import { CATEGORIES } from "@/lib/context-panel/analysis";
import type { Category } from "@/lib/context-panel/analysis";
import type { ContextCopyKey } from "@/lib/context-panel/copy";

export const CATS: readonly Category[] = CATEGORIES;

/**
 * Category hues label data slices rather than theme surfaces, so they sit outside the tokens.
 * The hexes are dsh-context's Tailwind-v4 palette (indigo/amber/orange/purple/green/blue/teal/
 * violet/pink/slate 500/400 tokens) converted to sRGB; `toolCalls` takes violet because dsh
 * folds call arguments and results into its teal tool bucket while our payload splits them.
 */
export const CAT_COLOR: Record<Category, string> = {
  system: "#615fff", // indigo-500
  skills: "#ff6900", // orange-500
  tools: "#fe9a00", // amber-500
  injected: "#ad46ff", // purple-500
  user: "#00c950", // green-500
  assistant: "#2b7fff", // blue-500
  toolCalls: "#8e51ff", // violet-500 (dsh palette; split bucket)
  toolResults: "#00bba7", // teal-500
  images: "#90a1b9", // slate-400
};

export const FLAG_ICON: Record<string, string> = {
  compaction: "⤓",
  model: "◆",
  thinking: "◇",
  edit: "✎",
  skill: "✦",
};

export const CAT_KEYS: Record<Category, ContextCopyKey> = {
  system: "cat.system",
  skills: "cat.skills",
  tools: "cat.tools",
  injected: "cat.injected",
  user: "cat.user",
  assistant: "cat.assistant",
  toolCalls: "cat.toolCalls",
  toolResults: "cat.toolResults",
  images: "cat.images",
};

export type CardIconName = "stats" | "tokens" | "timing" | "current" | "timeline" | "browser" | "events" | "files" | "commands";

/** One 14px stroke icon per card, drawn inline so the panel needs no icon font. */
export function CardIcon({ name }: { name: CardIconName }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 14 14",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "stats") {
    return (
      <svg {...common} data-icon="stats">
        <ellipse cx="7" cy="3.4" rx="4.4" ry="1.9" />
        <path d="M2.6 3.4v7.2c0 1.05 1.97 1.9 4.4 1.9s4.4-.85 4.4-1.9V3.4" />
        <path d="M2.6 7c0 1.05 1.97 1.9 4.4 1.9s4.4-.85 4.4-1.9" />
      </svg>
    );
  }
  if (name === "tokens") {
    return (
      <svg {...common} data-icon="tokens">
        <circle cx="7" cy="7" r="5" />
        <path d="M7 2v5h5" />
      </svg>
    );
  }
  if (name === "timing") {
    return (
      <svg {...common} data-icon="timing">
        <circle cx="7" cy="7" r="5" />
        <path d="M7 4.2V7l2 1.2" />
      </svg>
    );
  }
  if (name === "current") {
    return (
      <svg {...common} data-icon="current">
        <path d="M1.8 10.2a5.2 5.2 0 0 1 10.4 0" />
        <path d="M7 10.2 9.8 6.7" />
        <circle cx="7" cy="10.2" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (name === "timeline") {
    return (
      <svg {...common} data-icon="timeline">
        <path d="M3 12V7" />
        <path d="M7 12V2" />
        <path d="M11 12V8.4" />
      </svg>
    );
  }
  if (name === "browser") {
    return (
      <svg {...common} data-icon="browser">
        <path d="M2.5 4h9" />
        <path d="M2.5 7h9" />
        <path d="M2.5 10h6" />
      </svg>
    );
  }
  if (name === "events") {
    return (
      <svg {...common} data-icon="events">
        <path d="M8.1 1.9 3.6 8h3L5.9 12.1 10.4 6h-3z" />
      </svg>
    );
  }
  if (name === "files") {
    return (
      <svg {...common} data-icon="files">
        <path d="M4 1.8h3.9l2.6 2.6v7.8H4z" />
        <path d="M7.9 1.8v2.6h2.6" />
      </svg>
    );
  }
  return (
    <svg {...common} data-icon="commands">
      <rect x="1.8" y="2.7" width="10.4" height="8.6" rx="1.5" />
      <path d="M4.4 5.8 6.4 7.5 4.4 9.2" />
      <path d="M7.8 9.2h2" />
    </svg>
  );
}

export interface DonutPart {
  key: string;
  value: number;
  color: string;
}

/** A stroke donut drawn on one SVG; the center slot stays free for the card's figure and caption. */
export function Donut({
  parts,
  size = 104,
  stroke = 14,
  children,
}: {
  parts: readonly DonutPart[];
  size?: number;
  stroke?: number;
  children?: ReactNode;
}) {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const shown = parts.filter((part) => part.value > 0);
  const total = shown.reduce((sum, part) => sum + part.value, 0);
  let offset = 0;
  return (
    <div className="ci-donut" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
        <circle className="ci-donut-track" cx="50" cy="50" r={radius} fill="none" strokeWidth={stroke} />
        {total > 0
          ? shown.map((part) => {
              const length = (part.value / total) * circumference;
              const dashOffset = -offset;
              offset += length;
              return (
                <circle
                  key={part.key}
                  className="ci-donut-seg"
                  cx="50"
                  cy="50"
                  r={radius}
                  fill="none"
                  stroke={part.color}
                  strokeWidth={stroke}
                  strokeDasharray={`${length} ${circumference - length}`}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 50 50)"
                />
              );
            })
          : null}
      </svg>
      <div className="ci-donut-center">{children}</div>
    </div>
  );
}

export function CardHead({ icon, title, children }: { icon?: CardIconName; title: string; children?: ReactNode }) {
  return (
    <div className="ci-card-head">
      <span className="ci-card-title">
        {icon !== undefined ? <CardIcon name={icon} /> : null}
        <h2 className="ci-h2">{title}</h2>
      </span>
      {children !== undefined && children !== null ? <span className="ci-card-right">{children}</span> : null}
    </div>
  );
}
