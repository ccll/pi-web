/** CSS cursor probe and sanitization for the server-hosted CDP live view. */

import { isRecord } from "./is-record";

const SAFE_CURSOR_KEYWORDS = new Set([
  "default",
  "context-menu",
  "help",
  "pointer",
  "progress",
  "wait",
  "cell",
  "crosshair",
  "text",
  "vertical-text",
  "alias",
  "copy",
  "move",
  "no-drop",
  "not-allowed",
  "grab",
  "grabbing",
  "e-resize",
  "n-resize",
  "ne-resize",
  "nw-resize",
  "s-resize",
  "se-resize",
  "sw-resize",
  "w-resize",
  "ew-resize",
  "ns-resize",
  "nesw-resize",
  "nwse-resize",
  "col-resize",
  "row-resize",
  "all-scroll",
  "zoom-in",
  "zoom-out",
]);

export const DEFAULT_BROWSER_CURSOR = "default";

/** Drop custom cursor URLs and keep one safe CSS cursor keyword. */
export function sanitizeCursorKeyword(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let keyword = raw.trim().toLowerCase();
  if (keyword.startsWith("-webkit-")) keyword = keyword.slice(8);
  if (keyword === "default" || keyword === "initial" || keyword === "unset" || keyword === "revert") return DEFAULT_BROWSER_CURSOR;
  return SAFE_CURSOR_KEYWORDS.has(keyword) ? keyword : null;
}

/** Resolve the `{ cursor, text }` probe result into a safe CSS cursor. */
export function cursorFromProbe(value: unknown): string | null {
  if (!isRecord(value) || typeof value.cursor !== "string") return null;
  const raw = value.cursor.trim().toLowerCase();
  if (raw === "auto") return value.text === true ? "text" : DEFAULT_BROWSER_CURSOR;
  return sanitizeCursorKeyword(raw) ?? DEFAULT_BROWSER_CURSOR;
}

/**
 * In-page expression returning `{ cursor, text }` for one viewport point.
 * Descends open shadow roots and same-origin iframes, skips the scrollbar
 * gutters, and treats `auto` over selectable text as the I-beam cursor.
 */
export function cursorPointExpression(x: number, y: number): string {
  const px = Number.isFinite(x) ? x : 0;
  const py = Number.isFinite(y) ? y : 0;
  return `(() => {
  const x = ${JSON.stringify(px)};
  const y = ${JSON.stringify(py)};
  const keywordOf = (raw) => {
    let depth = 0;
    let quote = "";
    let escape = false;
    let lastComma = -1;
    for (let index = 0; index < raw.length; index += 1) {
      const ch = raw[index];
      if (escape) {
        escape = false;
        continue;
      }
      if (quote !== "") {
        if (ch === "\\\\") escape = true;
        else if (ch === quote) quote = "";
        continue;
      }
      if (ch === "\\"" || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === "(") {
        depth += 1;
        continue;
      }
      if (ch === ")") {
        if (depth > 0) depth -= 1;
        continue;
      }
      if (ch === "," && depth === 0) lastComma = index;
    }
    return (lastComma >= 0 ? raw.slice(lastComma + 1) : raw).trim().toLowerCase();
  };
  let doc = document;
  let px = x;
  let py = y;
  for (let hop = 0; hop < 4; hop += 1) {
    const root = doc.documentElement;
    if (!root || px < 0 || py < 0 || px >= root.clientWidth || py >= root.clientHeight) {
      return { cursor: "default", text: false };
    }
    let el = null;
    try {
      el = doc.elementFromPoint(px, py);
    } catch {
      el = null;
    }
    if (!el) return { cursor: "default", text: false };
    for (let shadow = 0; shadow < 4; shadow += 1) {
      const shadowRoot = el.shadowRoot;
      if (!shadowRoot) break;
      let inner = null;
      try {
        inner = shadowRoot.elementFromPoint(px, py);
      } catch {
        inner = null;
      }
      if (!inner || inner === el) break;
      el = inner;
    }
    if (el.tagName === "IFRAME" || el.tagName === "FRAME") {
      let nextDoc = null;
      try {
        nextDoc = el.contentDocument;
      } catch {
        nextDoc = null;
      }
      if (nextDoc) {
        const rect = el.getBoundingClientRect();
        px -= rect.left + el.clientLeft;
        py -= rect.top + el.clientTop;
        doc = nextDoc;
        continue;
      }
    }
    const style = getComputedStyle(el);
    const keyword = keywordOf(style.cursor || "auto");
    if (keyword === "auto") {
      let text = false;
      try {
        const select = style.userSelect || style.webkitUserSelect || "auto";
        if (select !== "none") {
          const range = doc.caretRangeFromPoint ? doc.caretRangeFromPoint(px, py) : null;
          const node = range ? range.startContainer : null;
          text = node !== null && (node.nodeType === 3 ? node.textContent !== "" : node.isContentEditable === true);
        }
      } catch {
        text = false;
      }
      return { cursor: "auto", text };
    }
    return { cursor: keyword || "default", text: false };
  }
  return { cursor: "default", text: false };
})()`;
}
