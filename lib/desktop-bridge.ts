/** Desktop shell bridge contract and Electron guest element shape. Client-safe. */

import type { BrowserCarrier } from "./browser-protocol";

/** Main-issued identity of one browser guest lease. */
export type DesktopBrowserLeaseId = string & { readonly __brand: "DesktopBrowserLeaseId" };

export function isDesktopBrowserLeaseId(value: unknown): value is DesktopBrowserLeaseId {
  return typeof value === "string" && value.length > 0 && value.length <= 200;
}

export interface DesktopBrowserReservation {
  readonly lease: DesktopBrowserLeaseId;
  readonly partition: string;
}

/**
 * Origin-scoped operations exposed by the Electron preload. No Electron objects
 * or arbitrary IPC cross this interface.
 */
export interface DesktopBrowserBridge {
  acquire(workspace: string): Promise<DesktopBrowserReservation>;
  release(lease: DesktopBrowserLeaseId): Promise<void>;
  onOpenRequested(lease: DesktopBrowserLeaseId, listener: (url: string) => void): () => void;
}

export interface PiWebDesktopBridge {
  readonly protocolVersion: 1;
  readonly browser?: DesktopBrowserBridge;
}

declare global {
  interface Window {
    piWebDesktop?: unknown;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDesktopBrowserBridge(value: unknown): value is DesktopBrowserBridge {
  if (!isRecord(value)) return false;
  return typeof value.acquire === "function"
    && typeof value.release === "function"
    && typeof value.onOpenRequested === "function";
}

/** Validated `window.piWebDesktop.browser`, or null outside the desktop wrapper. */
export function getDesktopBrowserBridge(): DesktopBrowserBridge | null {
  if (typeof window === "undefined") return null;
  const desktop = window.piWebDesktop;
  if (!isRecord(desktop) || desktop.protocolVersion !== 1) return null;
  return isDesktopBrowserBridge(desktop.browser) ? desktop.browser : null;
}

/** The page carrier available in this window: native Electron guest or sandboxed iframe. */
export function detectBrowserCarrier(): BrowserCarrier {
  return getDesktopBrowserBridge() !== null ? "electron-webview" : "web-iframe";
}

export interface WebviewInputEvent {
  type: "mouseMove" | "mouseDown" | "mouseUp" | "keyDown" | "keyUp" | "char";
  x?: number;
  y?: number;
  button?: "left" | "right" | "middle";
  clickCount?: number;
  keyCode?: string;
  modifiers?: string[];
}

export interface WebviewNativeImage {
  getSize(): { width: number; height: number };
  resize(options: { width?: number; height?: number; quality?: "good" | "better" | "best" }): WebviewNativeImage | Promise<WebviewNativeImage>;
  toDataURL(): string;
}

/** The subset of Electron's `<webview>` guest DOM API the sidebar browser uses. */
export interface WebviewElement extends HTMLElement {
  loadURL(url: string): Promise<void>;
  getURL(): string;
  getTitle(): string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  clearHistory?(): void;
  goBack(): void;
  goForward(): void;
  reload(): void;
  isLoading(): boolean;
  executeJavaScript(code: string, userGesture?: boolean): Promise<unknown>;
  sendInputEvent(event: WebviewInputEvent): void;
  capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<WebviewNativeImage>;
  getZoomFactor(): number;
  setZoomFactor(factor: number): void;
  focus(): void;
}
