/**
 * Page actions over an Electron `<webview>` guest.
 *
 * Adapted from dsh-sidebar-browser-agent (MIT), lib/client.js native input,
 * screenshot, observation and page command helpers; upload, download and drag
 * are deliberately omitted. The guest page stays the source of truth through
 * lib/browser-page-runtime.ts.
 */

import type { BrowserClip, BrowserCommandFields, BrowserLoadState, BrowserPageInfo, PageActionContext } from "./browser-protocol";
import {
  BROWSER_PAGE_HELP,
  MAX_BROWSER_BATCH_STEPS,
  MAX_EVAL_CHARS,
  MAX_SCREENSHOT_BASE64,
  isBrowserPageAction,
} from "./browser-protocol";
import { installBrowserRuntime } from "./browser-page-runtime";
import type { WebviewElement } from "./desktop-bridge";

export const PAGE_TIMEOUTS = { guest: 25_000, capture: 25_000, navigation: 20_000 } as const;
const OBSERVE_BUDGET_MS = 1_500;
const BATCH_BUDGET_MS = 300_000;
const MAX_SCREENSHOT_WIDTH = 1_400;
const MAX_TYPED_TEXT = 2_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(
        `${label} did not finish within ${Math.round(ms / 1000)}s; the page is unresponsive, so the command was abandoned. Reload the tab or wait for the page to settle, then retry.`,
      ));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function newClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `obs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function guestDocumentReady(): Promise<{ readyState: string; url: string }> {
  return new Promise((resolve) => {
    const report = () => resolve({ readyState: document.readyState, url: location.href });
    if (document.readyState !== "loading") {
      report();
      return;
    }
    const timer = setTimeout(report, 5000);
    document.addEventListener("DOMContentLoaded", () => {
      clearTimeout(timer);
      report();
    }, { once: true });
  });
}

function guestHasBrowserRuntime(): boolean {
  const host = globalThis as unknown as { __piWebBrowser?: { version?: number } };
  return host.__piWebBrowser !== undefined && host.__piWebBrowser !== null && host.__piWebBrowser.version === 1;
}

async function runInGuest(
  webview: WebviewElement,
  fn: () => unknown,
  arg?: unknown,
  userGesture = false,
  timeoutMs: number = PAGE_TIMEOUTS.guest,
): Promise<unknown> {
  const source = `(${fn.toString()})(${JSON.stringify(arg === undefined ? null : arg)})`;
  try {
    return await withTimeout(
      Promise.resolve().then(() => webview.executeJavaScript(source, userGesture)),
      timeoutMs,
      "The page script",
    );
  } catch (error) {
    if (messageOf(error).includes("did not finish within")) throw error;
    throw new Error(`The page context rejected the script: ${messageOf(error)}`);
  }
}

async function ensureGuestReady(webview: WebviewElement): Promise<void> {
  const deadline = Date.now() + 5_000;
  let lastError: unknown = new Error("dom-ready has not fired");
  while (Date.now() < deadline) {
    try {
      const state = recordOf(await runInGuest(webview, guestDocumentReady, undefined, false, Math.max(500, deadline - Date.now())));
      if (state.readyState !== "loading") return;
      throw new Error("The page is still parsing its document; retry in a moment.");
    } catch (error) {
      if (messageOf(error).includes("still parsing")) throw error;
      lastError = error;
    }
    await sleep(60);
  }
  throw new Error(`The native page guest is not ready: ${messageOf(lastError)}`);
}

/** Install the self-contained page runtime if the current guest document lacks it. */
export async function ensureBrowserRuntime(webview: WebviewElement): Promise<void> {
  const installed = await runInGuest(webview, guestHasBrowserRuntime).catch(() => false);
  if (installed === true) return;
  try {
    await runInGuest(webview, installBrowserRuntime);
  } catch (error) {
    throw new Error(`could not install the page runtime: ${messageOf(error)}`);
  }
}

async function runRuntime(
  webview: WebviewElement,
  method: string,
  arg?: unknown,
  timeoutMs: number = PAGE_TIMEOUTS.guest,
): Promise<Record<string, unknown>> {
  const source = `globalThis.__piWebBrowser.${method}(${JSON.stringify(arg === undefined ? null : arg)})`;
  try {
    const value = await withTimeout(
      Promise.resolve().then(() => webview.executeJavaScript(source, false)),
      timeoutMs,
      "The page script",
    );
    return recordOf(value);
  } catch (error) {
    if (messageOf(error).includes("did not finish within")) throw error;
    throw new Error(`The page context rejected the script: ${messageOf(error)}`);
  }
}

// ---------------------------------------------------------------------------
// Native input helpers
// ---------------------------------------------------------------------------

function nativePoint(webview: WebviewElement, point: { x: number; y: number }): { x: number; y: number } {
  let zoom = 1;
  try {
    if (typeof webview.getZoomFactor === "function") {
      const factor = Number(webview.getZoomFactor());
      if (Number.isFinite(factor) && factor > 0) zoom = factor;
    }
  } catch {
    /* keep 1 */
  }
  return { x: Math.max(0, Math.round(point.x * zoom)), y: Math.max(0, Math.round(point.y * zoom)) };
}

async function nativeClick(
  webview: WebviewElement,
  point: { x: number; y: number },
  options: { button: "left" | "right"; count: number },
): Promise<void> {
  const scaled = nativePoint(webview, point);
  if (typeof webview.focus === "function") webview.focus();
  webview.sendInputEvent({ type: "mouseMove", x: scaled.x, y: scaled.y });
  await sleep(30);
  for (let index = 1; index <= options.count; index += 1) {
    webview.sendInputEvent({ type: "mouseDown", x: scaled.x, y: scaled.y, button: options.button, clickCount: index });
    await sleep(20);
    webview.sendInputEvent({ type: "mouseUp", x: scaled.x, y: scaled.y, button: options.button, clickCount: index });
    if (index < options.count) await sleep(20);
  }
  await sleep(60);
}

async function nativeHover(webview: WebviewElement, point: { x: number; y: number }): Promise<void> {
  const scaled = nativePoint(webview, point);
  if (typeof webview.focus === "function") webview.focus();
  webview.sendInputEvent({ type: "mouseMove", x: scaled.x, y: scaled.y });
  await sleep(120);
}

const KEY_CODES: Record<string, string> = {
  enter: "Enter",
  return: "Enter",
  tab: "Tab",
  escape: "Escape",
  esc: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  pagedown: "PageDown",
  pageup: "PageUp",
  home: "Home",
  end: "End",
  space: "Space",
  minus: "Minus",
  equal: "Equal",
  comma: "Comma",
  period: "Period",
  slash: "Slash",
  semicolon: "Semicolon",
  quote: "Quote",
  bracketleft: "BracketLeft",
  bracketright: "BracketRight",
  backslash: "Backslash",
  backquote: "Backquote",
  capslock: "Capslock",
};
for (let index = 1; index <= 24; index += 1) KEY_CODES[`f${index}`] = `F${index}`;

const MODIFIER_TOKENS: Record<string, string> = {
  cmd: "meta", command: "meta", meta: "meta", win: "meta", super: "meta",
  ctrl: "control", control: "control",
  alt: "alt", option: "alt", opt: "alt",
  shift: "shift",
};

const SHIFTED_CODES: Record<string, string> = {
  "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9", ")": "0",
  _: "Minus", "+": "Equal", "{": "BracketLeft", "}": "BracketRight", "|": "Backslash", ":": "Semicolon",
  '"': "Quote", "<": "Comma", ">": "Period", "?": "Slash", "~": "Backquote",
};

interface ParsedKeyCombo {
  combo: string;
  modifiers: string[];
  keyCode: string;
  printable: boolean;
}

export function parseKeyCombo(combo: string): ParsedKeyCombo {
  const raw = String(combo ?? "").trim();
  if (raw === "") throw new Error('press needs a key combo such as "Enter", "Tab" or "Meta+A"');
  const parts = raw.split("+").map((part) => part.trim()).filter((part) => part !== "");
  if (parts.length === 0) throw new Error(`invalid key combo "${raw}"`);
  const modifiers = new Set<string>();
  let main = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    const modifier = MODIFIER_TOKENS[lower];
    if (modifier !== undefined) {
      modifiers.add(modifier);
      continue;
    }
    if (lower === "mod" || lower === "cmdorctrl" || lower === "metaorcontrol") {
      const mac = typeof navigator !== "undefined" && /mac|iphone|ipad/i.test(String(navigator.platform || navigator.userAgent || ""));
      modifiers.add(mac ? "meta" : "control");
      continue;
    }
    if (main !== "") throw new Error(`invalid key combo "${raw}": more than one non-modifier key`);
    main = part;
  }
  if (main === "") throw new Error(`invalid key combo "${raw}": missing the key itself`);
  const lower = main.toLowerCase();
  let keyCode = KEY_CODES[lower];
  let printable = false;
  if (keyCode === undefined) {
    if (main.length === 1) {
      if (SHIFTED_CODES[main] !== undefined) {
        keyCode = SHIFTED_CODES[main];
        modifiers.add("shift");
      } else if (/[a-z]/i.test(main)) {
        keyCode = main.toLowerCase();
        printable = true;
      } else if (/[0-9]/.test(main)) {
        keyCode = main;
        printable = true;
      } else {
        keyCode = SHIFTED_CODES[main] ?? main;
        printable = true;
      }
    } else if (/^f\d{1,2}$/i.test(main)) {
      keyCode = "F" + main.slice(1);
    } else {
      throw new Error(`unsupported key "${main}" in combo "${raw}"; use a single character, a key name such as Enter/Tab/Escape/ArrowLeft or F1-F24`);
    }
  } else if (main.length === 1 && /[0-9A-Za-z]/.test(main)) {
    printable = true;
  } else if (main === " ") {
    printable = true;
  }
  const modifierList = ["control", "shift", "alt", "meta"].filter((name) => modifiers.has(name));
  return {
    combo: `${modifierList.join("+")}${modifierList.length > 0 ? "+" : ""}${keyCode}`,
    modifiers: modifierList,
    keyCode,
    printable: printable && !modifiers.has("control") && !modifiers.has("meta") && !modifiers.has("alt"),
  };
}

async function sendKeyCombo(webview: WebviewElement, combo: string): Promise<ParsedKeyCombo> {
  const parsed = parseKeyCombo(combo);
  if (typeof webview.focus === "function") webview.focus();
  const base: { type: "keyDown"; keyCode: string; modifiers?: string[] } = { type: "keyDown", keyCode: parsed.keyCode };
  if (parsed.modifiers.length > 0) base.modifiers = parsed.modifiers;
  webview.sendInputEvent(base);
  if (parsed.printable) {
    webview.sendInputEvent({ type: "char", keyCode: parsed.keyCode });
  } else if (parsed.keyCode === "Enter") {
    webview.sendInputEvent({ type: "char", keyCode: "\r" });
  }
  const up: { type: "keyUp"; keyCode: string; modifiers?: string[] } = { type: "keyUp", keyCode: parsed.keyCode };
  if (parsed.modifiers.length > 0) up.modifiers = parsed.modifiers;
  webview.sendInputEvent(up);
  await sleep(60);
  return parsed;
}

async function sendTypedText(webview: WebviewElement, text: string): Promise<{ typed: number; truncated: boolean }> {
  const content = String(text ?? "");
  if (typeof webview.focus === "function") webview.focus();
  const typed = content.slice(0, MAX_TYPED_TEXT);
  for (const character of typed) {
    if (character === "\n" || character === "\r") {
      webview.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      webview.sendInputEvent({ type: "char", keyCode: "\r" });
      webview.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    } else if (character === "\t") {
      webview.sendInputEvent({ type: "keyDown", keyCode: "Tab" });
      webview.sendInputEvent({ type: "keyUp", keyCode: "Tab" });
    } else {
      const modifiers: string[] = [];
      let keyCode = character;
      if (character === " ") keyCode = "Space";
      else if (SHIFTED_CODES[character] !== undefined) {
        keyCode = SHIFTED_CODES[character];
        modifiers.push("shift");
      } else if (/[A-Z]/.test(character)) modifiers.push("shift");
      const down: { type: "keyDown"; keyCode: string; modifiers?: string[] } = { type: "keyDown", keyCode };
      if (modifiers.length > 0) down.modifiers = modifiers;
      webview.sendInputEvent(down);
      webview.sendInputEvent({ type: "char", keyCode: character });
      const up: { type: "keyUp"; keyCode: string; modifiers?: string[] } = { type: "keyUp", keyCode };
      if (modifiers.length > 0) up.modifiers = modifiers;
      webview.sendInputEvent(up);
    }
    await sleep(6);
  }
  await sleep(80);
  return { typed: typed.length, truncated: content.length > typed.length };
}

// ---------------------------------------------------------------------------
// Screenshot
// ---------------------------------------------------------------------------

interface ScreenshotResult {
  base64: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  clip?: BrowserClip;
  fullPage?: boolean;
  fullPageTruncated?: boolean;
}

export async function captureScreenshot(
  webview: WebviewElement,
  options: { clip?: BrowserClip; fullPage?: boolean } = {},
): Promise<ScreenshotResult> {
  if (typeof webview.capturePage !== "function") throw new Error("the native guest exposes no capturePage API");
  const fullPage = options.fullPage === true;
  if (fullPage && options.clip !== undefined && options.clip !== null) throw new Error("[bad-clip] fullPage and clip are mutually exclusive");
  let fullPageFill: { width: string; height: string; flex: string; minWidth: string; minHeight: string; maxWidth: string; maxHeight: string } | null = null;
  let fullPageTruncated = false;
  if (fullPage) {
    const info = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    const viewport = recordOf(info.viewport);
    const scroll = recordOf(info.scroll);
    const viewportWidth = numberField(viewport, "width") ?? 0;
    const scrollHeight = numberField(scroll, "height") ?? 0;
    if (!(viewportWidth > 0) || !(scrollHeight > 0)) throw new Error("the full-page height could not be measured");
    const rawZoom = typeof webview.getZoomFactor === "function" ? Number(webview.getZoomFactor()) : 1;
    const zoom = Number.isFinite(rawZoom) && rawZoom > 0 ? rawZoom : 1;
    const requestedHeight = Math.round(scrollHeight);
    const width = Math.max(320, Math.round(viewportWidth * zoom));
    const height = Math.min(Math.max(requestedHeight, 320), 20000);
    fullPageTruncated = requestedHeight > 20000;
    const style = webview.style;
    fullPageFill = {
      width: style.width,
      height: style.height,
      flex: style.flex,
      minWidth: style.minWidth,
      minHeight: style.minHeight,
      maxWidth: style.maxWidth,
      maxHeight: style.maxHeight,
    };
    style.width = `${width}px`;
    style.height = `${Math.round(height * zoom)}px`;
    style.flex = "0 0 auto";
    style.minWidth = "0";
    style.minHeight = "0";
    style.maxWidth = "none";
    style.maxHeight = "none";
    await sleep(200);
  }
  let clip: BrowserClip | undefined;
  if (options.clip !== undefined && options.clip !== null) {
    const raw = options.clip;
    const x = Number(raw.x);
    const y = Number(raw.y);
    const width = Number(raw.width);
    const height = Number(raw.height);
    if (![x, y, width, height].every((value) => Number.isFinite(value))) throw new Error("[bad-clip] clip needs finite x, y, width and height");
    if (width < 1 || height < 1) throw new Error("[bad-clip] clip width and height must be positive");
    clip = { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), width: Math.round(width), height: Math.round(height) };
  }
  try {
    let image;
    try {
      image = await withTimeout(
        Promise.resolve().then(() => (clip === undefined ? webview.capturePage() : webview.capturePage(clip))),
        PAGE_TIMEOUTS.capture,
        "The screenshot",
      );
    } catch (error) {
      if (messageOf(error).includes("did not finish within")) throw error;
      throw new Error(
        `The native page could not be captured (${messageOf(error)}). Chromium cannot capture a guest whose conversation is hidden; switch back to the calling conversation or focus its browser tab, then retry the screenshot.`,
      );
    }
    const size = image.getSize();
    let output = image;
    let width = size.width;
    const widths = [MAX_SCREENSHOT_WIDTH, 1200, 1000, 800];
    for (const candidate of widths) {
      if (width <= candidate) break;
      output = await Promise.resolve(image.resize({ width: candidate, quality: "good" }));
      width = output.getSize().width;
      const probe = output.toDataURL();
      if (probe.length - probe.indexOf(",") - 1 <= MAX_SCREENSHOT_BASE64) break;
    }
    let dataUrl = output.toDataURL();
    let base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    while (base64.length > MAX_SCREENSHOT_BASE64) {
      const nextWidth = Math.floor(width * 0.85);
      if (nextWidth < 320) break;
      output = await Promise.resolve(image.resize({ width: nextWidth, quality: "good" }));
      width = output.getSize().width;
      dataUrl = output.toDataURL();
      base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    }
    if (base64.length === 0) throw new Error("the native guest returned an empty screenshot");
    if (base64.length > MAX_SCREENSHOT_BASE64) throw new Error("the screenshot is too large to transfer; scroll or zoom out and retry");
    const finalSize = output.getSize();
    const result: ScreenshotResult = {
      base64,
      width: finalSize.width,
      height: finalSize.height,
      originalWidth: size.width,
      originalHeight: size.height,
    };
    if (clip !== undefined) result.clip = clip;
    if (fullPage) result.fullPage = true;
    if (fullPageTruncated) result.fullPageTruncated = true;
    return result;
  } finally {
    if (fullPageFill !== null) {
      const style = webview.style;
      style.width = fullPageFill.width;
      style.height = fullPageFill.height;
      style.flex = fullPageFill.flex;
      style.minWidth = fullPageFill.minWidth;
      style.minHeight = fullPageFill.minHeight;
      style.maxWidth = fullPageFill.maxWidth;
      style.maxHeight = fullPageFill.maxHeight;
    }
  }
}

// ---------------------------------------------------------------------------
// Navigation watch and observation
// ---------------------------------------------------------------------------

interface GuestNavigationEvent extends Event {
  url?: string;
  isMainFrame?: boolean;
  isInPlace?: boolean;
  errorCode?: number;
  errorDescription?: string;
}

export interface GuestNavigationWatch {
  started: Promise<void>;
  readonly seen: boolean;
  result(timeoutMs: number): Promise<Record<string, unknown>>;
  dispose(): void;
}

export function watchNavigation(webview: WebviewElement, waitUntil?: BrowserLoadState): GuestNavigationWatch {
  let signalStart: () => void = () => {};
  let signalReady: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    signalStart = resolve;
  });
  const events = new Map<string, EventListener>();
  let pendingUrl: string | undefined;
  let committedUrl: string | undefined;
  let navigationError: string | undefined;
  let crossDocument = false;
  let settled = false;

  const listen = (name: string, update: (event: GuestNavigationEvent) => void) => {
    const listener: EventListener = (event) => {
      const detail = event as GuestNavigationEvent;
      if (detail.isMainFrame === false) return;
      update(detail);
    };
    events.set(name, listener);
    webview.addEventListener(name, listener);
  };
  const start = (event: GuestNavigationEvent) => {
    if (event.isInPlace === true) return;
    crossDocument = true;
    pendingUrl = event.url;
    committedUrl = undefined;
    navigationError = undefined;
    settled = false;
    signalStart();
  };
  const commit = (event: GuestNavigationEvent) => {
    committedUrl = event.url;
    signalStart();
  };
  const markReady = () => {
    settled = true;
    signalReady?.();
  };

  listen("did-start-navigation", start);
  listen("did-redirect-navigation", start);
  listen("did-navigate", (event) => {
    crossDocument = true;
    settled = false;
    commit(event);
  });
  listen("did-navigate-in-page", (event) => {
    if (crossDocument && committedUrl === undefined) return;
    commit(event);
    if (!crossDocument) markReady();
  });
  listen("dom-ready", () => {
    if (committedUrl !== undefined && waitUntil !== "load") markReady();
  });
  listen("did-finish-load", () => {
    if (committedUrl !== undefined) markReady();
  });
  listen("did-fail-load", (event) => {
    navigationError = event.errorDescription || `navigation failed (${event.errorCode ?? "unknown"})`;
    signalStart();
    markReady();
  });

  return {
    started,
    get seen(): boolean {
      return Boolean(pendingUrl || committedUrl || navigationError);
    },
    async result(timeoutMs: number): Promise<Record<string, unknown>> {
      let expired = false;
      const timer = setTimeout(() => {
        expired = true;
        signalReady?.();
      }, timeoutMs);
      while (!settled && !expired) {
        await new Promise<void>((resolve) => {
          signalReady = resolve;
        });
      }
      clearTimeout(timer);
      signalReady = undefined;
      if (navigationError !== undefined) return { navigationError };
      if (!settled || committedUrl === undefined) {
        return { navigating: true, pendingUrl: committedUrl ?? pendingUrl };
      }
      return { navigated: true, url: committedUrl, title: webview.getTitle(), settled: true };
    },
    dispose(): void {
      for (const [name, listener] of events) webview.removeEventListener(name, listener);
      events.clear();
    },
  };
}

async function withObservation(
  webview: WebviewElement,
  context: PageActionContext,
  perform: () => Promise<Record<string, unknown>>,
): Promise<{ value: Record<string, unknown>; observed: Record<string, unknown> }> {
  const beforeTabs = context.tabList?.().map((tab) => tab.tabId) ?? [];
  const observationId = newClientId();
  try {
    await runRuntime(webview, "observeStart", observationId);
  } catch {
    /* best effort baseline */
  }
  const navigation = watchNavigation(webview);
  let value: Record<string, unknown> = {};
  let nativeObservation: Record<string, unknown> | undefined;
  let raw: Record<string, unknown> | null = null;
  try {
    value = await perform();
  } finally {
    try {
      const finish = runRuntime(webview, "observeFinish", observationId, OBSERVE_BUDGET_MS).catch(() => null);
      raw = await Promise.race([finish, navigation.started.then(() => null)]);
      if (navigation.seen) nativeObservation = await navigation.result(OBSERVE_BUDGET_MS);
    } finally {
      navigation.dispose();
    }
  }
  const newTabs = (context.tabList?.() ?? [])
    .filter((tab) => !beforeTabs.includes(tab.tabId))
    .map((tab) => ({ tabId: tab.tabId, url: tab.url, title: tab.title }));
  const observed: Record<string, unknown> = {};
  if (nativeObservation !== undefined) {
    Object.assign(observed, nativeObservation, { status: "complete", changed: true });
  } else if (raw !== null && raw.available === true) {
    if (typeof raw.url === "string") observed.url = raw.url;
    if (typeof raw.title === "string") observed.title = raw.title;
    if (raw.urlChanged === true) observed.urlChanged = true;
    if (raw.titleChanged === true) observed.titleChanged = true;
    if (raw.scrollChanged === true) observed.scrollChanged = true;
    if (raw.mutations !== undefined) observed.mutations = raw.mutations;
    if (raw.focus !== undefined && raw.focus !== null) observed.focus = raw.focus;
    if (Array.isArray(raw.dialogs) && raw.dialogs.length > 0) observed.dialogs = raw.dialogs;
    const partial = raw.partial === true;
    observed.status = partial ? "partial" : "complete";
    if (partial) {
      if (Array.isArray(raw.missing) && raw.missing.length > 0) observed.missing = raw.missing;
    } else {
      observed.changed = raw.changed === true;
    }
  } else {
    observed.status = "unavailable";
  }
  if (newTabs.length > 0) {
    observed.newTabs = newTabs;
    observed.changed = true;
  }
  return { value, observed };
}

function geometryFacts(info: Record<string, unknown>): Record<string, unknown> {
  const viewport = recordOf(info.viewport);
  const scroll = recordOf(info.scroll);
  const facts: Record<string, unknown> = {};
  if (typeof info.url === "string") facts.url = info.url;
  if (typeof info.title === "string") facts.title = info.title;
  if (typeof scroll.x === "number") facts.scrollX = scroll.x;
  if (typeof scroll.y === "number") facts.scrollY = scroll.y;
  if (typeof scroll.height === "number") facts.scrollHeight = scroll.height;
  if (typeof viewport.width === "number") facts.viewportWidth = viewport.width;
  if (typeof viewport.height === "number") facts.viewportHeight = viewport.height;
  return facts;
}

// ---------------------------------------------------------------------------
// Target resolution
// ---------------------------------------------------------------------------

function targetFailureMessage(resolved: Record<string, unknown>): string {
  const base = typeof resolved.error === "string" ? resolved.error : "the target could not be resolved";
  const candidates = Array.isArray(resolved.candidates) ? resolved.candidates : [];
  if (candidates.length === 0) return base;
  const parts = candidates.map((candidate) => {
    const entry = recordOf(candidate);
    const bits: string[] = [];
    if (typeof entry.ref === "string") bits.push(entry.ref);
    if (typeof entry.tag === "string") bits.push(`<${entry.tag}>`);
    if (typeof entry.label === "string" && entry.label !== "") bits.push(JSON.stringify(entry.label.slice(0, 80)));
    return bits.join(" ");
  });
  return `${base}; candidates: ${parts.join(" | ")}`;
}

function hasExplicitTarget(command: BrowserCommandFields): boolean {
  return (typeof command.ref === "string" && command.ref !== "")
    || (typeof command.selector === "string" && command.selector !== "")
    || (typeof command.contains === "string" && command.contains !== "")
    || (typeof command.x === "number" && typeof command.y === "number");
}

async function resolvePageTarget(
  webview: WebviewElement,
  command: BrowserCommandFields,
  options: { scroll?: boolean; allowZeroBox?: boolean } = {},
): Promise<Record<string, unknown>> {
  const arg: Record<string, unknown> = {};
  if (typeof command.ref === "string" && command.ref !== "") arg.ref = command.ref;
  if (typeof command.selector === "string" && command.selector !== "") arg.selector = command.selector;
  if (typeof command.contains === "string" && command.contains !== "") arg.contains = command.contains;
  if (typeof command.index === "number") arg.index = command.index;
  if (typeof command.x === "number" && typeof command.y === "number") {
    arg.x = command.x;
    arg.y = command.y;
  }
  if (options.scroll === false) arg.scroll = false;
  if (options.allowZeroBox === true) arg.allowZeroBox = true;
  const resolved = await runRuntime(webview, "resolveTarget", arg);
  if (resolved.ok !== true) throw new Error(targetFailureMessage(resolved));
  return resolved;
}

function targetMeta(command: BrowserCommandFields, target: Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    tag: typeof target.tag === "string" ? target.tag : "",
    selector: typeof target.selector === "string" ? target.selector : "",
  };
  if (typeof command.ref === "string" && command.ref !== "") meta.ref = command.ref;
  const label = stringField(target, "label");
  if (label !== undefined && label !== "") meta.label = label;
  const x = numberField(target, "x");
  if (x !== undefined) meta.x = x;
  const y = numberField(target, "y");
  if (y !== undefined) meta.y = y;
  if (target.frame === true) meta.frame = true;
  if (target.shadow === true) meta.shadow = true;
  return meta;
}

function targetSelector(target: Record<string, unknown>): string {
  const selector = stringField(target, "selector");
  if (selector === undefined || selector === "") throw new Error("the target resolved without a selector");
  return selector;
}

// ---------------------------------------------------------------------------
// Page action dispatch
// ---------------------------------------------------------------------------

const ELEMENT_READ_MODES = new Set(["text", "html", "interactive", "attrs", "state", "box"]);

export async function executePageAction(
  webview: WebviewElement,
  command: BrowserCommandFields,
  context: PageActionContext,
): Promise<Record<string, unknown>> {
  const action = command.action;
  if (!isBrowserPageAction(action)) throw new Error(`[bad-action] unknown page action "${String(action)}"`);
  const base: Record<string, unknown> = {
    action,
    sessionId: command.sessionId,
    ...(command.tabId === undefined ? {} : { tabId: command.tabId }),
    view: context.view,
  };
  if (action === "help") return { ...base, help: BROWSER_PAGE_HELP };

  if (action === "batch") {
    const steps = Array.isArray(command.batch) ? command.batch : [];
    if (steps.length === 0) throw new Error("[bad-batch] batch needs a non-empty steps array");
    if (steps.length > MAX_BROWSER_BATCH_STEPS) throw new Error(`[bad-batch] batch accepts at most ${MAX_BROWSER_BATCH_STEPS} steps`);
    const results: Array<Record<string, unknown>> = [];
    const batchStarted = Date.now();
    for (const step of steps) {
      if (Date.now() - batchStarted > BATCH_BUDGET_MS) {
        results.push({ action: "?", ok: false, error: "[batch-timeout] the batch exceeded its 300 s budget" });
        break;
      }
      if (typeof step !== "object" || step === null || typeof step.action !== "string") {
        results.push({ action: "?", ok: false, error: "[bad-batch] every step needs an action string" });
        break;
      }
      if (step.action === "batch") throw new Error("[bad-batch] batch cannot be nested");
      if (step.action === "screenshot") throw new Error("[bad-batch] screenshot cannot run inside batch; call it as a top-level action");
      const stepCommand: BrowserCommandFields = {
        ...command,
        ...step,
        action: step.action,
        sessionId: command.sessionId,
        ...(command.tabId === undefined ? {} : { tabId: command.tabId }),
        batch: undefined,
      };
      try {
        const value = await executePageAction(webview, stepCommand, context);
        results.push({ action: step.action, ok: true, value });
      } catch (error) {
        results.push({ action: step.action, ok: false, error: messageOf(error) });
        if (step.optional !== true) break;
      }
    }
    return {
      ...base,
      steps: results,
      allOk: results.every((entry) => entry.ok === true),
      ...(results.length < steps.length ? { stoppedAt: results.length } : {}),
    };
  }

  await ensureGuestReady(webview);
  await ensureBrowserRuntime(webview);
  await runRuntime(webview, "dialogs", context.dialogPolicy ?? {}).catch(() => null);

  if (action === "snapshot") {
    const info = await runRuntime(webview, "snapshot", {
      ...(typeof command.maxElements === "number" ? { maxElements: command.maxElements } : {}),
      ...(typeof command.maxNodes === "number" ? { maxNodes: command.maxNodes } : {}),
      ...(typeof command.maxChars === "number" ? { maxChars: command.maxChars } : {}),
      ...(command.includeHidden === true ? { includeHidden: true } : {}),
      ...(command.interactiveOnly === true ? { interactiveOnly: true } : {}),
      ...(typeof command.scope === "string" && command.scope !== "" ? { scope: command.scope } : {}),
    });
    if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not snapshot the page");
    const facts = { ...info };
    delete facts.ok;
    return { ...base, ...facts };
  }

  if (action === "read") {
    const mode = command.mode ?? "text";
    if (hasExplicitTarget(command) && ELEMENT_READ_MODES.has(mode)) {
      const target = await resolvePageTarget(webview, command, { scroll: false, allowZeroBox: true });
      const info = await runRuntime(webview, "readElement", {
        selector: targetSelector(target),
        mode,
        ...(typeof command.maxChars === "number" ? { maxChars: command.maxChars } : {}),
      });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not read the element");
      const facts = { ...info };
      delete facts.ok;
      delete facts.selector;
      return {
        ...base,
        mode,
        target: targetMeta(command, target),
        ...facts,
      };
    }
    if (mode === "interactive") {
      const info = await runRuntime(webview, "readInteractive", {
        ...(typeof command.maxElements === "number" ? { maxElements: command.maxElements } : {}),
      });
      const facts = { ...info };
      delete facts.ok;
      return { ...base, mode, ...facts };
    }
    if (mode === "html") {
      const info = await runRuntime(webview, "readHtml", {
        ...(typeof command.selector === "string" && command.selector !== "" ? { selector: command.selector } : {}),
        ...(typeof command.maxChars === "number" ? { maxChars: command.maxChars } : {}),
      });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not read page HTML");
      const facts = { ...info };
      delete facts.ok;
      return { ...base, mode, ...facts };
    }
    if (mode !== "text") {
      throw new Error(`[bad-mode] page-level read supports text, interactive and html; "${mode}" needs a ref or selector`);
    }
    const info = await runRuntime(webview, "readText", {
      ...(typeof command.selector === "string" && command.selector !== "" ? { selector: command.selector } : {}),
      ...(typeof command.maxChars === "number" ? { maxChars: command.maxChars } : {}),
    });
    if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not read page text");
    const facts = { ...info };
    delete facts.ok;
    return { ...base, mode: "text", ...facts };
  }

  if (action === "click" || action === "dblclick" || action === "rightClick" || action === "hover") {
    const target = await resolvePageTarget(webview, command);
    const { observed } = await withObservation(webview, context, async () => {
      if (action === "hover") {
        await nativeHover(webview, { x: numberField(target, "x") ?? 0, y: numberField(target, "y") ?? 0 });
        return {};
      }
      const button = action === "rightClick" ? "right" : "left";
      const count = action === "dblclick" ? 2 : 1;
      await nativeClick(webview, { x: numberField(target, "x") ?? 0, y: numberField(target, "y") ?? 0 }, { button, count });
      return {};
    });
    const value: Record<string, unknown> = {
      ...base,
      target: targetMeta(command, target),
      observed,
    };
    if (typeof observed.url === "string") value.url = observed.url;
    if (typeof observed.title === "string") value.title = observed.title;
    return value;
  }

  if (action === "focus" || action === "clear") {
    const target = await resolvePageTarget(webview, command);
    const selector = targetSelector(target);
    const { observed } = await withObservation(webview, context, async () => {
      const info = await runRuntime(webview, action === "focus" ? "focusElement" : "clearElement", { selector });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : `could not ${action} the target`);
      return {};
    });
    return { ...base, target: targetMeta(command, target), observed };
  }

  if (action === "type") {
    const inputMode = command.inputMode === "keyboard" ? "keyboard" : "fill";
    const text = typeof command.text === "string" ? command.text : "";
    const clear = command.clear !== false;
    const submit = command.submit === true;
    let target: Record<string, unknown> | null = null;
    if (hasExplicitTarget(command)) target = await resolvePageTarget(webview, command);
    const { observed, value: typedFacts } = await withObservation(webview, context, async () => {
      if (inputMode === "keyboard") {
        if (target !== null) {
          const focused = await runRuntime(webview, "focusElement", { selector: targetSelector(target) });
          if (focused.ok !== true) throw new Error(typeof focused.error === "string" ? focused.error : "could not focus the typing target");
          if (clear) {
            await sendKeyCombo(webview, "Mod+A");
            await runRuntime(webview, "selectAll").catch(() => null);
            await sendKeyCombo(webview, "Backspace");
          }
        }
        const typed = await sendTypedText(webview, text);
        if (submit) await sendKeyCombo(webview, "Enter");
        return { typed: typed.typed, truncated: typed.truncated };
      }
      const info = await runRuntime(webview, "focusAndType", {
        ...(target !== null ? { selector: targetSelector(target) } : {}),
        text,
        clear,
      });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not type into the page");
      if (submit) await sendKeyCombo(webview, "Enter");
      return { typed: text.length, truncated: false };
    });
    const value: Record<string, unknown> = {
      ...base,
      inputMode,
      ...(target === null ? {} : { target: targetMeta(command, target) }),
      typed: typeof typedFacts.typed === "number" ? typedFacts.typed : 0,
      truncated: typedFacts.truncated === true,
      submitted: submit,
      observed,
    };
    return value;
  }

  if (action === "press") {
    const comboList = Array.isArray(command.keys) && command.keys.length > 0
      ? command.keys.map((entry) => String(entry))
      : [String(command.key ?? "")];
    if (hasExplicitTarget(command)) {
      const target = await resolvePageTarget(webview, command);
      const focused = await runRuntime(webview, "focusElement", { selector: targetSelector(target) });
      if (focused.ok !== true) throw new Error(typeof focused.error === "string" ? focused.error : "could not focus the press target");
    }
    const isSelectAll = (combo: string): boolean => {
      try {
        const parsed = parseKeyCombo(combo);
        return parsed.keyCode.toLowerCase() === "a" && parsed.modifiers.some((modifier) => modifier === "meta" || modifier === "control");
      } catch {
        return false;
      }
    };
    const { observed, value: pressFacts } = await withObservation(webview, context, async () => {
      let selection: Record<string, unknown> | null = null;
      for (const combo of comboList) {
        await sendKeyCombo(webview, combo);
        if (isSelectAll(combo)) selection = await runRuntime(webview, "selectAll").catch(() => null);
      }
      return selection === null ? {} : { selection };
    });
    const value: Record<string, unknown> = {
      ...base,
      key: comboList.length === 1 ? comboList[0] : comboList.join(", "),
      combos: comboList,
      observed,
    };
    if (pressFacts.selection !== undefined && pressFacts.selection !== null) value.selection = pressFacts.selection;
    return value;
  }

  if (action === "selectOption") {
    const target = await resolvePageTarget(webview, command);
    const selector = targetSelector(target);
    const { observed, value: selectFacts } = await withObservation(webview, context, async () => {
      const info = await runRuntime(webview, "selectOption", {
        selector,
        ...(typeof command.value === "string" ? { value: command.value } : {}),
        ...(typeof command.label === "string" ? { label: command.label } : {}),
        ...(typeof command.optionIndex === "number" ? { index: command.optionIndex } : {}),
      });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not select the option");
      return { value: info.value, label: info.label };
    });
    return { ...base, target: targetMeta(command, target), ...selectFacts, observed };
  }

  if (action === "check" || action === "uncheck") {
    const target = await resolvePageTarget(webview, command);
    const { observed, value: checkedFacts } = await withObservation(webview, context, async () => {
      const info = await runRuntime(webview, "setChecked", {
        selector: targetSelector(target),
        checked: action === "check",
      });
      if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not change the checked state");
      return { checked: info.checked === true };
    });
    return { ...base, target: targetMeta(command, target), checked: checkedFacts.checked === true, observed };
  }

  if (action === "scroll") {
    if (hasExplicitTarget(command)) {
      const target = await resolvePageTarget(webview, command);
      const info = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
      return {
        ...base,
        target: targetMeta(command, target),
        ...geometryFacts(info),
      };
    }
    const info = await runRuntime(webview, "scroll", {
      ...(typeof command.dx === "number" ? { dx: command.dx } : {}),
      ...(typeof command.dy === "number" ? { dy: command.dy } : {}),
    });
    if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "could not scroll the page");
    const facts = { ...info };
    delete facts.ok;
    return { ...base, ...facts };
  }

  if (action === "scrollIntoView") {
    const target = await resolvePageTarget(webview, command);
    const info = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    return {
      ...base,
      target: targetMeta(command, target),
      ...geometryFacts(info),
    };
  }

  if (action === "wait") {
    const info = await runRuntime(webview, "wait", {
      ...(typeof command.selector === "string" && command.selector !== "" ? { selector: command.selector } : {}),
      ...(typeof command.contains === "string" && command.contains !== "" ? { contains: command.contains } : {}),
      ...(typeof command.timeoutMs === "number" ? { timeoutMs: command.timeoutMs } : {}),
    });
    if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "wait failed");
    const page = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    return {
      ...base,
      url: typeof page.url === "string" ? page.url : "",
      title: typeof page.title === "string" ? page.title : "",
      matched: info.matched === true,
      waitedMs: typeof info.waitedMs === "number" ? info.waitedMs : 0,
      ...(typeof command.selector === "string" && command.selector !== "" ? { selector: command.selector } : {}),
      ...(typeof command.contains === "string" && command.contains !== "" ? { contains: command.contains } : {}),
    };
  }

  if (action === "waitForSelector" || action === "waitForLoadState" || action === "waitForURL" || action === "waitForNavigation") {
    let info: Record<string, unknown>;
    if (action === "waitForSelector") {
      info = await runRuntime(webview, "waitForSelector", {
        selector: command.selector,
        state: command.state ?? "visible",
        ...(typeof command.timeoutMs === "number" ? { timeoutMs: command.timeoutMs } : {}),
      });
    } else if (action === "waitForLoadState") {
      info = await runRuntime(webview, "waitForLoadState", {
        state: command.loadState ?? "load",
        ...(typeof command.timeoutMs === "number" ? { timeoutMs: command.timeoutMs } : {}),
      });
    } else if (action === "waitForURL") {
      info = await runRuntime(webview, "waitForURL", {
        url: command.url,
        match: command.match ?? "contains",
        ...(typeof command.timeoutMs === "number" ? { timeoutMs: command.timeoutMs } : {}),
      });
    } else {
      info = await runRuntime(webview, "waitForNavigation", {
        ...(typeof command.timeoutMs === "number" ? { timeoutMs: command.timeoutMs } : {}),
      });
    }
    if (info.ok !== true) throw new Error(typeof info.error === "string" ? info.error : "wait failed");
    const page = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    const facts = { ...info };
    delete facts.ok;
    return {
      ...base,
      url: typeof facts.url === "string" ? facts.url : (typeof page.url === "string" ? page.url : ""),
      title: typeof facts.title === "string" ? facts.title : (typeof page.title === "string" ? page.title : ""),
      ...facts,
    };
  }

  if (action === "eval") {
    const code = typeof command.code === "string" ? command.code : "";
    if (code.trim() === "") throw new Error("eval needs a non-empty JavaScript code string");
    let raw: unknown;
    try {
      raw = await withTimeout(
        Promise.resolve().then(() => webview.executeJavaScript(code, true)),
        PAGE_TIMEOUTS.guest,
        "The page script",
      );
    } catch (error) {
      if (messageOf(error).includes("did not finish within")) throw error;
      throw new Error(`guest JavaScript failed: ${messageOf(error)}`);
    }
    let text: string;
    try {
      const serialized = JSON.stringify(raw);
      text = serialized === undefined ? String(raw) : serialized;
    } catch {
      text = String(raw);
    }
    const truncated = text.length > MAX_EVAL_CHARS;
    const info = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    const readLike = /querySelector|querySelectorAll|innerText|textContent|outerHTML|innerHTML|getAttribute|document\.body|document\.title|\.value\b/.test(code);
    return {
      ...base,
      url: typeof info.url === "string" ? info.url : "",
      title: typeof info.title === "string" ? info.title : "",
      result: truncated ? `${text.slice(0, MAX_EVAL_CHARS)} [truncated]` : text,
      truncated,
      ...(readLike
        ? { note: "eval is for page-side computation. Use snapshot/read (text, interactive, attrs, state, box) to inspect page state instead." }
        : {}),
    };
  }

  if (action === "screenshot") {
    if (!context.view.mounted || !context.view.expanded || !context.view.active) {
      throw new Error("[offscreen] screenshots need the calling conversation on screen with its browser tab focused and the right panel open; switch to it and retry");
    }
    const shot = await captureScreenshot(webview, {
      ...(command.clip !== undefined ? { clip: command.clip } : {}),
      ...(command.fullPage === true ? { fullPage: true } : {}),
    });
    const info = recordOf(await runRuntime(webview, "pageInfo").catch(() => null));
    return {
      ...base,
      url: typeof info.url === "string" ? info.url : "",
      title: typeof info.title === "string" ? info.title : "",
      width: shot.width,
      height: shot.height,
      mediaType: "image/png",
      base64: shot.base64,
      ...(shot.clip === undefined ? {} : { clip: shot.clip }),
      ...(shot.fullPage === true ? { fullPage: true } : {}),
      ...(shot.fullPageTruncated === true ? { fullPageTruncated: true } : {}),
    };
  }

  if (action === "dialog") {
    const info = await runRuntime(webview, "dialogs", {
      ...(typeof command.policy === "string" ? { policy: command.policy } : {}),
      ...(typeof command.text === "string" ? { text: command.text } : {}),
      ...(command.clear === true ? { clear: true } : {}),
    });
    if (info.ok !== true) throw new Error("[dialog-failed] could not read the dialog bridge");
    const policy = typeof info.policy === "string" ? info.policy : "dismiss";
    const text = typeof info.text === "string" ? info.text : "";
    if (policy === "dismiss" || policy === "accept" || policy === "answer") {
      context.onDialogPolicy?.({ policy, text });
    }
    return {
      ...base,
      policy,
      text,
      dialogs: Array.isArray(info.entries) ? info.entries : [],
      count: typeof info.count === "number" ? info.count : 0,
    };
  }

  throw new Error(`[bad-action] unknown page action "${String(action)}"`);
}

/** Page geometry for the `viewport` action and tests; null when the guest is not ready. */
export async function readPageInfo(webview: WebviewElement): Promise<BrowserPageInfo | null> {
  try {
    await ensureGuestReady(webview);
    await ensureBrowserRuntime(webview);
    const info = await runRuntime(webview, "pageInfo");
    const url = stringField(info, "url");
    const title = stringField(info, "title");
    const frameWidth = numberField(recordOf(info.viewport), "width");
    const frameHeight = numberField(recordOf(info.viewport), "height");
    const scrollX = numberField(recordOf(info.scroll), "x");
    const scrollY = numberField(recordOf(info.scroll), "y");
    const scrollHeight = numberField(recordOf(info.scroll), "height");
    if (url === undefined || title === undefined || frameWidth === undefined || frameHeight === undefined
      || scrollX === undefined || scrollY === undefined || scrollHeight === undefined) return null;
    const readyState = stringField(info, "readyState");
    const dpr = numberField(info, "devicePixelRatio");
    return {
      url,
      title,
      ...(readyState === undefined ? {} : { readyState }),
      viewport: { width: frameWidth, height: frameHeight },
      scroll: { x: scrollX, y: scrollY, height: scrollHeight },
      ...(dpr === undefined ? {} : { devicePixelRatio: dpr }),
    };
  } catch {
    return null;
  }
}

