/** Pure sidebar browser tab records and patches. Client and Node test safe. */

import type { BrowserMark } from "./browser-protocol";
import { browserTitleForUrl } from "./browser-url";

export interface BrowserTabRecord {
  id: string;
  sessionId: string;
  workspace: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
  frame: { width: number; height: number } | null;
  error?: string;
  mark?: BrowserMark;
}

export interface BrowserTabPatch {
  url?: string;
  title?: string;
  loading?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  zoom?: number;
  frame?: { width: number; height: number } | null;
  /** `null` clears a load error; absent leaves it unchanged. */
  error?: string | null;
  /** `null` clears the tab mark; absent leaves it unchanged. */
  mark?: BrowserMark | null;
}

/** `browser:<32 lowercase hex>`, distinct from file and terminal tab ids. */
export function newBrowserTabId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `browser:${hex}`;
}

export function createBrowserTabRecord(input: {
  sessionId: string;
  workspace: string;
  url?: string;
  title?: string;
}): BrowserTabRecord {
  const url = input.url ?? "";
  const title = input.title ?? browserTitleForUrl(url);
  return {
    id: newBrowserTabId(),
    sessionId: input.sessionId,
    workspace: input.workspace,
    url,
    title,
    loading: url !== "",
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    frame: null,
  };
}

export function browserTabLabel(tab: Pick<BrowserTabRecord, "url" | "title">, newTabLabel = "New tab"): string {
  const title = tab.title.trim();
  if (title !== "") return title;
  const hostname = browserTitleForUrl(tab.url);
  return hostname !== "" ? hostname : newTabLabel;
}

export function applyBrowserTabPatch(tab: BrowserTabRecord, patch: BrowserTabPatch): BrowserTabRecord {
  let next: BrowserTabRecord | null = null;
  const mutable = () => {
    if (next === null) next = { ...tab };
    return next;
  };
  if (patch.url !== undefined && patch.url !== tab.url) mutable().url = patch.url;
  if (patch.title !== undefined && patch.title !== tab.title) mutable().title = patch.title;
  if (patch.loading !== undefined && patch.loading !== tab.loading) mutable().loading = patch.loading;
  if (patch.canGoBack !== undefined && patch.canGoBack !== tab.canGoBack) mutable().canGoBack = patch.canGoBack;
  if (patch.canGoForward !== undefined && patch.canGoForward !== tab.canGoForward) mutable().canGoForward = patch.canGoForward;
  if (patch.zoom !== undefined && patch.zoom !== tab.zoom) mutable().zoom = patch.zoom;
  if (patch.frame !== undefined && !sameFrame(patch.frame, tab.frame)) mutable().frame = patch.frame;
  if (patch.error !== undefined) {
    const error = patch.error === null || patch.error === "" ? undefined : patch.error;
    if (error !== tab.error) {
      const target = mutable();
      if (error === undefined) delete target.error;
      else target.error = error;
    }
  }
  if (patch.mark !== undefined) {
    const mark = patch.mark === null ? undefined : patch.mark;
    if (mark !== tab.mark) {
      const target = mutable();
      if (mark === undefined) delete target.mark;
      else target.mark = mark;
    }
  }
  return next ?? tab;
}

function sameFrame(
  left: { width: number; height: number } | null,
  right: { width: number; height: number } | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return left.width === right.width && left.height === right.height;
}

export function closeBrowserTabsForSession(tabs: BrowserTabRecord[], sessionId: string): BrowserTabRecord[] {
  const next = tabs.filter((tab) => tab.sessionId !== sessionId);
  return next.length === tabs.length ? tabs : next;
}
