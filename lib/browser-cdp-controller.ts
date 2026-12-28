/**
 * Client-side controller for one server-hosted CDP browser tab: owns the
 * BrowserTabHandle the tool bridge drives, keeps cached facts in sync with the
 * frame stream, and forwards manual input.
 */

import type {
  BrowserCommandFields,
  BrowserPageInfo,
  BrowserTabHandle,
  BrowserTabRuntimeFacts,
  BrowserViewportResult,
  BrowserZoomResult,
  PageActionContext,
} from "./browser-protocol";
import type { BrowserTabPatch } from "./browser-tab-state";
import type { CdpInputEvent, CdpPageFacts, CdpScreencastFrameMetadata, CdpStreamMessage, CdpViewportSize } from "./browser-cdp-protocol";
import { parseBrowserAddress } from "./browser-url";
import { cdpCommand, cdpStreamUrl } from "./browser-cdp-client";

export interface CdpTabControllerOptions {
  tabId: string;
  initialFacts: Pick<BrowserTabRuntimeFacts, "url" | "title" | "loading" | "canGoBack" | "canGoForward">;
  onUpdate: (patch: BrowserTabPatch) => void;
  onOpenRequested: (url: string) => void;
  onFrame?: (data: string, metadata: CdpScreencastFrameMetadata) => void;
  onCursor?: (cursor: string) => void;
  getFrame?: () => { width: number; height: number } | null;
}

const LAYOUT_DEBOUNCE_MS = 120;
const MIN_DIMENSION = 120;

interface CdpLayout {
  width: number;
  height: number;
  devicePixelRatio: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validViewport(value: unknown): value is CdpViewportSize {
  if (!isRecord(value)) return false;
  return typeof value.width === "number" && Number.isFinite(value.width)
    && typeof value.height === "number" && Number.isFinite(value.height);
}

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class CdpTabController {
  readonly handle: BrowserTabHandle;
  private readonly tabId: string;
  private readonly options: CdpTabControllerOptions;
  private facts: CdpPageFacts;
  private viewport: CdpViewportSize = { width: 1280, height: 800 };
  private error: string | null = null;
  private streaming = false;
  private disposed = false;
  private streamAbort: AbortController | null = null;
  private readonly inputQueue: CdpInputEvent[] = [];
  private inputDraining = false;
  private layoutTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingLayout: CdpLayout | null = null;
  private lastLayout: CdpLayout | null = null;
  private factsPollTimer: ReturnType<typeof setTimeout> | null = null;
  private factsPollDeadline = 0;

  constructor(options: CdpTabControllerOptions) {
    this.options = options;
    this.tabId = options.tabId;
    this.facts = {
      url: options.initialFacts.url,
      title: options.initialFacts.title,
      loading: options.initialFacts.loading,
      canGoBack: options.initialFacts.canGoBack,
      canGoForward: options.initialFacts.canGoForward,
      zoom: 1,
    };
    this.handle = {
      getFacts: () => this.tabFacts(),
      getPageInfo: () => this.getPageInfo(),
      loadUrl: (url) => this.loadUrl(url),
      reload: () => this.reload(),
      goBack: () => this.goBack(),
      goForward: () => this.goForward(),
      setZoom: (zoomFactor) => this.setZoom(zoomFactor),
      setViewport: (options) => this.setViewport(options),
      executePageAction: (command, context) => this.executePageAction(command, context),
    };
  }

  viewportSize(): CdpViewportSize {
    return this.viewport;
  }

  private tabFacts(): BrowserTabRuntimeFacts {
    return {
      url: this.facts.url,
      title: this.facts.title,
      loading: this.facts.loading,
      canGoBack: this.facts.canGoBack,
      canGoForward: this.facts.canGoForward,
      zoom: 1,
      frame: this.options.getFrame?.() ?? null,
    };
  }

  private applyFacts(next: CdpPageFacts | undefined, error?: string | null): void {
    const patch: BrowserTabPatch = {};
    if (next !== undefined) {
      if (next.url !== "" && next.url !== this.facts.url) patch.url = next.url;
      if (next.title !== "" && next.title !== this.facts.title) patch.title = next.title;
      // Always echo loading: the page sets an optimistic true before a load
      // starts, while this cache may already hold the same false as the answer.
      patch.loading = next.loading;
      if (next.canGoBack !== this.facts.canGoBack) patch.canGoBack = next.canGoBack;
      if (next.canGoForward !== this.facts.canGoForward) patch.canGoForward = next.canGoForward;
      this.facts = { ...this.facts, ...next };
    }
    if (error !== undefined) {
      const normalized = error === null || error === "" ? null : error;
      if (normalized !== this.error) {
        patch.error = normalized;
        this.error = normalized;
      }
    }
    if (Object.keys(patch).length > 0) this.options.onUpdate(patch);
  }

  private applyResponse(response: Record<string, unknown>): void {
    const facts = isRecord(response.facts) ? response.facts as unknown as CdpPageFacts : undefined;
    const error = "error" in response ? (typeof response.error === "string" ? response.error : null) : undefined;
    this.applyFacts(facts, error);
    if (validViewport(response.viewport)) this.viewport = response.viewport;
  }

  async ensure(url: string, width?: number, height?: number, devicePixelRatio?: number): Promise<void> {
    const response = await cdpCommand(this.tabId, {
      type: "ensure",
      ...(url === "" ? {} : { url }),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      ...(devicePixelRatio === undefined ? {} : { devicePixelRatio }),
    });
    this.applyResponse(response);
    this.pollFactsUntilIdle();
  }

  /** Without a frame stream, a hidden tab still needs its load state refreshed. */
  private pollFactsUntilIdle(): void {
    if (this.disposed || this.streaming || !this.facts.loading) return;
    if (this.factsPollTimer !== null) return;
    this.factsPollDeadline = Date.now() + 20_000;
    const tick = async (): Promise<void> => {
      this.factsPollTimer = null;
      if (this.disposed || this.streaming) return;
      try {
        const response = await cdpCommand(this.tabId, { type: "facts" });
        this.applyResponse(response);
      } catch {
        /* best effort */
      }
      if (!this.disposed && !this.streaming && this.facts.loading && Date.now() < this.factsPollDeadline) {
        this.factsPollTimer = setTimeout(() => {
          void tick();
        }, 300);
      }
    };
    this.factsPollTimer = setTimeout(() => {
      void tick();
    }, 300);
  }

  setStreaming(streaming: boolean): void {
    if (this.disposed || streaming === this.streaming) return;
    this.streaming = streaming;
    if (streaming) {
      void this.streamLoop();
      return;
    }
    this.streamAbort?.abort();
    this.streamAbort = null;
  }

  private async streamLoop(): Promise<void> {
    const controller = new AbortController();
    this.streamAbort = controller;
    let failures = 0;
    while (this.streaming && !this.disposed && !controller.signal.aborted) {
      try {
        const response = await fetch(cdpStreamUrl(this.tabId), {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok || response.body === null) throw new Error(`browser stream failed (${response.status})`);
        failures = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index: number;
          while ((index = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 1);
            if (line.trim() === "") continue;
            let message: CdpStreamMessage;
            try {
              message = JSON.parse(line) as CdpStreamMessage;
            } catch {
              continue;
            }
            this.handleStreamMessage(message);
          }
        }
      } catch (error) {
        if (!this.streaming || this.disposed || controller.signal.aborted) return;
        failures += 1;
        if (failures === 2) {
          // Surface a persistent stream failure once; the loop keeps retrying.
          this.applyFacts(undefined, errorOf(error));
        }
        await delay(Math.min(3000, 400 * failures), controller.signal);
      }
    }
    if (this.streamAbort === controller) this.streamAbort = null;
  }

  private handleStreamMessage(message: CdpStreamMessage): void {
    if (this.disposed) return;
    if (message.type === "frame") {
      this.options.onFrame?.(message.data, message.metadata);
      return;
    }
    if (message.type === "state") {
      if (validViewport(message.viewport)) this.viewport = message.viewport;
      this.applyFacts(message.facts, message.error);
      return;
    }
    if (message.type === "popup") {
      const origin = typeof window !== "undefined" ? window.location.origin : undefined;
      const parsed = parseBrowserAddress(message.url, origin);
      if (parsed.ok) this.options.onOpenRequested(parsed.target.url);
      return;
    }
    if (message.type === "error") {
      this.facts.loading = false;
      this.applyFacts(undefined, message.error);
      return;
    }
  }

  setLayout(width: number, height: number, devicePixelRatio = 1): void {
    if (this.disposed) return;
    const rounded: CdpLayout = {
      width: Math.round(width),
      height: Math.round(height),
      devicePixelRatio: Math.max(1, Math.min(4, Math.round(devicePixelRatio * 100) / 100)),
    };
    if (rounded.width < MIN_DIMENSION || rounded.height < MIN_DIMENSION) return;
    if (
      this.lastLayout !== null
      && this.lastLayout.width === rounded.width
      && this.lastLayout.height === rounded.height
      && this.lastLayout.devicePixelRatio === rounded.devicePixelRatio
    ) return;
    this.pendingLayout = rounded;
    if (this.layoutTimer !== null) return;
    this.layoutTimer = setTimeout(() => {
      this.layoutTimer = null;
      const layout = this.pendingLayout;
      this.pendingLayout = null;
      if (layout === null || this.disposed) return;
      this.lastLayout = layout;
      void cdpCommand(this.tabId, {
        type: "layout",
        width: layout.width,
        height: layout.height,
        devicePixelRatio: layout.devicePixelRatio,
      })
        .then((response) => {
          if (validViewport(response.viewport)) this.viewport = response.viewport;
        })
        .catch(() => {
          if (this.lastLayout === layout) this.lastLayout = null;
        });
    }, LAYOUT_DEBOUNCE_MS);
  }

  sendInput(event: CdpInputEvent): void {
    if (this.disposed) return;
    const last = this.inputQueue[this.inputQueue.length - 1];
    if (event.kind === "mouse" && event.type === "move" && last !== undefined && last.kind === "mouse" && last.type === "move") {
      // Only the newest pointer position matters; replace a queued move instead
      // of letting HTTP round-trips fall behind the pointer.
      this.inputQueue[this.inputQueue.length - 1] = event;
    } else {
      this.inputQueue.push(event);
    }
    void this.drainInput();
  }

  private async drainInput(): Promise<void> {
    if (this.inputDraining) return;
    this.inputDraining = true;
    try {
      while (!this.disposed && this.inputQueue.length > 0) {
        const event = this.inputQueue.shift();
        if (event === undefined) break;
        try {
          const response = await cdpCommand(this.tabId, { type: "input", event });
          if (this.disposed) return;
          if (typeof response.cursor === "string") this.options.onCursor?.(response.cursor);
        } catch {
          /* best effort; the next event still runs */
        }
      }
    } finally {
      this.inputDraining = false;
    }
  }

  private async refreshFacts(): Promise<void> {
    try {
      const response = await cdpCommand(this.tabId, { type: "facts" });
      this.applyResponse(response);
    } catch {
      /* best effort */
    }
  }

  private async loadUrl(url: string): Promise<void> {
    try {
      const response = await cdpCommand(this.tabId, { type: "navigate", url });
      this.applyResponse(response);
    } catch (error) {
      this.facts.loading = false;
      this.options.onUpdate({ loading: false });
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async reload(): Promise<void> {
    try {
      const response = await cdpCommand(this.tabId, { type: "reload" });
      this.applyResponse(response);
      this.pollFactsUntilIdle();
    } catch (error) {
      this.facts.loading = false;
      this.options.onUpdate({ loading: false });
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async goBack(): Promise<void> {
    try {
      const response = await cdpCommand(this.tabId, { type: "back" });
      this.applyResponse(response);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async goForward(): Promise<void> {
    try {
      const response = await cdpCommand(this.tabId, { type: "forward" });
      this.applyResponse(response);
    } catch (error) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  private async setZoom(zoomFactor?: number): Promise<BrowserZoomResult> {
    const response = await cdpCommand(this.tabId, {
      type: "zoom",
      ...(zoomFactor === undefined ? {} : { zoomFactor }),
    });
    const zoom = typeof response.zoom === "number" ? response.zoom : 1;
    return { zoom, frame: this.options.getFrame?.() ?? null };
  }

  private async setViewport(options: { width?: number; height?: number; reset?: boolean }): Promise<BrowserViewportResult> {
    const response = await cdpCommand(this.tabId, {
      type: "viewport",
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.height === undefined ? {} : { height: options.height }),
      ...(options.reset === true ? { reset: true } : {}),
    });
    const viewport = validViewport(response.viewport) ? response.viewport : this.viewport;
    this.viewport = viewport;
    const zoom = typeof response.zoom === "number" ? response.zoom : 1;
    return {
      viewport,
      zoom,
      frame: this.options.getFrame?.() ?? null,
      ...(typeof response.url === "string" ? { url: response.url } : {}),
      ...(typeof response.title === "string" ? { title: response.title } : {}),
    };
  }

  private async getPageInfo(): Promise<BrowserPageInfo | null> {
    try {
      const response = await cdpCommand(this.tabId, { type: "pageInfo" });
      return isRecord(response.pageInfo) ? response.pageInfo as unknown as BrowserPageInfo : null;
    } catch {
      return null;
    }
  }

  private async executePageAction(command: BrowserCommandFields, context: PageActionContext): Promise<Record<string, unknown>> {
    const response = await cdpCommand(this.tabId, {
      type: "pageAction",
      command,
      context: {
        view: context.view,
        ...(context.dialogPolicy === undefined ? {} : { dialogPolicy: context.dialogPolicy }),
      },
    });
    await this.refreshFacts();
    return isRecord(response.value) ? response.value : {};
  }

  dispose(): void {
    this.disposed = true;
    this.inputQueue.length = 0;
    this.streaming = false;
    this.streamAbort?.abort();
    this.streamAbort = null;
    if (this.layoutTimer !== null) {
      clearTimeout(this.layoutTimer);
      this.layoutTimer = null;
    }
    if (this.factsPollTimer !== null) {
      clearTimeout(this.factsPollTimer);
      this.factsPollTimer = null;
    }
  }
}
