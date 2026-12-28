/** Shared protocol for the server-side CDP browser carrier (client and Node safe). */

import { isRecord } from "./is-record";
import {
  BROWSER_DIALOG_POLICIES,
  isBrowserTabId,
  parseBrowserCommandFields,
  type BrowserCommandFields,
  type BrowserDialogPolicyState,
  type BrowserViewFacts,
} from "./browser-protocol";

export const MAX_CDP_DIMENSION = 4096;
export const MIN_CDP_DIMENSION = 100;
export const MIN_CDP_PIXEL_RATIO = 1;
export const MAX_CDP_PIXEL_RATIO = 4;
export const MAX_CDP_TEXT_LENGTH = 10_000;
export const MAX_CDP_KEY_LENGTH = 64;
export const MAX_CDP_URL_LENGTH = 16 * 1024;

export interface CdpCapabilities {
  available: boolean;
  browser?: string;
  reason?: string;
}

export interface CdpPageFacts {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoom: number;
}

export interface CdpViewportSize {
  width: number;
  height: number;
}

export interface CdpScreencastFrameMetadata {
  deviceWidth?: number;
  deviceHeight?: number;
  pageScaleFactor?: number;
  offsetTop?: number;
  scrollOffsetX?: number;
  scrollOffsetY?: number;
  timestamp?: number;
}

export type CdpStreamMessage =
  | { type: "frame"; data: string; metadata: CdpScreencastFrameMetadata }
  | { type: "state"; facts: CdpPageFacts; viewport: CdpViewportSize; error: string | null }
  | { type: "popup"; url: string }
  | { type: "error"; error: string };

export interface CdpMouseEventInput {
  kind: "mouse";
  type: "click" | "down" | "up" | "move";
  x: number;
  y: number;
  button: "none" | "left" | "middle" | "right";
  buttons: number;
  clickCount: number;
  modifiers: number;
}

export interface CdpWheelEventInput {
  kind: "wheel";
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  modifiers: number;
}

export interface CdpKeyEventInput {
  kind: "key";
  type: "press" | "down" | "up";
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  modifiers: number;
  autoRepeat?: boolean;
}

export interface CdpTextEventInput {
  kind: "text";
  text: string;
}

export type CdpInputEvent = CdpMouseEventInput | CdpWheelEventInput | CdpKeyEventInput | CdpTextEventInput;

export interface CdpPageActionContext {
  view: BrowserViewFacts;
  dialogPolicy?: BrowserDialogPolicyState;
}

export type CdpRequest =
  | { type: "ensure"; tabId: string; url?: string; width?: number; height?: number; devicePixelRatio?: number }
  | { type: "release"; tabId: string }
  | { type: "navigate"; tabId: string; url: string }
  | { type: "reload"; tabId: string }
  | { type: "back"; tabId: string }
  | { type: "forward"; tabId: string }
  | { type: "zoom"; tabId: string; zoomFactor?: number }
  | { type: "viewport"; tabId: string; width?: number; height?: number; reset?: boolean }
  | { type: "layout"; tabId: string; width: number; height: number; devicePixelRatio?: number }
  | { type: "facts"; tabId: string }
  | { type: "pageInfo"; tabId: string }
  | { type: "pageAction"; tabId: string; command: BrowserCommandFields; context: CdpPageActionContext }
  | { type: "input"; tabId: string; event: CdpInputEvent };

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function boundedDimension(value: unknown, name: string): ParseResult<number> {
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, error: `${name} must be a finite number` };
  const rounded = Math.round(value);
  if (rounded < MIN_CDP_DIMENSION || rounded > MAX_CDP_DIMENSION) {
    return { ok: false, error: `${name} must be between ${MIN_CDP_DIMENSION} and ${MAX_CDP_DIMENSION}` };
  }
  return { ok: true, value: rounded };
}

function boundedPixelRatio(value: unknown): ParseResult<number> {
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, error: "devicePixelRatio must be a finite number" };
  const rounded = Math.round(value * 100) / 100;
  if (rounded < MIN_CDP_PIXEL_RATIO || rounded > MAX_CDP_PIXEL_RATIO) {
    return { ok: false, error: `devicePixelRatio must be between ${MIN_CDP_PIXEL_RATIO} and ${MAX_CDP_PIXEL_RATIO}` };
  }
  return { ok: true, value: rounded };
}

function boundedCoord(value: unknown, name: string): ParseResult<number> {
  if (typeof value !== "number" || !Number.isFinite(value)) return { ok: false, error: `${name} must be a finite number` };
  if (Math.abs(value) > 100_000) return { ok: false, error: `${name} is out of range` };
  return { ok: true, value };
}

function boundedModifiers(value: unknown): ParseResult<number> {
  if (value === undefined || value === null) return { ok: true, value: 0 };
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 15) {
    return { ok: false, error: "modifiers must be an integer between 0 and 15" };
  }
  return { ok: true, value };
}

function boundedUrl(value: unknown, name: string): ParseResult<string> {
  if (typeof value !== "string" || value.trim() === "") return { ok: false, error: `${name} is required` };
  if (value.length > MAX_CDP_URL_LENGTH) return { ok: false, error: `${name} is too long` };
  return { ok: true, value: value.trim() };
}

export function parseCdpInputEvent(raw: unknown): ParseResult<CdpInputEvent> {
  if (!isRecord(raw)) return { ok: false, error: "input event must be an object" };
  const kind = raw.kind;
  if (kind === "mouse") {
    const type = raw.type;
    if (type !== "click" && type !== "down" && type !== "up" && type !== "move") {
      return { ok: false, error: "mouse.type must be click, down, up or move" };
    }
    const button = raw.button ?? "left";
    if (button !== "none" && button !== "left" && button !== "middle" && button !== "right") {
      return { ok: false, error: "mouse.button must be none, left, middle or right" };
    }
    const x = boundedCoord(raw.x, "mouse.x");
    const y = boundedCoord(raw.y, "mouse.y");
    if (!x.ok) return x;
    if (!y.ok) return y;
    const modifiers = boundedModifiers(raw.modifiers);
    if (!modifiers.ok) return modifiers;
    const rawButtons = raw.buttons ?? 0;
    if (typeof rawButtons !== "number" || !Number.isInteger(rawButtons) || rawButtons < 0 || rawButtons > 7) {
      return { ok: false, error: "mouse.buttons must be an integer between 0 and 7" };
    }
    const rawClickCount = raw.clickCount ?? 1;
    if (typeof rawClickCount !== "number" || !Number.isInteger(rawClickCount) || rawClickCount < 0 || rawClickCount > 3) {
      return { ok: false, error: "mouse.clickCount must be an integer between 0 and 3" };
    }
    return {
      ok: true,
      value: {
        kind: "mouse",
        type,
        x: x.value,
        y: y.value,
        button,
        buttons: rawButtons,
        clickCount: rawClickCount,
        modifiers: modifiers.value,
      },
    };
  }
  if (kind === "wheel") {
    const x = boundedCoord(raw.x, "wheel.x");
    const y = boundedCoord(raw.y, "wheel.y");
    if (!x.ok) return x;
    if (!y.ok) return y;
    const dx = boundedCoord(raw.deltaX ?? 0, "wheel.deltaX");
    const dy = boundedCoord(raw.deltaY ?? 0, "wheel.deltaY");
    if (!dx.ok) return dx;
    if (!dy.ok) return dy;
    const modifiers = boundedModifiers(raw.modifiers);
    if (!modifiers.ok) return modifiers;
    return { ok: true, value: { kind: "wheel", x: x.value, y: y.value, deltaX: dx.value, deltaY: dy.value, modifiers: modifiers.value } };
  }
  if (kind === "key") {
    const type = raw.type ?? "press";
    if (type !== "press" && type !== "down" && type !== "up") {
      return { ok: false, error: "key.type must be press, down or up" };
    }
    if (typeof raw.key !== "string" || raw.key === "" || raw.key.length > MAX_CDP_KEY_LENGTH) {
      return { ok: false, error: "key.key must be a bounded non-empty string" };
    }
    if (typeof raw.code !== "string" || raw.code.length > MAX_CDP_KEY_LENGTH) {
      return { ok: false, error: "key.code must be a bounded string" };
    }
    const keyCode = raw.keyCode ?? 0;
    if (typeof keyCode !== "number" || !Number.isInteger(keyCode) || keyCode < 0 || keyCode > 65_535) {
      return { ok: false, error: "key.keyCode must be an integer between 0 and 65535" };
    }
    const modifiers = boundedModifiers(raw.modifiers);
    if (!modifiers.ok) return modifiers;
    if (raw.text !== undefined && (typeof raw.text !== "string" || raw.text.length > 16)) {
      return { ok: false, error: "key.text must be a short string" };
    }
    return {
      ok: true,
      value: {
        kind: "key",
        type,
        key: raw.key,
        code: raw.code,
        keyCode,
        modifiers: modifiers.value,
        ...(typeof raw.text === "string" ? { text: raw.text } : {}),
        ...(raw.autoRepeat === true ? { autoRepeat: true } : {}),
      },
    };
  }
  if (kind === "text") {
    if (typeof raw.text !== "string" || raw.text === "" || raw.text.length > MAX_CDP_TEXT_LENGTH) {
      return { ok: false, error: "text.text must be a bounded non-empty string" };
    }
    return { ok: true, value: { kind: "text", text: raw.text } };
  }
  return { ok: false, error: "input event kind must be mouse, wheel, key or text" };
}

function parseView(raw: unknown): ParseResult<BrowserViewFacts> {
  if (!isRecord(raw)) return { ok: false, error: "context.view is required" };
  if (typeof raw.mounted !== "boolean" || typeof raw.expanded !== "boolean" || typeof raw.active !== "boolean") {
    return { ok: false, error: "context.view needs mounted, expanded and active booleans" };
  }
  return { ok: true, value: { mounted: raw.mounted, expanded: raw.expanded, active: raw.active } };
}

function parseDialogPolicy(raw: unknown): ParseResult<BrowserDialogPolicyState | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!isRecord(raw)) return { ok: false, error: "context.dialogPolicy must be an object" };
  if (typeof raw.policy !== "string" || !(BROWSER_DIALOG_POLICIES as readonly string[]).includes(raw.policy)) {
    return { ok: false, error: "context.dialogPolicy.policy is invalid" };
  }
  if (raw.text !== undefined && (typeof raw.text !== "string" || raw.text.length > MAX_CDP_TEXT_LENGTH)) {
    return { ok: false, error: "context.dialogPolicy.text is invalid" };
  }
  return {
    ok: true,
    value: { policy: raw.policy as BrowserDialogPolicyState["policy"], text: typeof raw.text === "string" ? raw.text : "" },
  };
}

/** Validate one command body for the `/api/browser/cdp` route. */
export function parseCdpRequest(raw: unknown): ParseResult<CdpRequest> {
  if (!isRecord(raw)) return { ok: false, error: "invalid request body" };
  const tabId = typeof raw.tabId === "string" ? raw.tabId : "";
  if (!isBrowserTabId(tabId)) return { ok: false, error: "invalid browser tab id" };
  const type = raw.type;
  switch (type) {
    case "ensure": {
      const width = raw.width === undefined ? undefined : boundedDimension(raw.width, "width");
      if (width !== undefined && !width.ok) return width;
      const height = raw.height === undefined ? undefined : boundedDimension(raw.height, "height");
      if (height !== undefined && !height.ok) return height;
      const pixelRatio = raw.devicePixelRatio === undefined ? undefined : boundedPixelRatio(raw.devicePixelRatio);
      if (pixelRatio !== undefined && !pixelRatio.ok) return pixelRatio;
      const url = raw.url === undefined || raw.url === "" ? undefined : boundedUrl(raw.url, "url");
      if (url !== undefined && !url.ok) return url;
      return {
        ok: true,
        value: {
          type: "ensure",
          tabId,
          ...(url === undefined ? {} : { url: url.value }),
          ...(width === undefined ? {} : { width: width.value }),
          ...(height === undefined ? {} : { height: height.value }),
          ...(pixelRatio === undefined ? {} : { devicePixelRatio: pixelRatio.value }),
        },
      };
    }
    case "release":
    case "reload":
    case "back":
    case "forward":
    case "facts":
    case "pageInfo":
      return { ok: true, value: { type, tabId } };
    case "navigate": {
      const url = boundedUrl(raw.url, "url");
      if (!url.ok) return url;
      return { ok: true, value: { type: "navigate", tabId, url: url.value } };
    }
    case "zoom": {
      const factor = raw.zoomFactor;
      if (factor === undefined || factor === null) return { ok: true, value: { type: "zoom", tabId } };
      if (typeof factor !== "number" || !Number.isFinite(factor) || factor < 0.25 || factor > 3) {
        return { ok: false, error: "zoomFactor must be a number between 0.25 and 3" };
      }
      return { ok: true, value: { type: "zoom", tabId, zoomFactor: factor } };
    }
    case "viewport": {
      const reset = raw.reset === true;
      const width = raw.width === undefined ? undefined : boundedDimension(raw.width, "width");
      if (width !== undefined && !width.ok) return width;
      const height = raw.height === undefined ? undefined : boundedDimension(raw.height, "height");
      if (height !== undefined && !height.ok) return height;
      if (!reset && width === undefined && height === undefined) {
        return { ok: false, error: "viewport needs width, height or reset" };
      }
      return {
        ok: true,
        value: {
          type: "viewport",
          tabId,
          ...(width === undefined ? {} : { width: width.value }),
          ...(height === undefined ? {} : { height: height.value }),
          ...(reset ? { reset: true } : {}),
        },
      };
    }
    case "layout": {
      const width = boundedDimension(raw.width, "width");
      if (!width.ok) return width;
      const height = boundedDimension(raw.height, "height");
      if (!height.ok) return height;
      const pixelRatio = raw.devicePixelRatio === undefined ? undefined : boundedPixelRatio(raw.devicePixelRatio);
      if (pixelRatio !== undefined && !pixelRatio.ok) return pixelRatio;
      return {
        ok: true,
        value: {
          type: "layout",
          tabId,
          width: width.value,
          height: height.value,
          ...(pixelRatio === undefined ? {} : { devicePixelRatio: pixelRatio.value }),
        },
      };
    }
    case "pageAction": {
      const command = parseBrowserCommandFields(raw.command);
      if (!command.ok) return { ok: false, error: command.error };
      const view = parseView(isRecord(raw.context) ? raw.context.view : undefined);
      if (!view.ok) return view;
      const dialogPolicy = parseDialogPolicy(isRecord(raw.context) ? raw.context.dialogPolicy : undefined);
      if (!dialogPolicy.ok) return dialogPolicy;
      const context: CdpPageActionContext = {
        view: view.value,
        ...(dialogPolicy.value === undefined ? {} : { dialogPolicy: dialogPolicy.value }),
      };
      return { ok: true, value: { type: "pageAction", tabId, command: command.value, context } };
    }
    case "input": {
      const event = parseCdpInputEvent(raw.event);
      if (!event.ok) return event;
      return { ok: true, value: { type: "input", tabId, event: event.value } };
    }
    default:
      return { ok: false, error: `unknown cdp command type "${String(type)}"` };
  }
}
