/** Process-wide CDP browser manager and the `/api/browser/cdp` command/stream surface. */

import type { ChildProcess } from "node:child_process";
import {
  CdpConnection,
  defaultBrowserProfileDir,
  findChromeBinary,
  isHeadfulBrowser,
  launchChrome,
  type CdpEventMessage,
} from "./browser-cdp-connection";
import { CdpPage, type CdpBrowserIdentity, type CdpViewer } from "./browser-cdp-page";
import {
  parseCdpRequest,
  type CdpCapabilities,
  type CdpRequest,
  type CdpStreamMessage,
  type CdpViewportSize,
} from "./browser-cdp-protocol";
import { isBrowserTabId, type BrowserCommandFields, type BrowserPageInfo, type BrowserViewportResult, type PageActionContext } from "./browser-protocol";
import { parseBrowserAddress } from "./browser-url";

export const CDP_PAGE_IDLE_MS = 10 * 60_000;
export const MAX_CDP_PAGES = 32;
const DEFAULT_VIEWPORT: CdpViewportSize = { width: 1280, height: 800 };

export class CdpRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "CdpRequestError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function originOf(value: string | undefined): string | null {
  if (typeof value !== "string" || value === "" || value === "null") return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function blockedPatternsFor(origins: Iterable<string>): string[] {
  const patterns: string[] = [];
  for (const origin of origins) {
    const wsOrigin = origin.startsWith("https:") ? origin.replace(/^https:/, "wss:") : origin.replace(/^http:/, "ws:");
    patterns.push(origin, `${origin}/*`, wsOrigin, `${wsOrigin}/*`);
  }
  return patterns;
}

class CdpBrowserManager {
  private conn: CdpConnection | null = null;
  private launchPromise: Promise<void> | null = null;
  private child: ChildProcess | null = null;
  private readonly pages = new Map<string, CdpPage>();
  private readonly creating = new Map<string, Promise<CdpPage>>();
  private readonly targetToTab = new Map<string, string>();
  private readonly blockedOrigins = new Set<string>();
  private blockedPatterns: string[] = [];
  private unsubscribeEvents: (() => void) | null = null;
  private unsubscribeClose: (() => void) | null = null;
  private identity: CdpBrowserIdentity | null = null;
  private headful = false;

  capabilities(): CdpCapabilities {
    const toggle = (process.env.PI_WEB_BROWSER_CDP ?? "").trim().toLowerCase();
    if (toggle === "0" || toggle === "off" || toggle === "false" || toggle === "no") {
      return { available: false, reason: "The CDP sidebar browser is disabled by PI_WEB_BROWSER_CDP." };
    }
    const binary = findChromeBinary();
    if (binary === null) {
      return { available: false, reason: "No Chrome or Chromium browser was found on the Pi Web server." };
    }
    if (isHeadfulBrowser(process.env) && (process.env.DISPLAY ?? "").trim() === "") {
      return { available: false, reason: "PI_WEB_BROWSER_HEADFUL=1 requires a desktop DISPLAY (for example DISPLAY=:0)." };
    }
    return { available: true, browser: binary };
  }

  addBlockedOrigin(appOrigin: string | undefined): void {
    const origin = originOf(appOrigin);
    if (origin === null || this.blockedOrigins.has(origin)) return;
    this.blockedOrigins.add(origin);
    this.blockedPatterns = blockedPatternsFor(this.blockedOrigins);
    for (const page of this.pages.values()) page.updateBlockedUrls(this.blockedPatterns);
  }

  private async ensureConnection(): Promise<CdpConnection> {
    if (this.conn !== null && !this.conn.isClosed) return this.conn;
    if (this.launchPromise !== null) {
      await this.launchPromise;
      if (this.conn === null || this.conn.isClosed) throw new Error("The CDP browser did not start");
      return this.conn;
    }
    this.launchPromise = (async () => {
      this.headful = isHeadfulBrowser(process.env);
      const launch = await launchChrome({
        profileDir: defaultBrowserProfileDir(),
        width: DEFAULT_VIEWPORT.width,
        height: DEFAULT_VIEWPORT.height,
        headless: !this.headful,
      });
      this.child = launch.child;
      const conn = await CdpConnection.connect(launch.wsUrl);
      this.conn = conn;
      this.unsubscribeEvents = conn.onEvent((event) => this.handleBrowserEvent(conn, event));
      this.unsubscribeClose = conn.onClose(() => this.handleConnectionClosed(conn));
      await conn.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});
      await conn.send("Browser.setDownloadBehavior", { behavior: "deny", eventsEnabled: false }).catch(() => {});
      // Drop any unmanaged page targets (the headless launch's about:blank and
      // session-restored headful windows). Headful Chrome stays alive with zero
      // windows because of --keep-alive-for-test.
      await this.closeUnmanagedPageTargets(conn);
      if (this.headful) {
        await sleep(120);
        await this.closeUnmanagedPageTargets(conn);
        // Headful pages keep their real UA/UA-CH untouched.
        this.identity = null;
      } else {
        this.identity = await this.probeIdentity(conn);
      }
    })();
    try {
      await this.launchPromise;
    } catch (error) {
      this.conn = null;
      this.child = null;
      this.launchPromise = null;
      throw error;
    }
    this.launchPromise = null;
    if (this.conn === null || this.conn.isClosed) throw new Error("The CDP browser did not start");
    return this.conn;
  }

  private handleConnectionClosed(conn: CdpConnection): void {
    if (this.conn !== conn) return;
    this.conn = null;
    this.identity = null;
    this.unsubscribeEvents?.();
    this.unsubscribeEvents = null;
    this.unsubscribeClose?.();
    this.unsubscribeClose = null;
    if (this.child !== null) {
      try {
        this.child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      this.child = null;
    }
    for (const page of [...this.pages.values()]) {
      page.handleTargetDestroyed();
    }
    this.pages.clear();
    this.targetToTab.clear();
  }

  private async closeUnmanagedPageTargets(conn: CdpConnection): Promise<void> {
    try {
      const result = await conn.send("Target.getTargets");
      const infos = Array.isArray(result.targetInfos) ? result.targetInfos : [];
      for (const info of infos) {
        if (!isRecord(info)) continue;
        if (info.type !== "page") continue;
        const targetId = typeof info.targetId === "string" ? info.targetId : "";
        if (targetId !== "" && !this.targetToTab.has(targetId)) {
          await conn.send("Target.closeTarget", { targetId }).catch(() => {});
        }
      }
    } catch {
      /* best effort */
    }
  }

  /** Read Chrome's real UA-CH metadata from a secure context, then replace the HeadlessChrome UA token. */
  private async probeIdentity(conn: CdpConnection): Promise<CdpBrowserIdentity | null> {
    let targetId = "";
    try {
      const created = await conn.send<{ targetId?: string }>("Target.createTarget", { url: "about:blank" });
      targetId = typeof created.targetId === "string" ? created.targetId : "";
      if (targetId === "") return null;
      const attached = await conn.send<{ sessionId?: string }>("Target.attachToTarget", { targetId, flatten: true });
      const sessionId = typeof attached.sessionId === "string" ? attached.sessionId : "";
      if (sessionId === "") return null;
      await conn.send("Page.enable", {}, sessionId);
      await conn.send("Page.navigate", { url: "chrome://version" }, sessionId);
      const expression = `(async () => {
        const data = navigator.userAgentData;
        if (!data) return "";
        const high = await data.getHighEntropyValues(["platformVersion", "architecture", "model", "uaFullVersion", "fullVersionList", "bitness", "wow64"]);
        return JSON.stringify({
          userAgent: navigator.userAgent,
          brands: data.brands,
          uaPlatform: data.platform,
          mobile: data.mobile,
          ...high,
        });
      })()`;
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await sleep(60);
        try {
          const result = await conn.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
          const value = result.result as Record<string, unknown> | undefined;
          if (typeof value?.value !== "string" || value.value === "") continue;
          const raw = JSON.parse(value.value) as Record<string, unknown>;
          const brands = Array.isArray(raw.brands) ? raw.brands : [];
          if (brands.length === 0) continue;
          const rawUserAgent = typeof raw.userAgent === "string" ? raw.userAgent : "";
          const userAgent = rawUserAgent.replace(/HeadlessChrome\//g, "Chrome/");
          if (userAgent === "" || userAgent.includes("HeadlessChrome/")) continue;
          const fullVersionList = Array.isArray(raw.fullVersionList) ? raw.fullVersionList : [];
          const fullVersion = typeof raw.uaFullVersion === "string" ? raw.uaFullVersion : "";
          const metadata: Record<string, unknown> = {
            brands,
            fullVersionList,
            platform: typeof raw.uaPlatform === "string" ? raw.uaPlatform : "",
            platformVersion: typeof raw.platformVersion === "string" ? raw.platformVersion : "",
            architecture: typeof raw.architecture === "string" ? raw.architecture : "",
            model: typeof raw.model === "string" ? raw.model : "",
            mobile: raw.mobile === true,
          };
          if (fullVersion !== "") metadata.fullVersion = fullVersion;
          if (typeof raw.bitness === "string") metadata.bitness = raw.bitness;
          if (typeof raw.wow64 === "boolean") metadata.wow64 = raw.wow64;
          return { userAgent, userAgentMetadata: metadata };
        } catch {
          /* the probe page is still loading */
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      // Wait for the probe tab to close: a new tab created while the probe is
      // still closing starts as a background tab, and Chrome then refuses
      // emulation/screencast on it ("not attached to an active page").
      if (targetId !== "") await conn.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  }

  private handleBrowserEvent(conn: CdpConnection, event: CdpEventMessage): void {
    if (event.sessionId !== undefined) return;
    if (this.conn !== conn) return;
    const params = event.params;
    if (event.method === "Target.targetCreated") {
      const info = isRecord(params.targetInfo) ? params.targetInfo : null;
      if (info === null || info.type !== "page") return;
      const targetId = typeof info.targetId === "string" ? info.targetId : "";
      const openerId = typeof info.openerId === "string" ? info.openerId : "";
      const openerTabId = openerId === "" ? undefined : this.targetToTab.get(openerId);
      if (openerTabId === undefined) return;
      const opener = this.pages.get(openerTabId);
      if (opener === undefined) return;
      const rawUrl = typeof info.url === "string" ? info.url : "";
      const popupUrl = opener.takePendingPopupUrl(rawUrl);
      if (targetId !== "") void conn.send("Target.closeTarget", { targetId }).catch(() => {});
      const parsed = parseBrowserAddress(popupUrl);
      if (parsed.ok) opener.notifyPopup(parsed.target.url);
      return;
    }
    if (event.method === "Target.targetInfoChanged") {
      const info = isRecord(params.targetInfo) ? params.targetInfo : null;
      if (info === null) return;
      const targetId = typeof info.targetId === "string" ? info.targetId : "";
      const tabId = targetId === "" ? undefined : this.targetToTab.get(targetId);
      if (tabId === undefined) return;
      const page = this.pages.get(tabId);
      if (page === undefined) return;
      const title = typeof info.title === "string" ? info.title : "";
      const url = typeof info.url === "string" ? info.url : "";
      page.setTitleFromTarget(title, url);
      return;
    }
    if (event.method === "Target.targetDestroyed") {
      const targetId = typeof params.targetId === "string" ? params.targetId : "";
      const tabId = targetId === "" ? undefined : this.targetToTab.get(targetId);
      if (tabId === undefined) return;
      const page = this.pages.get(tabId);
      this.targetToTab.delete(targetId);
      this.pages.delete(tabId);
      page?.handleTargetDestroyed();
    }
  }

  private sweepPages(): void {
    const now = Date.now();
    for (const [tabId, page] of [...this.pages]) {
      if (page.hasViewers()) continue;
      if (now - page.lastUsed > CDP_PAGE_IDLE_MS) this.releasePage(tabId);
    }
    while (this.pages.size > MAX_CDP_PAGES) {
      let oldest: { tabId: string; used: number } | null = null;
      for (const [tabId, page] of this.pages) {
        if (page.hasViewers()) continue;
        if (oldest === null || page.lastUsed < oldest.used) oldest = { tabId, used: page.lastUsed };
      }
      if (oldest === null) break;
      this.releasePage(oldest.tabId);
    }
  }

  private async createPage(
    tabId: string,
    viewport: CdpViewportSize,
    explicitViewport: boolean,
    devicePixelRatio: number | undefined,
  ): Promise<CdpPage> {
    const conn = await this.ensureConnection();
    const targetParams: Record<string, unknown> = { url: "about:blank" };
    if (this.headful) {
      targetParams.newWindow = true;
      targetParams.width = viewport.width;
      targetParams.height = viewport.height;
    }
    const created = await conn.send<{ targetId?: string }>("Target.createTarget", targetParams);
    const targetId = typeof created.targetId === "string" ? created.targetId : "";
    if (targetId === "") throw new Error("Chrome did not create a browser target");
    const attached = await conn.send<{ sessionId?: string }>("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = typeof attached.sessionId === "string" ? attached.sessionId : "";
    if (sessionId === "") throw new Error("Chrome did not attach to the browser target");
    const page = new CdpPage(conn, tabId, targetId, sessionId, viewport, {
      mode: this.headful ? "gui" : "headless",
      identity: this.identity,
      ...(devicePixelRatio === undefined ? {} : { devicePixelRatio }),
    });
    this.pages.set(tabId, page);
    this.targetToTab.set(targetId, tabId);
    page.updateBlockedUrls(this.blockedPatterns);
    try {
      await page.init({ explicitViewport: this.headful && explicitViewport });
    } catch (error) {
      this.pages.delete(tabId);
      this.targetToTab.delete(targetId);
      page.close("The browser tab could not be prepared.");
      void conn.send("Target.closeTarget", { targetId }).catch(() => {});
      throw error;
    }
    return page;
  }

  async ensurePage(
    tabId: string,
    options: { width?: number; height?: number; devicePixelRatio?: number; appOrigin?: string } = {},
  ): Promise<CdpPage> {
    this.addBlockedOrigin(options.appOrigin);
    this.sweepPages();
    const hasSize = options.width !== undefined && options.height !== undefined;
    const existing = this.pages.get(tabId);
    if (existing !== undefined && !existing.isClosed) {
      existing.lastUsed = Date.now();
      if (hasSize) {
        await existing.setLayoutViewport(options.width as number, options.height as number, options.devicePixelRatio);
      } else if (options.devicePixelRatio !== undefined) {
        await existing.setDevicePixelRatio(options.devicePixelRatio);
      }
      return existing;
    }
    let pending = this.creating.get(tabId);
    const initialViewport: CdpViewportSize = {
      width: options.width ?? DEFAULT_VIEWPORT.width,
      height: options.height ?? DEFAULT_VIEWPORT.height,
    };
    if (pending === undefined) {
      pending = this.createPage(tabId, initialViewport, hasSize, options.devicePixelRatio);
      this.creating.set(tabId, pending);
      void pending.finally(() => {
        if (this.creating.get(tabId) === pending) this.creating.delete(tabId);
      });
    }
    return pending;
  }

  releasePage(tabId: string): void {
    const page = this.pages.get(tabId);
    if (page === undefined) return;
    this.pages.delete(tabId);
    this.targetToTab.delete(page.targetId);
    page.close("The browser tab was closed.");
    if (this.conn !== null && !this.conn.isClosed) {
      void this.conn.send("Target.closeTarget", { targetId: page.targetId }).catch(() => {});
    }
  }

  private validateUrl(raw: string, appOrigin: string | undefined): string {
    const parsed = parseBrowserAddress(raw, appOrigin);
    if (!parsed.ok) {
      if (parsed.reason === "protocol") throw new CdpRequestError(400, "the sidebar browser only opens http:// and https:// URLs");
      if (parsed.reason === "credentials") throw new CdpRequestError(400, "URLs with credentials are not supported by the sidebar browser");
      if (parsed.reason === "application-origin") throw new CdpRequestError(400, "the sidebar browser cannot open the Pi Web application origin");
      throw new CdpRequestError(400, "that is not a valid browser URL");
    }
    return parsed.target.url;
  }

  async execute(request: CdpRequest, appOrigin: string | undefined): Promise<Record<string, unknown>> {
    this.addBlockedOrigin(appOrigin);
    switch (request.type) {
      case "ensure": {
        const page = await this.ensurePage(request.tabId, {
          ...(request.width === undefined ? {} : { width: request.width }),
          ...(request.height === undefined ? {} : { height: request.height }),
          ...(request.devicePixelRatio === undefined ? {} : { devicePixelRatio: request.devicePixelRatio }),
          ...(appOrigin === undefined ? {} : { appOrigin }),
        });
        if (request.url !== undefined) {
          const url = this.validateUrl(request.url, appOrigin);
          if (page.getURL() === "") {
            await page.navigateStart(url).catch(() => {});
          }
        }
        return { facts: page.facts(), viewport: page.viewport(), error: page.errorMessage() };
      }
      case "release":
        this.releasePage(request.tabId);
        return {};
      case "navigate": {
        const url = this.validateUrl(request.url, appOrigin);
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        await page.navigate(url);
        return { facts: page.facts(), viewport: page.viewport(), error: page.errorMessage() };
      }
      case "reload": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        await page.reloadPage();
        return { facts: page.facts() };
      }
      case "back": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        await page.goBackPage();
        return { facts: page.facts() };
      }
      case "forward": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        await page.goForwardPage();
        return { facts: page.facts() };
      }
      case "zoom": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        const result = await page.setZoom(request.zoomFactor);
        return result as unknown as Record<string, unknown>;
      }
      case "viewport": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        const result: BrowserViewportResult = await page.setAgentViewport({
          ...(request.width === undefined ? {} : { width: request.width }),
          ...(request.height === undefined ? {} : { height: request.height }),
          ...(request.reset === true ? { reset: true } : {}),
        });
        return result as unknown as Record<string, unknown>;
      }
      case "layout": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        await page.setLayoutViewport(request.width, request.height, request.devicePixelRatio);
        return { viewport: page.viewport() };
      }
      case "facts": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        return { facts: page.facts(), viewport: page.viewport(), error: page.errorMessage() };
      }
      case "pageInfo": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        const info: BrowserPageInfo | null = await page.readPageInfo();
        return { pageInfo: info };
      }
      case "pageAction": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        const command: BrowserCommandFields = request.command;
        const context: PageActionContext = {
          view: request.context.view,
          ...(request.context.dialogPolicy === undefined ? {} : { dialogPolicy: request.context.dialogPolicy }),
        };
        const value = await page.executePageAction(command, context);
        return { value };
      }
      case "input": {
        const page = await this.ensurePage(request.tabId, appOrigin === undefined ? {} : { appOrigin });
        const cursor = await page.dispatchManualInput(request.event);
        return cursor === null ? {} : { cursor };
      }
      default:
        throw new CdpRequestError(400, "unknown cdp command");
    }
  }


  /** Close the CDP connection and kill the Chrome process; the next command relaunches it. */
  shutdown(): void {
    if (this.conn !== null) {
      this.conn.close();
      return;
    }
    if (this.child !== null) {
      try {
        this.child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
      this.child = null;
    }
  }
}

const MANAGER_KEY = Symbol.for("pi-web:browser-cdp-manager");

export function getCdpBrowserManager(): CdpBrowserManager {
  const globalObject = globalThis as unknown as Record<symbol, CdpBrowserManager | undefined>;
  let manager = globalObject[MANAGER_KEY];
  if (manager === undefined) {
    manager = new CdpBrowserManager();
    globalObject[MANAGER_KEY] = manager;
  }
  return manager;
}

/** Origin of the Pi Web page that sent the request, for blocking app-origin access from guests. */
export function appOriginOfRequest(request: Request): string | undefined {
  try {
    const requestUrl = new URL(request.url);
    const host = request.headers.get("host");
    if (!host) return requestUrl.origin;
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim();
    const protocol = forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : requestUrl.protocol.replace(/:$/, "");
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return undefined;
  }
}

/** Stop the shared Chrome process (tests and graceful shutdown). */
export function shutdownCdpBrowser(): void {
  getCdpBrowserManager().shutdown();
}

/** Capabilities for the client carrier probe; never launches Chrome. */
export function cdpCapabilities(): CdpCapabilities {
  return getCdpBrowserManager().capabilities();
}

/** Execute one validated `/api/browser/cdp` request. */
export async function runCdpCommand(raw: unknown, appOrigin: string | undefined): Promise<Record<string, unknown>> {
  const parsed = parseCdpRequest(raw);
  if (!parsed.ok) throw new CdpRequestError(400, parsed.error);
  return getCdpBrowserManager().execute(parsed.value, appOrigin);
}

/** A long-lived NDJSON frame/state stream for one sidebar tab. */
export async function openCdpStream(
  tabId: string,
  appOrigin: string | undefined,
  signal: AbortSignal,
): Promise<Response> {
  if (!isBrowserTabId(tabId)) throw new CdpRequestError(400, "invalid browser tab id");
  const manager = getCdpBrowserManager();
  const page = await manager.ensurePage(tabId, appOrigin === undefined ? {} : { appOrigin });
  const encoder = new TextEncoder();
  let cleanup = (): void => {};
  let flush = (): void => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = (): void => {};
      let pendingFrame: Extract<CdpStreamMessage, { type: "frame" }> | null = null;
      const queued: CdpStreamMessage[] = [];
      const close = (): void => {
        if (closed) return;
        closed = true;
        pendingFrame = null;
        queued.length = 0;
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      flush = (): void => {
        if (closed) return;
        for (;;) {
          if (controller.desiredSize !== null && controller.desiredSize <= 0) return;
          const next = queued.length > 0 ? queued.shift() : pendingFrame;
          if (next === undefined || next === null) return;
          if (next.type === "frame") pendingFrame = null;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(next)}\n`));
          } catch {
            close();
            return;
          }
        }
      };
      const push = (message: CdpStreamMessage): void => {
        if (closed) return;
        if (message.type === "frame") {
          // Keep only the newest frame while the viewer is behind; Chrome keeps
          // producing frames and stale ones would otherwise queue up and arrive late.
          pendingFrame = message;
          flush();
          return;
        }
        if (message.type === "state") {
          const last = queued[queued.length - 1];
          if (last !== undefined && last.type === "state") queued[queued.length - 1] = message;
          else queued.push(message);
        } else {
          queued.push(message);
        }
        flush();
      };
      const viewer: CdpViewer = { send: push, close };
      unsubscribe = page.subscribeViewer(viewer);
      const onAbort = (): void => {
        unsubscribe();
        close();
      };
      cleanup = (): void => {
        unsubscribe();
        signal.removeEventListener("abort", onAbort);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
    },
    pull() {
      flush();
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
