/**
 * One Chrome page target driven over CDP, adapted to the Electron `<webview>`
 * surface the existing page-action layer expects.
 *
 * Navigation, history, native input, screenshots and the JPEG screencast all
 * go through the host process's single CDP connection. The browser-side live
 * view only draws frames and posts manual input.
 */

import type {
  BrowserCommandFields,
  BrowserPageInfo,
  BrowserViewportResult,
  BrowserZoomResult,
  PageActionContext,
} from "./browser-protocol";
import { executePageAction, readPageInfo } from "./browser-page-actions";
import type { CdpConnection, CdpEventMessage } from "./browser-cdp-connection";
import { MAX_CDP_PIXEL_RATIO, MIN_CDP_PIXEL_RATIO } from "./browser-cdp-protocol";
import type { CdpInputEvent, CdpPageFacts, CdpScreencastFrameMetadata, CdpStreamMessage, CdpViewportSize } from "./browser-cdp-protocol";
import { cdpButtonMask, cdpModifierMask, electronKeyDescriptor } from "./browser-cdp-input";
import { cursorFromProbe, cursorPointExpression } from "./browser-cursor";
import type { WebviewElement, WebviewInputEvent, WebviewNativeImage } from "./desktop-bridge";

export interface CdpViewer {
  send(message: CdpStreamMessage): void;
  close(): void;
}

/** The non-headless identity applied to every page before its first navigation. */
export interface CdpBrowserIdentity {
  userAgent: string;
  userAgentMetadata: Record<string, unknown>;
}

export type CdpBrowserMode = "headless" | "gui";

export interface CdpPageOptions {
  identity?: CdpBrowserIdentity | null;
  mode?: CdpBrowserMode;
  devicePixelRatio?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface LoadWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
}

interface ScreenshotSpec {
  clipX: number;
  clipY: number;
  clipWidth: number;
  clipHeight: number;
  imageWidth: number;
  imageHeight: number;
  renderScale: number;
}

const SCREENCAST_QUALITY = 80;
const SCREENCAST_MAX_SIDE = 4096;
const SCREENCAST_RESIZE_DEBOUNCE_MS = 150;
const SCALED_FRAME_CONCURRENCY = 2;
const MAX_LOAD_WAIT_MS = 15_000;
const STATE_THROTTLE_MS = 40;

function normalizePixelRatio(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  const clamped = Math.min(MAX_CDP_PIXEL_RATIO, Math.max(MIN_CDP_PIXEL_RATIO, value));
  return Math.round(clamped * 100) / 100;
}

function errorMessageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pxValue(value: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)px\s*$/.exec(value);
  if (match === null) return undefined;
  const number = Number(match[1]);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : undefined;
}

interface CdpErrorDetails {
  exception?: { description?: string };
  text?: string;
}

function evaluateFailure(details: Record<string, unknown>): string {
  const record = details as CdpErrorDetails;
  if (typeof record.exception?.description === "string" && record.exception.description !== "") return record.exception.description;
  if (typeof record.text === "string" && record.text !== "") return record.text;
  return "page script failed";
}

class CdpNativeImage implements WebviewNativeImage {
  private readonly page: CdpPage;
  private readonly base64: string;
  private readonly width: number;
  private readonly height: number;
  private readonly spec: ScreenshotSpec;

  constructor(page: CdpPage, base64: string, width: number, height: number, spec: ScreenshotSpec) {
    this.page = page;
    this.base64 = base64;
    this.width = width;
    this.height = height;
    this.spec = spec;
  }

  getSize(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  toDataURL(): string {
    return `data:image/png;base64,${this.base64}`;
  }

  resize(options: { width?: number; height?: number; quality?: "good" | "better" | "best" }): Promise<WebviewNativeImage> {
    if (options.width === undefined) return Promise.resolve(this);
    return this.page.resizeScreenshot(this, this.spec, options.width);
  }
}

/** The inline stylesheet surface `captureScreenshot` reads and temporarily resizes. */
class CdpStyle {
  private _width = "";
  private _height = "";
  flex = "";
  minWidth = "";
  minHeight = "";
  maxWidth = "";
  maxHeight = "";

  constructor(private readonly page: CdpPage) {}

  get width(): string {
    return this._width;
  }

  set width(value: string) {
    this._width = String(value ?? "");
    this.page.onStyleDimension("width", this._width);
  }

  get height(): string {
    return this._height;
  }

  set height(value: string) {
    this._height = String(value ?? "");
    this.page.onStyleDimension("height", this._height);
  }
}

export class CdpPage {
  readonly tabId: string;
  readonly targetId: string;
  readonly sessionId: string;
  readonly style: CdpStyle;
  lastUsed = Date.now();

  private readonly conn: CdpConnection;
  private readonly identity: CdpBrowserIdentity | null;
  private readonly mode: CdpBrowserMode;
  private initialized = false;
  private closed = false;
  private mainFrameId: string | null = null;
  private pendingLoaderId: string | null = null;
  private mainDocumentRequests = new Set<string>();
  private url = "";
  private title = "";
  private loading = false;
  private backAvailable = false;
  private forwardAvailable = false;
  private error: string | null = null;
  private layout: CdpViewportSize;
  private override: CdpViewportSize | null = null;
  private styleViewport: { width?: number; height?: number } | null = null;
  private guiViewport: CdpViewportSize;
  private guiEmulating = false;
  private windowChromeDelta = { x: 0, y: 0 };
  private windowId: number | null = null;
  private windowResizeChain: Promise<void> = Promise.resolve();
  private guiEmulationChain: Promise<void> = Promise.resolve();
  private viewportCommands: Promise<void> = Promise.resolve();
  private viewportRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly eventListeners = new Map<string, Set<(event: unknown) => void>>();
  private readonly loadWaiters = new Set<LoadWaiter>();
  private readonly viewers = new Set<CdpViewer>();
  private screencastActive = false;
  private screencastSize: CdpViewportSize | null = null;
  private screencastTimer: ReturnType<typeof setTimeout> | null = null;
  private screencastQueue: Promise<void> = Promise.resolve();
  private lastFrame: Extract<CdpStreamMessage, { type: "frame" }> | null = null;
  private requestedPixelRatio = 1;
  private renderScale = 1;
  private frameEpoch = 0;
  private scaledFramePending = false;
  private scaledFrameInflight = 0;
  private scaledFrameSeq = 0;
  private scaledFrameLastSent = 0;
  private lastSignalFrame = "";
  private lastScaledFrameData = "";
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private inputChain: Promise<void> = Promise.resolve();
  private pendingPopupUrls: string[] = [];
  private blockedPatterns: string[] = [];
  private readonly unsubscribeConnection: () => void;

  constructor(
    conn: CdpConnection,
    tabId: string,
    targetId: string,
    sessionId: string,
    initialViewport: CdpViewportSize,
    options: CdpPageOptions = {},
  ) {
    this.conn = conn;
    this.tabId = tabId;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.layout = initialViewport;
    this.guiViewport = initialViewport;
    this.identity = options.identity ?? null;
    this.mode = options.mode ?? "headless";
    this.requestedPixelRatio = normalizePixelRatio(options.devicePixelRatio);
    this.renderScale = this.effectiveRenderScale();
    this.style = new CdpStyle(this);
    this.unsubscribeConnection = conn.onEvent((event) => {
      if (event.sessionId !== this.sessionId) return;
      this.handlePageEvent(event);
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  hasViewers(): boolean {
    return this.viewers.size > 0;
  }

  async init(options: { explicitViewport?: boolean } = {}): Promise<void> {
    if (this.mode === "headless") await this.applyIdentity();
    await this.conn.send("Page.enable", {}, this.sessionId);
    await this.conn.send("Page.setLifecycleEventsEnabled", { enabled: true }, this.sessionId);
    await this.conn.send("Network.enable", {}, this.sessionId);
    await this.conn.send("Page.setDownloadBehavior", { behavior: "deny" }, this.sessionId).catch(() => {});
    if (this.mode === "headless") {
      await this.conn.send("Emulation.setFocusEmulationEnabled", { enabled: true }, this.sessionId);
      await this.applyHeadlessEmulation();
    } else {
      await this.initializeGuiWindow(options.explicitViewport === true);
      this.renderScale = this.effectiveRenderScale();
      await this.applyGuiEmulation();
    }
    if (this.blockedPatterns.length > 0) {
      await this.conn.send("Network.setBlockedURLs", { urls: this.blockedPatterns }, this.sessionId).catch(() => {});
    }
    try {
      const tree = await this.conn.send("Page.getFrameTree", {}, this.sessionId);
      const frameTree = tree.frameTree as Record<string, unknown> | undefined;
      const frame = frameTree?.frame as Record<string, unknown> | undefined;
      if (typeof frame?.id === "string") this.mainFrameId = frame.id;
    } catch {
      /* mainFrameId is learned from the first frameNavigated */
    }
    this.initialized = true;
    if (this.mode === "gui") await this.refreshGuiViewport();
    void this.refreshHistory();
  }

  private async windowMetrics(): Promise<{ innerWidth: number; innerHeight: number; outerWidth: number; outerHeight: number } | null> {
    try {
      const value = await this.evaluate(
        "({ innerWidth: window.innerWidth, innerHeight: window.innerHeight, outerWidth: window.outerWidth, outerHeight: window.outerHeight })",
        { returnByValue: true },
      );
      if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        const numbers = [record.innerWidth, record.innerHeight, record.outerWidth, record.outerHeight];
        if (numbers.every((entry) => typeof entry === "number" && Number.isFinite(entry))) {
          const outerWidth = Math.max(1, Math.round(record.outerWidth as number));
          const outerHeight = Math.max(1, Math.round(record.outerHeight as number));
          if (this.guiEmulating) {
            // Emulation pins innerWidth/innerHeight to the emulated viewport;
            // derive the real window inner size from the outer size so window
            // resizing keeps working while the page renders at a device scale.
            return {
              innerWidth: Math.max(1, outerWidth - this.windowChromeDelta.x),
              innerHeight: Math.max(1, outerHeight - this.windowChromeDelta.y),
              outerWidth,
              outerHeight,
            };
          }
          return {
            innerWidth: Math.max(1, Math.round(record.innerWidth as number)),
            innerHeight: Math.max(1, Math.round(record.innerHeight as number)),
            outerWidth,
            outerHeight,
          };
        }
      }
    } catch {
      /* the page may be between contexts */
    }
    return null;
  }

  private async initializeGuiWindow(explicitViewport: boolean): Promise<void> {
    let metrics = await this.windowMetrics();
    for (let attempt = 0; metrics === null && attempt < 24; attempt += 1) {
      await delay(30);
      metrics = await this.windowMetrics();
    }
    if (metrics !== null) {
      this.guiViewport = { width: metrics.innerWidth, height: metrics.innerHeight };
      this.windowChromeDelta = {
        x: Math.max(0, metrics.outerWidth - metrics.innerWidth),
        y: Math.max(0, metrics.outerHeight - metrics.innerHeight),
      };
    }
    for (let attempt = 0; this.windowId === null && attempt < 20; attempt += 1) {
      if (attempt > 0) await delay(30);
      try {
        const windowResult = await this.conn.send("Browser.getWindowForTarget", { targetId: this.targetId });
        if (typeof windowResult.windowId === "number") this.windowId = windowResult.windowId;
      } catch {
        /* the window may not be registered yet */
      }
    }
    if (explicitViewport) {
      await this.resizeWindowToInner(this.layout.width, this.layout.height);
    } else {
      this.layout = { width: this.guiViewport.width, height: this.guiViewport.height };
    }
  }

  private scheduleGuiViewportRefresh(): void {
    if (this.mode !== "gui" || this.closed) return;
    if (this.viewportRefreshTimer !== null) return;
    this.viewportRefreshTimer = setTimeout(() => {
      this.viewportRefreshTimer = null;
      void this.refreshGuiViewport();
    }, 80);
  }

  private async refreshGuiViewport(): Promise<void> {
    if (this.mode !== "gui" || this.closed || !this.initialized) return;
    const metrics = await this.windowMetrics();
    if (metrics === null) return;
    const nextDelta = {
      x: Math.max(0, metrics.outerWidth - metrics.innerWidth),
      y: Math.max(0, metrics.outerHeight - metrics.innerHeight),
    };
    this.windowChromeDelta = nextDelta;
    if (metrics.innerWidth === this.guiViewport.width && metrics.innerHeight === this.guiViewport.height) return;
    this.guiViewport = { width: metrics.innerWidth, height: metrics.innerHeight };
    void this.syncRenderScale();
    this.scheduleBroadcast();
  }

  private resizeWindowToInner(width: number, height: number): Promise<void> {
    const run = async (): Promise<void> => {
      if (this.closed) return;
      const targetWidth = Math.max(240, Math.round(width));
      const targetHeight = Math.max(160, Math.round(height));
      let windowId = this.windowId;
      if (windowId === null) {
        try {
          const windowResult = await this.conn.send("Browser.getWindowForTarget", { targetId: this.targetId });
          if (typeof windowResult.windowId === "number") {
            windowId = windowResult.windowId;
            this.windowId = windowId;
          }
        } catch {
          /* no window id */
        }
      }
      if (windowId === null) return;
      const appliedWidth = Math.max(320, targetWidth + this.windowChromeDelta.x);
      const appliedHeight = Math.max(240, targetHeight + this.windowChromeDelta.y);
      try {
        await this.conn.send("Browser.setWindowBounds", {
          windowId,
          bounds: { width: appliedWidth, height: appliedHeight, windowState: "normal" },
        });
      } catch {
        return;
      }
      let last = this.guiViewport;
      let stable = 0;
      for (let attempt = 0; attempt < 32; attempt += 1) {
        await delay(25);
        if (this.closed) return;
        const metrics = await this.windowMetrics();
        if (metrics === null) continue;
        const next = { width: metrics.innerWidth, height: metrics.innerHeight };
        if (next.width === last.width && next.height === last.height) {
          stable += 1;
        } else {
          stable = 0;
          last = next;
          this.guiViewport = next;
          this.scheduleBroadcast();
        }
        const closeToTarget = Math.abs(next.width - targetWidth) <= 2 && Math.abs(next.height - targetHeight) <= 2;
        if (stable >= 1 && closeToTarget) break;
        if (attempt >= 4) {
          try {
            const boundsResult = await this.conn.send("Browser.getWindowBounds", { windowId });
            const bounds = boundsResult.bounds as Record<string, unknown> | undefined;
            if (
              bounds !== undefined
              && typeof bounds.width === "number"
              && typeof bounds.height === "number"
              && (Math.abs(bounds.width - appliedWidth) > 2 || Math.abs(bounds.height - appliedHeight) > 2)
            ) {
              break;
            }
          } catch {
            /* ignore */
          }
        }
      }
      await this.refreshGuiViewport();
    };
    const chained = this.windowResizeChain.then(run, run);
    this.windowResizeChain = chained.catch(() => {});
    return chained;
  }

  private async applyIdentity(): Promise<void> {
    if (this.identity !== null) {
      await this.conn.send("Emulation.setUserAgentOverride", {
        userAgent: this.identity.userAgent,
        userAgentMetadata: this.identity.userAgentMetadata,
      }, this.sessionId).catch(() => {});
      return;
    }
    // Fallback when the identity probe failed: at least drop the HeadlessChrome token.
    try {
      const version = await this.conn.send("Browser.getVersion");
      const rawUserAgent = typeof version.userAgent === "string" ? version.userAgent : "";
      if (rawUserAgent.includes("HeadlessChrome/")) {
        await this.conn.send("Emulation.setUserAgentOverride", {
          userAgent: rawUserAgent.replace(/HeadlessChrome\//g, "Chrome/"),
        }, this.sessionId).catch(() => {});
      }
    } catch {
      /* keep the default identity */
    }
  }

  // -------------------------------------------------------------------------
  // Facts, viewport and state
  // -------------------------------------------------------------------------

  facts(): CdpPageFacts {
    return {
      url: this.url,
      title: this.title,
      loading: this.loading,
      canGoBack: this.backAvailable,
      canGoForward: this.forwardAvailable,
      zoom: 1,
    };
  }

  errorMessage(): string | null {
    return this.error;
  }

  viewport(): CdpViewportSize {
    if (this.mode === "gui") return { width: this.guiViewport.width, height: this.guiViewport.height };
    return this.effectiveViewport();
  }

  private effectiveViewport(): CdpViewportSize {
    const base = this.override ?? this.layout;
    if (this.styleViewport === null) return { width: base.width, height: base.height };
    return {
      width: this.styleViewport.width ?? base.width,
      height: this.styleViewport.height ?? base.height,
    };
  }

  private effectiveRenderScale(): number {
    const viewport = this.mode === "gui" ? this.guiViewport : this.effectiveViewport();
    const cap = Math.min(
      SCREENCAST_MAX_SIDE / Math.max(1, viewport.width),
      SCREENCAST_MAX_SIDE / Math.max(1, viewport.height),
    );
    return normalizePixelRatio(Math.min(this.requestedPixelRatio, cap));
  }

  /**
   * Chrome restores the page metrics it captured when a screenshot finishes,
   * so a device-metrics override issued while a screenshot is in flight is
   * lost (the viewport snaps back to the pre-override size). Serialize both
   * kinds of command so an override and a screenshot never overlap.
   */
  private runViewportCommand<T>(task: () => Promise<T>): Promise<T> {
    const result = this.viewportCommands.then(task, task);
    this.viewportCommands = result.then(() => {}, () => {});
    return result;
  }

  private applyHeadlessEmulation(): Promise<void> {
    if (this.mode !== "headless" || this.closed) return Promise.resolve();
    const viewport = this.effectiveViewport();
    return this.runViewportCommand(() => this.conn.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: this.renderScale,
      mobile: false,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    }, this.sessionId)).then(() => {}, () => {});
  }

  private applyGuiEmulation(): Promise<void> {
    if (this.mode !== "gui" || this.closed) return Promise.resolve();
    if (this.renderScale <= 1 && !this.guiEmulating) return Promise.resolve();
    const run = async (): Promise<void> => {
      if (this.closed) return;
      // Once the viewport is emulated, keep it emulated at scale 1 too: Chrome
      // restores stale metrics on clearDeviceMetricsOverride in GUI mode, while
      // an override whose width and height track the real window stays correct.
      this.guiEmulating = true;
      await this.runViewportCommand(() => this.conn.send("Emulation.setDeviceMetricsOverride", {
        width: this.guiViewport.width,
        height: this.guiViewport.height,
        deviceScaleFactor: this.renderScale,
        mobile: false,
        screenWidth: this.guiViewport.width,
        screenHeight: this.guiViewport.height,
      }, this.sessionId)).catch(() => {});
    };
    const chained = this.guiEmulationChain.then(run, run);
    this.guiEmulationChain = chained.catch(() => {});
    return chained;
  }

  private updateRenderScale(): boolean {
    const next = this.effectiveRenderScale();
    if (next === this.renderScale) return false;
    this.renderScale = next;
    this.resetFrameStream();
    return true;
  }

  private refreshFramesAfterViewportChange(changedScale: boolean): void {
    if (changedScale) this.scheduleBroadcast();
    if (this.viewers.size === 0) return;
    // Request the scaled capture explicitly instead of waiting for the next
    // screencast signal, which can arrive before the emulation update lands.
    if (this.renderScale > 1) this.requestScaledFrame();
    else if (changedScale) void this.captureInitialFrame();
  }

  /** Reapply the device scale factor after the layout, viewport or client ratio changed. */
  private async syncRenderScale(): Promise<void> {
    if (this.closed) return;
    const changed = this.updateRenderScale();
    if (this.mode === "headless") {
      if (this.initialized && this.override === null && this.styleViewport === null) await this.applyHeadlessEmulation();
    } else {
      await this.applyGuiEmulation();
    }
    if (changed || this.renderScale > 1) this.refreshFramesAfterViewportChange(changed);
  }

  private applyEffectiveViewport(): void {
    if (this.mode !== "headless" || !this.initialized || this.closed) return;
    void this.applyHeadlessEmulation();
    this.scheduleBroadcast();
  }

  onStyleDimension(dimension: "width" | "height", value: string): void {
    const pixels = pxValue(value);
    if (pixels === undefined) {
      if (this.styleViewport !== null) delete this.styleViewport[dimension];
    } else {
      this.styleViewport = { ...(this.styleViewport ?? {}), [dimension]: pixels };
    }
    if (this.styleViewport !== null && this.styleViewport.width === undefined && this.styleViewport.height === undefined) {
      this.styleViewport = null;
    }
    if (this.mode === "headless") this.applyEffectiveViewport();
  }

  async setLayoutViewport(width: number, height: number, devicePixelRatio?: number): Promise<void> {
    this.layout = { width, height };
    if (devicePixelRatio !== undefined) this.requestedPixelRatio = normalizePixelRatio(devicePixelRatio);
    if (this.mode === "gui") {
      await this.resizeWindowToInner(width, height);
      await this.syncRenderScale();
      return;
    }
    await this.syncRenderScale();
    if (this.override === null && this.styleViewport === null) this.scheduleBroadcast();
  }

  async setDevicePixelRatio(devicePixelRatio: number): Promise<void> {
    this.requestedPixelRatio = normalizePixelRatio(devicePixelRatio);
    await this.syncRenderScale();
  }

  async setAgentViewport(options: { width?: number; height?: number; reset?: boolean }): Promise<BrowserViewportResult> {
    if (this.mode === "gui") {
      if (options.reset === true) {
        await this.resizeWindowToInner(this.layout.width, this.layout.height);
      } else {
        const base = this.guiViewport;
        await this.resizeWindowToInner(options.width ?? base.width, options.height ?? base.height);
      }
      await this.syncRenderScale();
      return { viewport: this.viewport(), zoom: 1, url: this.url, title: this.title };
    }
    if (options.reset === true) {
      this.override = null;
    } else {
      const base = this.override ?? this.layout;
      this.override = {
        width: options.width ?? base.width,
        height: options.height ?? base.height,
      };
    }
    const changed = this.updateRenderScale();
    this.applyEffectiveViewport();
    if (changed || this.renderScale > 1) this.refreshFramesAfterViewportChange(changed);
    const viewport = this.effectiveViewport();
    return { viewport, zoom: 1, url: this.url, title: this.title };
  }

  updateBlockedUrls(patterns: string[]): void {
    this.blockedPatterns = [...patterns];
    if (this.initialized && !this.closed) {
      void this.conn.send("Network.setBlockedURLs", { urls: this.blockedPatterns }, this.sessionId).catch(() => {});
    }
  }

  private scheduleBroadcast(): void {
    if (this.closed || this.viewers.size === 0) return;
    this.scheduleScreencastResize();
    if (this.stateTimer !== null) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.broadcastState();
    }, STATE_THROTTLE_MS);
  }

  broadcastState(): void {
    if (this.closed) return;
    const message: CdpStreamMessage = {
      type: "state",
      facts: this.facts(),
      viewport: this.viewport(),
      error: this.error,
    };
    for (const viewer of [...this.viewers]) {
      try {
        viewer.send(message);
      } catch {
        /* a dropped viewer unsubscribes itself */
      }
    }
  }

  // -------------------------------------------------------------------------
  // Viewers and screencast
  // -------------------------------------------------------------------------

  subscribeViewer(viewer: CdpViewer): () => void {
    this.lastUsed = Date.now();
    this.viewers.add(viewer);
    try {
      viewer.send({ type: "state", facts: this.facts(), viewport: this.viewport(), error: this.error });
      if (this.lastFrame !== null) viewer.send(this.lastFrame);
    } catch {
      /* ignore */
    }
    if (this.viewers.size === 1) {
      if (this.mode === "gui") {
        void this.conn.send("Target.activateTarget", { targetId: this.targetId }).catch(() => {});
      }
      this.syncScreencast();
      void this.captureInitialFrame();
    }
    return () => {
      this.viewers.delete(viewer);
      if (this.viewers.size === 0) {
        if (this.screencastTimer !== null) {
          clearTimeout(this.screencastTimer);
          this.screencastTimer = null;
        }
        this.syncScreencast();
      }
    };
  }

  /**
   * The screencast frame cap is fixed per Page.startScreencast call, and Chrome
   * only scales frames down to it. A panel resized or maximized after the
   * stream started would otherwise keep receiving frames capped at the old
   * width and be stretched blurry on the canvas, so restart the screencast
   * whenever the viewport size changes.
   */
  private desiredScreencastSize(): CdpViewportSize {
    const viewport = this.viewport();
    return {
      width: Math.max(1, Math.min(SCREENCAST_MAX_SIDE, Math.round(viewport.width))),
      height: Math.max(1, Math.min(SCREENCAST_MAX_SIDE, Math.round(viewport.height))),
    };
  }

  private scheduleScreencastResize(): void {
    if (this.closed || !this.screencastActive) return;
    const desired = this.desiredScreencastSize();
    if (this.screencastSize !== null && this.screencastSize.width === desired.width && this.screencastSize.height === desired.height) return;
    if (this.screencastTimer !== null) clearTimeout(this.screencastTimer);
    this.screencastTimer = setTimeout(() => {
      this.screencastTimer = null;
      this.syncScreencast();
    }, SCREENCAST_RESIZE_DEBOUNCE_MS);
  }

  /** Reconcile the CDP screencast with the current viewers and viewport size. */
  private syncScreencast(): void {
    if (this.closed) return;
    const run = async (): Promise<void> => {
      if (this.closed) return;
      const wanted = this.viewers.size > 0 && this.initialized;
      if (!wanted) {
        if (!this.screencastActive) return;
        this.screencastActive = false;
        this.screencastSize = null;
        await this.conn.send("Page.stopScreencast", {}, this.sessionId).catch(() => {});
        return;
      }
      const desired = this.desiredScreencastSize();
      if (this.screencastActive && this.screencastSize !== null && this.screencastSize.width === desired.width && this.screencastSize.height === desired.height) return;
      if (this.screencastActive) {
        this.screencastActive = false;
        this.screencastSize = null;
        await this.conn.send("Page.stopScreencast", {}, this.sessionId).catch(() => {});
        if (this.closed) return;
      }
      this.screencastActive = true;
      this.screencastSize = desired;
      try {
        await this.conn.send("Page.startScreencast", {
          format: "jpeg",
          quality: SCREENCAST_QUALITY,
          maxWidth: desired.width,
          maxHeight: desired.height,
          everyNthFrame: 1,
        }, this.sessionId);
      } catch {
        this.screencastActive = false;
        this.screencastSize = null;
      }
    };
    this.screencastQueue = this.screencastQueue.then(run, run).catch(() => {});
  }

  private resetFrameStream(): void {
    this.frameEpoch += 1;
    this.lastFrame = null;
    this.lastSignalFrame = "";
    this.lastScaledFrameData = "";
    this.scaledFramePending = false;
    this.scaledFrameSeq = 0;
    this.scaledFrameLastSent = 0;
  }

  private requestScaledFrame(): void {
    if (this.closed || this.renderScale <= 1 || this.viewers.size === 0) return;
    this.scaledFramePending = true;
    this.pumpScaledFrames();
  }

  private pumpScaledFrames(): void {
    if (this.closed || this.renderScale <= 1 || !this.scaledFramePending) return;
    if (this.scaledFrameInflight >= SCALED_FRAME_CONCURRENCY) return;
    this.scaledFramePending = false;
    this.scaledFrameInflight += 1;
    const seq = ++this.scaledFrameSeq;
    void this.captureScaledFrame(seq, this.frameEpoch);
  }

  private async captureScaledFrame(seq: number, epoch: number): Promise<void> {
    try {
      const result = await this.runViewportCommand(() => this.conn.send("Page.captureScreenshot", { format: "jpeg", quality: SCREENCAST_QUALITY }, this.sessionId));
      const data = typeof result.data === "string" ? result.data : "";
      if (
        data !== ""
        && data !== this.lastScaledFrameData
        && !this.closed
        && epoch === this.frameEpoch
        && this.renderScale > 1
        && this.viewers.size > 0
        && seq > this.scaledFrameLastSent
      ) {
        this.scaledFrameLastSent = seq;
        this.lastScaledFrameData = data;
        const viewport = this.viewport();
        const frame: Extract<CdpStreamMessage, { type: "frame" }> = {
          type: "frame",
          data,
          metadata: { deviceWidth: viewport.width, deviceHeight: viewport.height, pageScaleFactor: 1 },
        };
        this.lastFrame = frame;
        for (const viewer of [...this.viewers]) {
          try {
            viewer.send(frame);
          } catch {
            /* ignore */
          }
        }
      }
    } catch {
      /* the next repaint retries */
    } finally {
      this.scaledFrameInflight -= 1;
      if (this.scaledFramePending) this.pumpScaledFrames();
    }
  }

  private async captureInitialFrame(): Promise<void> {
    try {
      const before = this.lastFrame;
      if (before !== null) return;
      const epoch = this.frameEpoch;
      const result = await this.runViewportCommand(() => this.conn.send("Page.captureScreenshot", { format: "jpeg", quality: SCREENCAST_QUALITY }, this.sessionId));
      if (this.closed || this.lastFrame !== null || epoch !== this.frameEpoch) return;
      const data = typeof result.data === "string" ? result.data : "";
      if (data === "") return;
      const viewport = this.viewport();
      const frame: Extract<CdpStreamMessage, { type: "frame" }> = {
        type: "frame",
        data,
        metadata: { deviceWidth: viewport.width, deviceHeight: viewport.height, pageScaleFactor: 1 },
      };
      this.lastFrame = frame;
      for (const viewer of [...this.viewers]) {
        try {
          viewer.send(frame);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* the screencast's own frames will arrive */
    }
  }

  // -------------------------------------------------------------------------
  // Event adapter (Electron webview-like listeners + window listeners)
  // -------------------------------------------------------------------------

  addEventListener(name: string, listener: (event: unknown) => void): void {
    let set = this.eventListeners.get(name);
    if (set === undefined) {
      set = new Set();
      this.eventListeners.set(name, set);
    }
    set.add(listener);
  }

  removeEventListener(name: string, listener: (event: unknown) => void): void {
    this.eventListeners.get(name)?.delete(listener);
  }

  private emit(name: string, detail: Record<string, unknown>): void {
    const set = this.eventListeners.get(name);
    if (set === undefined) return;
    for (const listener of [...set]) {
      try {
        listener(detail);
      } catch {
        /* ignore listener failures */
      }
    }
  }

  // -------------------------------------------------------------------------
  // CDP event handling
  // -------------------------------------------------------------------------

  private handlePageEvent(event: CdpEventMessage): void {
    if (this.closed) return;
    const params = event.params;
    switch (event.method) {
      case "Page.frameStartedNavigating": {
        const frameId = typeof params.frameId === "string" ? params.frameId : "";
        if (this.mainFrameId !== null && frameId !== this.mainFrameId) return;
        const url = typeof params.url === "string" ? params.url : "";
        const sameDocument = params.navigationType === "sameDocument";
        if (typeof params.loaderId === "string") this.pendingLoaderId = params.loaderId;
        if (!sameDocument && url !== "" && !url.startsWith("chrome-error://")) {
          this.url = url;
          this.loading = true;
          this.error = null;
        }
        this.emit("did-start-navigation", { url, isMainFrame: true, ...(sameDocument ? { isInPlace: true } : {}) });
        if (!sameDocument) this.emit("did-start-loading", {});
        this.scheduleBroadcast();
        break;
      }
      case "Page.frameStartedLoading": {
        const frameId = typeof params.frameId === "string" ? params.frameId : "";
        if (this.mainFrameId !== null && frameId !== this.mainFrameId) return;
        this.loading = true;
        this.scheduleBroadcast();
        break;
      }
      case "Page.frameNavigated": {
        const frame = params.frame as Record<string, unknown> | undefined;
        if (frame === undefined || typeof frame !== "object") return;
        if (typeof frame.parentId === "string" && frame.parentId !== "") return;
        if (typeof frame.id === "string") this.mainFrameId = frame.id;
        const url = typeof frame.url === "string" ? frame.url : "";
        if (url.startsWith("chrome-error://")) return;
        if (url === "about:blank" && this.url === "") return;
        this.url = url;
        this.error = null;
        this.emit("did-navigate", { url, isMainFrame: true });
        this.scheduleGuiViewportRefresh();
        void this.refreshHistory();
        void this.refreshTitle();
        this.scheduleBroadcast();
        break;
      }
      case "Page.navigatedWithinDocument": {
        const frameId = typeof params.frameId === "string" ? params.frameId : "";
        if (this.mainFrameId !== null && frameId !== this.mainFrameId) return;
        const url = typeof params.url === "string" ? params.url : "";
        if (url !== "") this.url = url;
        this.error = null;
        this.loading = false;
        this.emit("did-navigate-in-page", { url, isMainFrame: true, isInPlace: true });
        this.resolveLoadWaiters();
        void this.refreshHistory();
        void this.refreshTitle();
        this.scheduleBroadcast();
        break;
      }
      case "Page.domContentEventFired": {
        this.emit("dom-ready", {});
        break;
      }
      case "Page.loadEventFired": {
        this.scheduleGuiViewportRefresh();
        this.emit("did-finish-load", {});
        break;
      }
      case "Page.frameStoppedLoading": {
        const frameId = typeof params.frameId === "string" ? params.frameId : "";
        if (this.mainFrameId !== null && frameId !== this.mainFrameId) return;
        this.loading = false;
        this.emit("did-stop-loading", {});
        this.scheduleGuiViewportRefresh();
        this.resolveLoadWaiters();
        void this.refreshHistory();
        void this.refreshTitle();
        this.scheduleBroadcast();
        break;
      }
      case "Network.requestWillBeSent": {
        const type = params.type;
        if (type !== "Document" || typeof params.requestId !== "string") return;
        const frameId = typeof params.frameId === "string" ? params.frameId : "";
        const loaderId = typeof params.loaderId === "string" ? params.loaderId : "";
        const mainFrame = this.mainFrameId !== null && frameId === this.mainFrameId;
        const mainLoader = this.pendingLoaderId !== null && loaderId === this.pendingLoaderId;
        if (mainFrame || mainLoader || this.mainFrameId === null) this.mainDocumentRequests.add(params.requestId);
        break;
      }
      case "Network.loadingFailed": {
        const requestId = typeof params.requestId === "string" ? params.requestId : "";
        if (params.type !== "Document" || !this.mainDocumentRequests.has(requestId)) return;
        this.mainDocumentRequests.delete(requestId);
        if (params.canceled === true) return;
        const errorText = typeof params.errorText === "string" && params.errorText !== "" ? params.errorText : "navigation failed";
        this.reportNavigationFailure(this.url, errorText);
        break;
      }
      case "Page.frameResized": {
        this.scheduleGuiViewportRefresh();
        break;
      }
      case "Page.javascriptDialogOpening": {
        void this.conn.send("Page.handleJavaScriptDialog", { accept: false }, this.sessionId).catch(() => {});
        break;
      }
      case "Page.screencastFrame": {
        const data = typeof params.data === "string" ? params.data : "";
        const frameSessionId = params.sessionId;
        if (typeof frameSessionId === "number") {
          void this.conn.send("Page.screencastFrameAck", { sessionId: frameSessionId }, this.sessionId).catch(() => {});
        }
        // Chrome's screencast ignores deviceScaleFactor and always captures at
        // CSS-pixel resolution. When the client renders at a higher pixel ratio,
        // use each screencast frame as a repaint signal and capture the frame
        // itself at the device resolution instead. Chrome also emits a
        // screencast frame for our own capture, with byte-identical pixels when
        // nothing changed, so skip duplicates to avoid capturing in a loop.
        if (this.renderScale > 1) {
          if (data === "" || data === this.lastSignalFrame) break;
          this.lastSignalFrame = data;
          this.requestScaledFrame();
          break;
        }
        if (data === "") return;
        const rawMetadata = typeof params.metadata === "object" && params.metadata !== null
          ? params.metadata as Record<string, unknown>
          : {};
        const metadata: CdpScreencastFrameMetadata = {
          ...(typeof rawMetadata.deviceWidth === "number" ? { deviceWidth: rawMetadata.deviceWidth } : {}),
          ...(typeof rawMetadata.deviceHeight === "number" ? { deviceHeight: rawMetadata.deviceHeight } : {}),
          ...(typeof rawMetadata.pageScaleFactor === "number" ? { pageScaleFactor: rawMetadata.pageScaleFactor } : {}),
          ...(typeof rawMetadata.offsetTop === "number" ? { offsetTop: rawMetadata.offsetTop } : {}),
          ...(typeof rawMetadata.scrollOffsetX === "number" ? { scrollOffsetX: rawMetadata.scrollOffsetX } : {}),
          ...(typeof rawMetadata.scrollOffsetY === "number" ? { scrollOffsetY: rawMetadata.scrollOffsetY } : {}),
          ...(typeof rawMetadata.timestamp === "number" ? { timestamp: rawMetadata.timestamp } : {}),
        };
        const message: Extract<CdpStreamMessage, { type: "frame" }> = { type: "frame", data, metadata };
        this.lastFrame = message;
        for (const viewer of [...this.viewers]) {
          try {
            viewer.send(message);
          } catch {
            /* ignore */
          }
        }
        break;
      }
      case "Page.windowOpen": {
        const url = typeof params.url === "string" ? params.url : "";
        if (url !== "") this.pendingPopupUrls.push(url);
        break;
      }
      case "Inspector.targetCrashed": {
        this.loading = false;
        this.error = "The page process stopped; reload the tab.";
        this.emit("did-fail-load", { errorCode: -1, errorDescription: this.error, isMainFrame: true });
        this.rejectLoadWaiters(new Error(this.error));
        this.scheduleBroadcast();
        break;
      }
      default:
        break;
    }
  }

  private resolveLoadWaiters(): void {
    for (const waiter of [...this.loadWaiters]) waiter.resolve();
  }

  private rejectLoadWaiters(error: Error): void {
    for (const waiter of [...this.loadWaiters]) waiter.reject(error);
  }

  private createLoadWaiter(timeoutMs = MAX_LOAD_WAIT_MS): { promise: Promise<void>; cancel: () => void } {
    let settled = false;
    let resolvePromise: () => void = () => {};
    let rejectPromise: (error: Error) => void = () => {};
    const promise = new Promise<void>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });
    promise.catch(() => {});
    const waiter: LoadWaiter = {
      resolve: () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.loadWaiters.delete(waiter);
        resolvePromise();
      },
      reject: (error: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.loadWaiters.delete(waiter);
        rejectPromise(error);
      },
    };
    const timer = setTimeout(() => waiter.resolve(), timeoutMs);
    this.loadWaiters.add(waiter);
    return {
      promise,
      cancel: () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.loadWaiters.delete(waiter);
      },
    };
  }

  private reportNavigationFailure(url: string, errorText: string): void {
    const duplicate = !this.loading && this.error === errorText;
    if (url !== "" && !url.startsWith("chrome-error://")) this.url = url;
    this.loading = false;
    this.error = errorText;
    if (!duplicate) {
      this.emit("did-fail-load", { errorCode: -1, errorDescription: errorText, isMainFrame: true });
      this.emit("did-stop-loading", {});
      this.rejectLoadWaiters(new Error(errorText));
    }
    this.scheduleBroadcast();
  }

  async refreshHistory(): Promise<void> {
    if (this.closed) return;
    try {
      const result = await this.conn.send("Page.getNavigationHistory", {}, this.sessionId);
      const currentIndex = Number(result.currentIndex);
      const entries = Array.isArray(result.entries) ? result.entries : [];
      const canGoBack = currentIndex > 0;
      const canGoForward = currentIndex >= 0 && currentIndex < entries.length - 1;
      if (canGoBack !== this.backAvailable || canGoForward !== this.forwardAvailable) {
        this.backAvailable = canGoBack;
        this.forwardAvailable = canGoForward;
        this.scheduleBroadcast();
      }
    } catch {
      /* page may be navigating */
    }
  }

  async refreshTitle(): Promise<void> {
    if (this.closed) return;
    try {
      const value = await this.evaluate("document.title", { returnByValue: true });
      if (typeof value === "string" && value !== this.title) {
        this.title = value;
        this.emit("page-title-updated", {});
        this.scheduleBroadcast();
      }
    } catch {
      /* context may be gone */
    }
  }

  setTitleFromTarget(title: string, url: string): void {
    if (this.closed) return;
    let changed = false;
    if (title !== "" && title !== this.title) {
      this.title = title;
      this.emit("page-title-updated", {});
      changed = true;
    }
    if (url !== "" && !url.startsWith("chrome-error://") && url !== "about:blank" && !this.loading && url !== this.url && this.error === null) {
      this.url = url;
      changed = true;
    }
    if (changed) this.scheduleBroadcast();
  }

  notifyPopup(url: string): void {
    this.pendingPopupUrls = this.pendingPopupUrls.filter((entry) => entry !== url);
    for (const viewer of [...this.viewers]) {
      try {
        viewer.send({ type: "popup", url });
      } catch {
        /* ignore */
      }
    }
  }

  takePendingPopupUrl(fallback: string): string {
    const queued = this.pendingPopupUrls.shift();
    return queued !== undefined && queued !== "" ? queued : fallback;
  }

  handleTargetDestroyed(): void {
    this.shutdown("The browser tab was closed by the browser.");
  }

  close(reason = "The browser tab was closed."): void {
    this.shutdown(reason);
  }

  private shutdown(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.loading = false;
    if (this.stateTimer !== null) {
      clearTimeout(this.stateTimer);
      this.stateTimer = null;
    }
    if (this.viewportRefreshTimer !== null) {
      clearTimeout(this.viewportRefreshTimer);
      this.viewportRefreshTimer = null;
    }
    if (this.screencastTimer !== null) {
      clearTimeout(this.screencastTimer);
      this.screencastTimer = null;
    }
    this.screencastActive = false;
    this.screencastSize = null;
    this.guiEmulating = false;
    this.resetFrameStream();
    this.unsubscribeConnection();
    for (const waiter of [...this.loadWaiters]) waiter.reject(new Error(reason));
    this.loadWaiters.clear();
    for (const viewer of [...this.viewers]) {
      try {
        viewer.send({ type: "error", error: reason });
        viewer.close();
      } catch {
        /* ignore */
      }
    }
    this.viewers.clear();
  }

  // -------------------------------------------------------------------------
  // Navigation
  // -------------------------------------------------------------------------

  private beginNavigation(url: string): void {
    if (url !== "" && !url.startsWith("chrome-error://")) this.url = url;
    this.error = null;
    this.loading = true;
    this.scheduleBroadcast();
  }

  /** Start a navigation without waiting for the page load; used by ensure. */
  async navigateStart(url: string): Promise<void> {
    this.lastUsed = Date.now();
    this.beginNavigation(url);
    try {
      const result = await this.conn.send<{ errorText?: string }>("Page.navigate", { url }, this.sessionId);
      if (typeof result.errorText === "string" && result.errorText !== "") {
        this.reportNavigationFailure(url, result.errorText);
      }
    } catch (error) {
      this.reportNavigationFailure(url, errorMessageOf(error));
      throw error;
    }
  }

  /** Navigate and wait for load/commit/failure, like Electron's webview.loadURL. */
  async navigate(url: string): Promise<void> {
    this.lastUsed = Date.now();
    const waiter = this.createLoadWaiter();
    this.beginNavigation(url);
    let result: { errorText?: string };
    try {
      result = await this.conn.send<{ errorText?: string }>("Page.navigate", { url }, this.sessionId);
    } catch (error) {
      waiter.cancel();
      this.reportNavigationFailure(url, errorMessageOf(error));
      throw error instanceof Error ? error : new Error(String(error));
    }
    if (typeof result.errorText === "string" && result.errorText !== "") {
      waiter.cancel();
      this.reportNavigationFailure(url, result.errorText);
      throw new Error(result.errorText);
    }
    await waiter.promise;
    // Let the title/history settle before the response snapshots the facts, so a
    // stream state that already landed is never overwritten by a stale response.
    await this.refreshTitle();
    await this.refreshHistory();
  }

  async reloadPage(): Promise<void> {
    this.lastUsed = Date.now();
    this.error = null;
    this.loading = true;
    this.scheduleBroadcast();
    try {
      await this.conn.send("Page.reload", {}, this.sessionId);
    } catch (error) {
      this.loading = false;
      this.scheduleBroadcast();
      throw error;
    }
  }

  async goBackPage(): Promise<void> {
    await this.navigateHistory(-1);
  }

  async goForwardPage(): Promise<void> {
    await this.navigateHistory(1);
  }

  private async navigateHistory(delta: -1 | 1): Promise<void> {
    this.lastUsed = Date.now();
    const result = await this.conn.send("Page.getNavigationHistory", {}, this.sessionId);
    const currentIndex = Number(result.currentIndex);
    const entries = Array.isArray(result.entries) ? result.entries : [];
    const target = entries[currentIndex + delta] as Record<string, unknown> | undefined;
    if (target === undefined || typeof target.id !== "number") {
      throw new Error(`[no-history] the tab has no ${delta < 0 ? "back" : "forward"} history`);
    }
    const waiter = this.createLoadWaiter();
    this.loading = true;
    this.error = null;
    this.scheduleBroadcast();
    try {
      await this.conn.send("Page.navigateToHistoryEntry", { entryId: target.id }, this.sessionId);
    } catch (error) {
      waiter.cancel();
      this.loading = false;
      this.scheduleBroadcast();
      throw error;
    }
    await waiter.promise;
    await this.refreshHistory();
  }

  // -------------------------------------------------------------------------
  // Electron-webview-compatible surface used by lib/browser-page-actions.ts
  // -------------------------------------------------------------------------

  async executeJavaScript(code: string, userGesture = false): Promise<unknown> {
    return this.evaluate(code, { userGesture });
  }

  private async evaluate(
    expression: string,
    options: { awaitPromise?: boolean; returnByValue?: boolean; userGesture?: boolean } = {},
  ): Promise<unknown> {
    this.lastUsed = Date.now();
    let result: Record<string, unknown>;
    try {
      result = await this.conn.send("Runtime.evaluate", {
        expression,
        returnByValue: options.returnByValue !== false,
        awaitPromise: options.awaitPromise !== false,
        userGesture: options.userGesture === true,
      }, this.sessionId);
    } catch (error) {
      throw new Error(errorMessageOf(error));
    }
    if (result.exceptionDetails !== undefined && result.exceptionDetails !== null) {
      throw new Error(evaluateFailure(result.exceptionDetails as Record<string, unknown>));
    }
    const value = result.result as Record<string, unknown> | undefined;
    if (value === undefined) return undefined;
    if (value.type === "undefined") return undefined;
    if ("value" in value) return value.value;
    if (typeof value.description === "string") return value.description;
    if (typeof value.unserializableValue === "string") return value.unserializableValue;
    return null;
  }

  getURL(): string {
    return this.url;
  }

  getTitle(): string {
    return this.title;
  }

  isLoading(): boolean {
    return this.loading;
  }

  canGoBack(): boolean {
    return this.backAvailable;
  }

  canGoForward(): boolean {
    return this.forwardAvailable;
  }

  getZoomFactor(): number {
    return 1;
  }

  setZoomFactor(factor: number): void {
    void factor;
    /* zoom stays at 1 on the CDP carrier for now */
  }

  focus(): void {
    /* Input.dispatch* targets the page; focus emulation keeps it live */
  }

  clearHistory(): void {
    /* not exposed by CDP without clearing all browser history */
  }

  loadURL(url: string): Promise<void> {
    return this.navigate(url);
  }

  reload(): void {
    void this.reloadPage().catch(() => {});
  }

  goBack(): void {
    void this.goBackPage().catch(() => {});
  }

  goForward(): void {
    void this.goForwardPage().catch(() => {});
  }

  sendInputEvent(event: WebviewInputEvent): void {
    this.inputChain = this.inputChain.then(() => this.dispatchElectronInput(event)).catch(() => {});
  }

  private async dispatchElectronInput(event: WebviewInputEvent): Promise<void> {
    this.lastUsed = Date.now();
    const modifiers = cdpModifierMask(event.modifiers);
    switch (event.type) {
      case "mouseMove": {
        await this.conn.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: event.x ?? 0,
          y: event.y ?? 0,
          button: "none",
          modifiers,
          pointerType: "mouse",
        }, this.sessionId);
        return;
      }
      case "mouseDown": {
        const button = event.button === "right" ? "right" : event.button === "middle" ? "middle" : "left";
        await this.conn.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: event.x ?? 0,
          y: event.y ?? 0,
          button,
          buttons: cdpButtonMask(button),
          clickCount: event.clickCount ?? 1,
          modifiers,
          pointerType: "mouse",
        }, this.sessionId);
        return;
      }
      case "mouseUp": {
        const button = event.button === "right" ? "right" : event.button === "middle" ? "middle" : "left";
        await this.conn.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: event.x ?? 0,
          y: event.y ?? 0,
          button,
          buttons: 0,
          clickCount: event.clickCount ?? 1,
          modifiers,
          pointerType: "mouse",
        }, this.sessionId);
        return;
      }
      case "keyDown": {
        const keyCode = String(event.keyCode ?? "");
        const descriptor = electronKeyDescriptor(keyCode, event.modifiers);
        await this.conn.send("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          key: descriptor.key,
          code: descriptor.code,
          windowsVirtualKeyCode: descriptor.windowsVirtualKeyCode,
          nativeVirtualKeyCode: descriptor.windowsVirtualKeyCode,
          modifiers,
        }, this.sessionId);
        return;
      }
      case "keyUp": {
        const keyCode = String(event.keyCode ?? "");
        const descriptor = electronKeyDescriptor(keyCode, event.modifiers);
        await this.conn.send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: descriptor.key,
          code: descriptor.code,
          windowsVirtualKeyCode: descriptor.windowsVirtualKeyCode,
          nativeVirtualKeyCode: descriptor.windowsVirtualKeyCode,
          modifiers,
        }, this.sessionId);
        return;
      }
      case "char": {
        const text = String(event.keyCode ?? "");
        if (text === "") return;
        await this.conn.send("Input.dispatchKeyEvent", {
          type: "char",
          text,
          unmodifiedText: text,
        }, this.sessionId);
        return;
      }
      default:
        return;
    }
  }

  /** Manual input from the live view; validated CdpInputEvent. Returns the page cursor for pointer events. */
  async dispatchManualInput(event: CdpInputEvent): Promise<string | null> {
    this.lastUsed = Date.now();
    if (event.kind === "mouse") {
      const params = {
        x: event.x,
        y: event.y,
        button: event.button,
        clickCount: event.clickCount,
        modifiers: event.modifiers,
        pointerType: "mouse",
      };
      if (event.type === "move") {
        await this.conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...params, buttons: event.buttons }, this.sessionId);
        return this.cursorAt(event.x, event.y);
      }
      if (event.type === "down") {
        await this.conn.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          ...params,
          buttons: event.buttons || (event.button !== "none" ? cdpButtonMask(event.button) : 0),
        }, this.sessionId);
        return this.cursorAt(event.x, event.y);
      }
      if (event.type === "up") {
        await this.conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...params, buttons: event.buttons }, this.sessionId);
        return this.cursorAt(event.x, event.y);
      }
      const pressedButtons = event.button !== "none" ? cdpButtonMask(event.button) : 0;
      await this.conn.send("Input.dispatchMouseEvent", { type: "mousePressed", ...params, buttons: pressedButtons }, this.sessionId);
      await this.conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...params, buttons: 0 }, this.sessionId);
      return this.cursorAt(event.x, event.y);
    }
    if (event.kind === "wheel") {
      await this.conn.send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: event.x,
        y: event.y,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        modifiers: event.modifiers,
        pointerType: "mouse",
      }, this.sessionId);
      return this.cursorAt(event.x, event.y);
    }
    if (event.kind === "key") {
      const downParams = {
        key: event.key,
        code: event.code,
        windowsVirtualKeyCode: event.keyCode,
        nativeVirtualKeyCode: event.keyCode,
        modifiers: event.modifiers,
        ...(event.autoRepeat === true ? { autoRepeat: true } : {}),
      };
      const downType = event.text !== undefined ? "keyDown" : "rawKeyDown";
      const down: Record<string, unknown> = { type: downType, ...downParams };
      if (event.text !== undefined) {
        down.text = event.text;
        down.unmodifiedText = event.text;
      }
      if (event.type === "press") {
        await this.conn.send("Input.dispatchKeyEvent", down, this.sessionId);
        await this.conn.send("Input.dispatchKeyEvent", { type: "keyUp", ...downParams }, this.sessionId);
        return null;
      }
      if (event.type === "down") {
        await this.conn.send("Input.dispatchKeyEvent", down, this.sessionId);
        return null;
      }
      await this.conn.send("Input.dispatchKeyEvent", { type: "keyUp", ...downParams }, this.sessionId);
      return null;
    }
    await this.conn.send("Input.insertText", { text: event.text }, this.sessionId);
    return null;
  }

  /** Computed cursor under one viewport point; page values are sanitized to a safe keyword. */
  private async cursorAt(x: number, y: number): Promise<string | null> {
    try {
      const value = await this.evaluate(cursorPointExpression(x, y), { returnByValue: true });
      return cursorFromProbe(value);
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Screenshot
  // -------------------------------------------------------------------------

  private async scrollOffsets(): Promise<{ x: number; y: number }> {
    try {
      const value = await this.evaluate("({ x: window.scrollX, y: window.scrollY })", { returnByValue: true });
      if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        return {
          x: typeof record.x === "number" && Number.isFinite(record.x) ? record.x : 0,
          y: typeof record.y === "number" && Number.isFinite(record.y) ? record.y : 0,
        };
      }
    } catch {
      /* no document context */
    }
    return { x: 0, y: 0 };
  }

  async capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<WebviewNativeImage> {
    this.lastUsed = Date.now();
    const viewport = this.mode === "gui"
      ? (this.styleViewport === null
          ? { width: this.guiViewport.width, height: this.guiViewport.height }
          : {
              width: this.styleViewport.width ?? this.guiViewport.width,
              height: this.styleViewport.height ?? this.guiViewport.height,
            })
      : this.effectiveViewport();
    let clip: { x: number; y: number; width: number; height: number };
    if (rect !== undefined) {
      const scroll = await this.scrollOffsets();
      clip = {
        x: scroll.x + rect.x,
        y: scroll.y + rect.y,
        width: rect.width,
        height: rect.height,
      };
    } else if (this.styleViewport !== null) {
      clip = { x: 0, y: 0, width: viewport.width, height: viewport.height };
    } else {
      const scroll = await this.scrollOffsets();
      clip = { x: scroll.x, y: scroll.y, width: viewport.width, height: viewport.height };
    }
    const result = await this.runViewportCommand(() => this.conn.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 },
      captureBeyondViewport: true,
    }, this.sessionId));
    const base64 = typeof result.data === "string" ? result.data : "";
    if (base64 === "") throw new Error("the native page returned an empty screenshot");
    const renderScale = this.renderScale;
    const width = Math.max(1, Math.round(clip.width * renderScale));
    const height = Math.max(1, Math.round(clip.height * renderScale));
    return new CdpNativeImage(this, base64, width, height, {
      clipX: clip.x,
      clipY: clip.y,
      clipWidth: clip.width,
      clipHeight: clip.height,
      imageWidth: width,
      imageHeight: height,
      renderScale,
    });
  }

  async resizeScreenshot(_source: CdpNativeImage, spec: ScreenshotSpec, targetWidth: number): Promise<WebviewNativeImage> {
    const width = Math.max(1, Math.round(targetWidth));
    // The CDP clip scale multiplies the page's device scale factor as well.
    const scale = width / Math.max(1, spec.clipWidth * spec.renderScale);
    const result = await this.runViewportCommand(() => this.conn.send("Page.captureScreenshot", {
      format: "png",
      clip: { x: spec.clipX, y: spec.clipY, width: spec.clipWidth, height: spec.clipHeight, scale },
      captureBeyondViewport: true,
    }, this.sessionId));
    const base64 = typeof result.data === "string" ? result.data : "";
    if (base64 === "") throw new Error("the native page returned an empty screenshot");
    const height = Math.max(1, Math.round(spec.clipHeight * spec.renderScale * scale));
    return new CdpNativeImage(this, base64, width, height, spec);
  }

  // -------------------------------------------------------------------------
  // Page actions and page info
  // -------------------------------------------------------------------------

  private adapter(): WebviewElement {
    return this as unknown as WebviewElement;
  }

  executePageAction(command: BrowserCommandFields, context: PageActionContext): Promise<Record<string, unknown>> {
    return executePageAction(this.adapter(), command, context);
  }

  readPageInfo(): Promise<BrowserPageInfo | null> {
    return readPageInfo(this.adapter());
  }

  setZoom(zoomFactor?: number): Promise<BrowserZoomResult> {
    void zoomFactor;
    return Promise.reject(new Error("[unsupported] zoom is not available on the CDP browser carrier yet; use the desktop Electron browser wrapper for zoom control"));
  }
}
