/**
 * Response rewriting and the in-page runtime for the remote dev-server preview.
 *
 * The proxy serves a loopback dev server under the Pi Web origin's
 * `/browser-proxy/<token>/` prefix inside an opaque-origin sandboxed iframe:
 * relative URLs resolve under the prefix, root-relative URLs are rewritten in
 * HTML/CSS/JS and mapped at runtime, and HMR WebSockets are relayed through
 * `/browser-proxy-ws/<token>`. `installBrowserProxyRuntime` is serialized with
 * Function.prototype.toString() and must close over nothing from module scope.
 */

import { SANDBOX_STORAGE_POLYFILL_SCRIPT } from "./html-sandbox-polyfill";
import { browserProxyUrlFromParts } from "./browser-proxy-shared";

/** Text responses larger than this stream through without rewriting. */
export const MAX_BROWSER_PROXY_REWRITE_BYTES = 8 * 1024 * 1024;

function normalizedPrefix(basePath: string): string {
  return basePath.endsWith("/") ? basePath : `${basePath}/`;
}

function mapRootRelativeUrl(value: string, basePath: string, targetOrigin: string): string {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.startsWith("#")) return value;
  if (trimmed.startsWith("//")) return value;
  if (trimmed.startsWith("/") && !trimmed.startsWith("/\\")) {
    try {
      const parsed = new URL(trimmed, targetOrigin);
      return browserProxyUrlFromParts(parsed.pathname, parsed.search, parsed.hash, basePath);
    } catch {
      return `${basePath}${trimmed.slice(1)}`;
    }
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin === targetOrigin && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
      return browserProxyUrlFromParts(parsed.pathname, parsed.search, parsed.hash, basePath);
    }
  } catch {
    // Relative paths resolve against the document/CSS URL under the proxy prefix.
  }
  return value;
}

function rewriteSrcset(value: string, basePath: string, targetOrigin: string): string {
  return value.split(",").map((part) => {
    const trimmed = part.trim();
    if (trimmed === "") return part;
    const match = /^(\S+)(\s+.*)?$/.exec(trimmed);
    if (!match) return part;
    const url = mapRootRelativeUrl(match[1]!, basePath, targetOrigin);
    return `${url}${match[2] ?? ""}`;
  }).join(", ");
}

export function rewriteProxyCss(body: string, basePath: string, targetOrigin: string): string {
  const prefix = normalizedPrefix(basePath);
  let out = body.replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/g, (match, quote: string, value: string) => {
    const mapped = mapRootRelativeUrl(value, prefix, targetOrigin);
    return mapped === value ? match : `url(${quote}${mapped}${quote})`;
  });
  out = out.replace(/@import\s+(["'])([^"']+)\1/g, (match, quote: string, value: string) => {
    const mapped = mapRootRelativeUrl(value, prefix, targetOrigin);
    return mapped === value ? match : `@import ${quote}${mapped}${quote}`;
  });
  return out;
}

export function rewriteProxyJs(body: string, basePath: string, targetOrigin: string): string {
  const prefix = normalizedPrefix(basePath);
  let out = body;
  // Root-relative module specifiers: from "/x", import "/x", import("/x").
  out = out.replace(/\b(from|import)(\s*\(\s*|\s+)(["'])\/(?!\/)/g, (_match, keyword: string, gap: string, quote: string) => (
    `${keyword}${gap}${quote}${prefix}`
  ));
  // Absolute target-origin module specifiers and common dev-server asset strings.
  out = out.replace(/\b(from|import)(\s*\(\s*|\s+)(["'])(https?:\/\/[^"'\s]+)\3/g, (_match, keyword: string, gap: string, quote: string, url: string) => {
    const mapped = mapRootRelativeUrl(url, prefix, targetOrigin);
    return mapped === url ? `${keyword}${gap}${quote}${url}${quote}` : `${keyword}${gap}${quote}${mapped}${quote}`;
  });
  out = out.replace(/(["'`])\/(_next\/)/g, (_match, quote: string, rest: string) => `${quote}${prefix}${rest}`);
  out = out.replace(/(["'`])\/((?:@vite|@fs|@id|node_modules|src|assets|static|public|__nextjs)\/)/g, (_match, quote: string, rest: string) => `${quote}${prefix}${rest}`);
  return out;
}

function rewriteInlineScriptContent(html: string, basePath: string, targetOrigin: string): string {
  return html.replace(/(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi, (match, open: string, attributes: string, content: string, close: string) => {
    if (content.trim() === "") return match;
    if (/\bsrc\s*=/i.test(attributes)) return match;
    if (/\btype\s*=\s*(["']?)(?!module\b)(?:application\/(?:ld\+)?json|importmap)/i.test(attributes)) return match;
    const rewritten = rewriteProxyJs(content, basePath, targetOrigin);
    return rewritten === content ? match : `${open}${rewritten}${close}`;
  });
}

function rewriteInlineStyles(html: string, basePath: string, targetOrigin: string): string {
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (match, open: string, content: string, close: string) => {
    const rewritten = rewriteProxyCss(content, basePath, targetOrigin);
    return rewritten === content ? match : `${open}${rewritten}${close}`;
  });
}

function rewriteStyleAttributes(html: string, basePath: string, targetOrigin: string): string {
  return html.replace(/\bstyle=(["'])([\s\S]*?)\1/gi, (match, quote: string, value: string) => {
    const rewritten = rewriteProxyCss(value, basePath, targetOrigin);
    return rewritten === value ? match : `style=${quote}${rewritten}${quote}`;
  });
}

function rewriteUrlAttributes(html: string, basePath: string, targetOrigin: string): string {
  const prefix = normalizedPrefix(basePath);
  let out = html.replace(/\b(href|src|action|poster|formaction|data|cite|background)=(["'])([^"']*)\2/gi, (match, attribute: string, quote: string, value: string) => {
    const mapped = mapRootRelativeUrl(value, prefix, targetOrigin);
    return mapped === value ? match : `${attribute}=${quote}${mapped}${quote}`;
  });
  out = out.replace(/\bsrcset=(["'])([^"']*)\1/gi, (match, quote: string, value: string) => {
    const mapped = rewriteSrcset(value, prefix, targetOrigin);
    return mapped === value ? match : `srcset=${quote}${mapped}${quote}`;
  });
  return out;
}

function htmlInsertionPoint(html: string): number {
  const prologue = /^\uFEFF?(?:\s|<!--[\s\S]*?-->|<!doctype\b[^>]*>|<\?[^>]*>)*/iy.exec(html);
  const afterPrologue = prologue ? prologue[0].length : 0;
  const headRegex = /<head(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/iy;
  headRegex.lastIndex = afterPrologue;
  const head = headRegex.exec(html);
  if (head) return afterPrologue + head[0].length;
  return afterPrologue;
}

function injectProxyScripts(html: string, runtimeScript: string): string {
  if (html.includes("data-pi-web-proxy-runtime")) return html;
  const scripts = `${SANDBOX_STORAGE_POLYFILL_SCRIPT}${runtimeScript}`;
  const point = htmlInsertionPoint(html);
  return html.slice(0, point) + scripts + html.slice(point);
}

/** Install the browser-side URL mapping, runtime patches and WebSocket tunnel inside the proxy document. */
export function installBrowserProxyRuntime(prefix: string, targetOrigin: string, wsBase: string): void {
  const host = globalThis as unknown as Record<string, unknown>;
  if (host.__piWebProxyRuntime === true) return;
  host.__piWebProxyRuntime = true;

  const win = window as unknown as Record<string, unknown>;
  const prefixSlash = prefix.endsWith("/") ? prefix : `${prefix}/`;
  const prefixBare = prefixSlash.slice(0, -1);
  const rootSegment = "__pi_web_proxy_root__";
  const target = targetOrigin.replace(/\/$/, "");
  const locationOrigin = window.location.origin;
  const targetUrl = new URL(target);
  const targetWsOrigin = `${targetUrl.protocol === "https:" ? "wss:" : "ws:"}//${targetUrl.host}`;
  const origFetch = (window.fetch.bind(window) as typeof fetch);
  const RealWebSocket = window.WebSocket;
  const pendingTimers = new Set<number>();

  function proxiedPath(pathname: string): string {
    const trimmed = pathname.replace(/^\//, "");
    if (trimmed === "" || trimmed.endsWith("/")) return `${prefixSlash}${trimmed}${rootSegment}`;
    return `${prefixSlash}${trimmed}`;
  }

  function mapSameOriginUrl(raw: string, base?: string): string {
    try {
      const parsed = new URL(String(raw), base ?? window.location.href);
      if (parsed.origin === locationOrigin) {
        if (parsed.pathname === prefixBare || parsed.pathname.startsWith(prefixSlash)) return String(raw);
        if (parsed.pathname === wsBase || parsed.pathname.startsWith(`${wsBase}/`)) return String(raw);
        return `${proxiedPath(parsed.pathname)}${parsed.search}${parsed.hash}`;
      }
      if (parsed.origin === target) {
        return `${proxiedPath(parsed.pathname)}${parsed.search}${parsed.hash}`;
      }
    } catch {
      // Leave malformed and non-HTTP URLs to the browser.
    }
    return String(raw);
  }

  function originalFromProxyUrl(raw: string): string | null {
    try {
      const parsed = new URL(raw, window.location.href);
      if (parsed.origin !== locationOrigin) return null;
      if (!parsed.pathname.startsWith(prefixSlash)) return null;
      const rest = parsed.pathname.slice(prefixSlash.length);
      let targetPath = `/${rest}`;
      if (rest === "" || rest === rootSegment) targetPath = "/";
      else if (rest.endsWith(`/${rootSegment}`)) targetPath = `/${rest.slice(0, -(rootSegment.length + 1))}/`;
      return `${target}${targetPath}${parsed.search}${parsed.hash}`;
    } catch {
      return null;
    }
  }

  function mapSrcset(value: string): string {
    return value.split(",").map((part) => {
      const trimmed = part.trim();
      if (trimmed === "") return part;
      const match = /^(\S+)(\s+.*)?$/.exec(trimmed);
      if (!match) return part;
      return `${mapSameOriginUrl(match[1]!)}${match[2] ?? ""}`;
    }).join(", ");
  }

  function rewriteCssText(value: string): string {
    return value.replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/g, (match, quote: string, url: string) => {
      const mapped = mapSameOriginUrl(url);
      return mapped === url ? match : `url(${quote}${mapped}${quote})`;
    });
  }

  function replaceFunction(targetObject: Record<string, unknown>, name: string, make: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown): void {
    const original = targetObject[name];
    if (typeof original !== "function") return;
    targetObject[name] = make(original as (...args: unknown[]) => unknown);
  }

  function installFetch(): void {
    replaceFunction(win, "fetch", (original) => function(this: unknown, input: unknown, init?: unknown): Promise<Response> {
      let nextInput = input;
      if (typeof input === "string" || input instanceof URL) {
        nextInput = mapSameOriginUrl(String(input));
      } else if (typeof Request !== "undefined" && input instanceof Request) {
        const mapped = mapSameOriginUrl(input.url);
        if (mapped !== input.url) nextInput = new Request(mapped, input);
      }
      return original.call(this ?? window, nextInput, init) as Promise<Response>;
    });
  }

  function installNetworkApis(): void {
    const xhrProto = XMLHttpRequest.prototype as unknown as Record<string, unknown>;
    replaceFunction(xhrProto, "open", (original) => function(this: unknown, ...args: unknown[]) {
      if (args.length >= 2) args[1] = mapSameOriginUrl(String(args[1]));
      return original.apply(this, args);
    });

    const realEventSource = win.EventSource as (new (...args: unknown[]) => EventSource) | undefined;
    if (typeof realEventSource === "function") {
      const PatchedEventSource = function EventSource(this: unknown, url: string | URL, config?: EventSourceInit): EventSource {
        return Reflect.construct(realEventSource, [mapSameOriginUrl(String(url)), config]) as EventSource;
      };
      PatchedEventSource.prototype = realEventSource.prototype;
      Object.defineProperty(PatchedEventSource.prototype, "constructor", { value: PatchedEventSource, configurable: true });
      win.EventSource = PatchedEventSource;
    }

    const realWorker = win.Worker as (new (...args: unknown[]) => Worker) | undefined;
    if (typeof realWorker === "function") {
      const PatchedWorker = function Worker(this: unknown, url: string | URL, options?: WorkerOptions): Worker {
        return Reflect.construct(realWorker, [mapSameOriginUrl(String(url)), options]) as Worker;
      };
      PatchedWorker.prototype = realWorker.prototype;
      Object.defineProperty(PatchedWorker.prototype, "constructor", { value: PatchedWorker, configurable: true });
      win.Worker = PatchedWorker;
    }

    const navigatorObject = navigator as unknown as Record<string, unknown>;
    const sendBeacon = navigatorObject.sendBeacon;
    if (typeof sendBeacon === "function") {
      navigatorObject.sendBeacon = function sendBeaconPatched(this: unknown, ...args: unknown[]) {
        if (args.length >= 1) args[0] = mapSameOriginUrl(String(args[0]));
        return (sendBeacon as (...values: unknown[]) => unknown).apply(this, args);
      };
    }
  }

  function bytesToBase64(bytes: Uint8Array): string {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
    }
    return btoa(binary);
  }

  function base64ToBytes(value: string): Uint8Array {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function mapWsUrl(raw: string): string | null {
    try {
      const parsed = new URL(raw, window.location.href);
      if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
      const sameHost = parsed.host === window.location.host;
      const sameTarget = parsed.origin === targetWsOrigin;
      const loopbackTargetPort = parsed.port === targetUrl.port
        && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]" || parsed.hostname === targetUrl.hostname);
      if (!sameHost && !sameTarget && !loopbackTargetPort) return null;
      let targetPath = parsed.pathname;
      if (parsed.origin === locationOrigin && targetPath.startsWith(prefixSlash)) {
        targetPath = `/${targetPath.slice(prefixSlash.length)}`;
        if (targetPath === `/${rootSegment}`) targetPath = "/";
        else if (targetPath.endsWith(`/${rootSegment}`)) targetPath = targetPath.slice(0, -rootSegment.length);
      }
      return `${wsBase}?path=${encodeURIComponent(targetPath + parsed.search)}`;
    } catch {
      return null;
    }
  }

  type TunnelListener = (event: Record<string, unknown>) => void;

  class TunnelWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    readonly url: string;
    readyState = 0;
    binaryType = "blob";
    protocol = "";
    extensions = "";
    bufferedAmount = 0;
    onopen: TunnelListener | null = null;
    onmessage: TunnelListener | null = null;
    onerror: TunnelListener | null = null;
    onclose: TunnelListener | null = null;
    private sid: string | null = null;
    private readonly listeners: Record<string, TunnelListener[]> = {};
    private readonly queue: unknown[] = [];
    private readonly abort = new AbortController();
    private readonly tunnelUrl: string;

    constructor(url: string, tunnelUrl: string) {
      this.url = url;
      this.tunnelUrl = tunnelUrl;
      this.connect();
    }

    addEventListener(type: string, listener: TunnelListener): void {
      (this.listeners[type] ??= []).push(listener);
    }

    removeEventListener(type: string, listener: TunnelListener): void {
      const list = this.listeners[type];
      if (!list) return;
      const index = list.indexOf(listener);
      if (index >= 0) list.splice(index, 1);
    }

    private emit(type: string, event: Record<string, unknown>): void {
      const handler = (this as unknown as Record<string, unknown>)[`on${type}`];
      if (typeof handler === "function") {
        try {
          (handler as TunnelListener).call(this, event);
        } catch (error) {
          setTimeout(() => { throw error; }, 0);
        }
      }
      const list = this.listeners[type];
      if (!list) return;
      for (const listener of [...list]) {
        try {
          listener.call(this, event);
        } catch (error) {
          setTimeout(() => { throw error; }, 0);
        }
      }
    }

    private messageEvent(data: unknown): Record<string, unknown> {
      if (typeof MessageEvent !== "undefined") {
        try {
          return new MessageEvent("message", { data, origin: locationOrigin }) as unknown as Record<string, unknown>;
        } catch {
          // fall through
        }
      }
      return { type: "message", data, origin: locationOrigin };
    }

    private connect(): void {
      origFetch(this.tunnelUrl, { signal: this.abort.signal, cache: "no-store" }).then(async (response) => {
        if (!response.ok || response.body === null) throw new Error(`tunnel ${response.status}`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let index = buffer.indexOf("\n");
          while (index >= 0) {
            const line = buffer.slice(0, index);
            buffer = buffer.slice(index + 1);
            if (line !== "") this.handleLine(line);
            index = buffer.indexOf("\n");
          }
        }
        if (this.readyState !== 3) {
          this.readyState = 3;
          this.emit("close", { type: "close", code: 1006, reason: "", wasClean: false });
        }
      }).catch(() => {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.emit("error", { type: "error" });
        this.emit("close", { type: "close", code: 1006, reason: "", wasClean: false });
      });
    }

    private handleLine(line: string): void {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = message.t;
      if (type === "o") {
        this.sid = typeof message.sid === "string" ? message.sid : null;
        this.readyState = 1;
        this.emit("open", { type: "open" });
        const queued = this.queue.splice(0, this.queue.length);
        for (const item of queued) this.send(item);
        return;
      }
      if (type === "s") {
        this.emit("message", this.messageEvent(String(message.d ?? "")));
        return;
      }
      if (type === "b") {
        const bytes = base64ToBytes(String(message.d ?? ""));
        const data = this.binaryType === "arraybuffer" ? bytes.buffer : new Blob([new Uint8Array(bytes).buffer]);
        this.emit("message", this.messageEvent(data));
        return;
      }
      if (type === "e") {
        this.emit("error", { type: "error" });
        return;
      }
      if (type === "c") {
        if (this.readyState === 3) return;
        this.readyState = 3;
        const code = typeof message.code === "number" ? message.code : 1000;
        this.emit("close", { type: "close", code, reason: String(message.reason ?? ""), wasClean: code === 1000 });
      }
    }

    private sendBody(body: string): void {
      if (this.sid === null) return;
      void origFetch(`${wsBase}?sid=${encodeURIComponent(this.sid)}&op=send`, {
        method: "POST",
        body,
        headers: { "content-type": "text/plain" },
        keepalive: true,
      }).catch(() => {});
    }

    send(data: unknown): void {
      if (this.readyState === 0) {
        this.queue.push(data);
        return;
      }
      if (this.readyState !== 1) return;
      if (typeof data === "string") {
        this.sendBody(`s:${data}`);
        return;
      }
      if (data instanceof ArrayBuffer) {
        this.sendBody(`b:${bytesToBase64(new Uint8Array(data))}`);
        return;
      }
      if (ArrayBuffer.isView(data)) {
        this.sendBody(`b:${bytesToBase64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))}`);
        return;
      }
      if (typeof Blob !== "undefined" && data instanceof Blob) {
        void data.arrayBuffer().then((buffer) => this.sendBody(`b:${bytesToBase64(new Uint8Array(buffer))}`)).catch(() => {});
        return;
      }
      this.sendBody(`s:${String(data)}`);
    }

    close(code?: number, reason?: string): void {
      if (this.readyState === 2 || this.readyState === 3) return;
      this.readyState = 2;
      if (this.sid !== null) {
        void origFetch(`${wsBase}?sid=${encodeURIComponent(this.sid)}&op=close`, {
          method: "POST",
          headers: { "content-type": "text/plain" },
          keepalive: true,
        }).catch(() => {});
      }
      this.sid = null;
      this.abort.abort();
      this.readyState = 3;
      this.emit("close", { type: "close", code: code ?? 1000, reason: reason ?? "", wasClean: true });
    }
  }

  function installWebSocket(): void {
    const ProxyWebSocket = function WebSocketPatched(this: unknown, url: string | URL, protocols?: string | string[]): WebSocket {
      const mapped = mapWsUrl(String(url));
      if (mapped === null) {
        return protocols === undefined ? new RealWebSocket(url) : new RealWebSocket(url, protocols);
      }
      return new TunnelWebSocket(String(url), mapped) as unknown as WebSocket;
    } as unknown as typeof WebSocket;
    const proxyRecord = ProxyWebSocket as unknown as Record<string, unknown>;
    proxyRecord.CONNECTING = 0;
    proxyRecord.OPEN = 1;
    proxyRecord.CLOSING = 2;
    proxyRecord.CLOSED = 3;
    proxyRecord.prototype = TunnelWebSocket.prototype;
    win.WebSocket = ProxyWebSocket;
  }

  function installDomUrlMapping(): void {
    const urlAttributes = new Set(["src", "href", "action", "poster", "formaction", "data", "cite", "background", "srcset"]);
    const elementProto = Element.prototype as unknown as Record<string, unknown>;
    replaceFunction(elementProto, "setAttribute", (original) => function(this: unknown, ...args: unknown[]) {
      const name = String(args[0] ?? "").toLowerCase();
      if (args.length >= 2 && urlAttributes.has(name) && typeof args[1] === "string") {
        args[1] = name === "srcset" ? mapSrcset(args[1]) : mapSameOriginUrl(args[1]);
      }
      return original.apply(this, args);
    });
    replaceFunction(elementProto, "setAttributeNS", (original) => function(this: unknown, ...args: unknown[]) {
      const name = String(args[1] ?? "").toLowerCase().replace(/^.*:/, "");
      if (args.length >= 3 && urlAttributes.has(name) && typeof args[2] === "string") {
        args[2] = name === "srcset" ? mapSrcset(args[2]) : mapSameOriginUrl(args[2]);
      }
      return original.apply(this, args);
    });

    function patchUrlProperty(proto: object | undefined, prop: string, options: { srcset?: boolean; css?: boolean } = {}): void {
      if (!proto) return;
      const descriptor = Object.getOwnPropertyDescriptor(proto, prop);
      if (!descriptor || typeof descriptor.get !== "function" || typeof descriptor.set !== "function") return;
      const originalGet = descriptor.get;
      const originalSet = descriptor.set;
      try {
        Object.defineProperty(proto, prop, {
          configurable: true,
          enumerable: descriptor.enumerable,
          get: originalGet,
          set(this: unknown, value: unknown) {
            let nextValue = value;
            if (typeof value === "string") {
              if (options.css) nextValue = rewriteCssText(value);
              else if (options.srcset) nextValue = mapSrcset(value);
              else nextValue = mapSameOriginUrl(value);
            }
            originalSet.call(this, nextValue);
          },
        });
      } catch {
        // Some engines expose non-configurable accessors; setAttribute handles the rest.
      }
    }

    const htmlWindow = window as unknown as Record<string, { prototype: object } | undefined>;
    patchUrlProperty(htmlWindow.HTMLImageElement?.prototype, "src");
    patchUrlProperty(htmlWindow.HTMLScriptElement?.prototype, "src");
    patchUrlProperty(htmlWindow.HTMLLinkElement?.prototype, "href");
    patchUrlProperty(htmlWindow.HTMLIFrameElement?.prototype, "src");
    patchUrlProperty(htmlWindow.HTMLMediaElement?.prototype, "src");
    patchUrlProperty(htmlWindow.HTMLSourceElement?.prototype, "src");
    patchUrlProperty(htmlWindow.HTMLSourceElement?.prototype, "srcset", { srcset: true });
    patchUrlProperty(htmlWindow.HTMLFormElement?.prototype, "action");
    patchUrlProperty(htmlWindow.HTMLAnchorElement?.prototype, "href");
    patchUrlProperty(htmlWindow.HTMLObjectElement?.prototype, "data");
    patchUrlProperty(htmlWindow.HTMLEmbedElement?.prototype, "src");

    const styleProto = CSSStyleDeclaration.prototype as unknown as Record<string, unknown>;
    replaceFunction(styleProto, "setProperty", (original) => function(this: unknown, ...args: unknown[]) {
      if (args.length >= 2 && typeof args[1] === "string") args[1] = rewriteCssText(args[1]);
      return original.apply(this, args);
    });
    for (const prop of ["backgroundImage", "maskImage", "background", "mask", "listStyleImage", "borderImageSource"]) {
      patchUrlProperty(CSSStyleDeclaration.prototype, prop, { css: true });
    }
    const sheetProto = CSSStyleSheet.prototype as unknown as Record<string, unknown>;
    replaceFunction(sheetProto, "insertRule", (original) => function(this: unknown, ...args: unknown[]) {
      if (args.length >= 1 && typeof args[0] === "string") args[0] = rewriteCssText(args[0]);
      return original.apply(this, args);
    });
  }

  function installNavigationBridge(): void {
    function originalHref(): string | null {
      return originalFromProxyUrl(window.location.href);
    }
    function reportLocation(): void {
      const url = originalHref();
      if (url === null) return;
      try {
        window.parent.postMessage({ type: "pi-web-browser-proxy-location", url, title: document.title }, "*");
      } catch {
        // The parent can be gone while the tab unloads.
      }
    }
    function scheduleReport(): void {
      const timer = window.setTimeout(() => {
        pendingTimers.delete(timer);
        reportLocation();
      }, 50);
      pendingTimers.add(timer);
    }
    window.addEventListener("load", scheduleReport);
    window.addEventListener("popstate", scheduleReport);
    window.addEventListener("hashchange", scheduleReport);
    const historyProto = History.prototype as unknown as Record<string, unknown>;
    replaceFunction(historyProto, "pushState", (original) => function(this: unknown, ...args: unknown[]) {
      const result = original.apply(this, args);
      scheduleReport();
      return result;
    });
    replaceFunction(historyProto, "replaceState", (original) => function(this: unknown, ...args: unknown[]) {
      const result = original.apply(this, args);
      scheduleReport();
      return result;
    });
    if (typeof MutationObserver !== "undefined" && document.head) {
      const observer = new MutationObserver(() => scheduleReport());
      observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    }

    document.addEventListener("click", (event) => {
      const eventTarget = event.target;
      const anchor = eventTarget instanceof Element ? eventTarget.closest("a[href]") as HTMLAnchorElement | null : null;
      if (!anchor) return;
      const rawHref = anchor.getAttribute("href") ?? "";
      if (rawHref === "" || rawHref.startsWith("#")) return;
      const resolved = anchor.href;
      const mapped = mapSameOriginUrl(resolved);
      const originalUrl = originalFromProxyUrl(resolved) ?? originalFromProxyUrl(mapped);
      const wantsNewTab = anchor.target === "_blank" || anchor.target === "_new" || event.metaKey || event.ctrlKey || event.shiftKey;
      if (wantsNewTab && originalUrl !== null) {
        if (window.parent !== window) {
          event.preventDefault();
          try {
            window.parent.postMessage({ type: "pi-web-browser-open", url: originalUrl }, "*");
          } catch {
            // ignore
          }
          return;
        }
        // A top-level Electron guest opens popups through its native handler.
        if (mapped !== resolved) anchor.setAttribute("href", mapped);
        return;
      }
      if (mapped !== resolved) {
        event.preventDefault();
        window.location.href = mapped;
      }
    }, true);
  }

  installFetch();
  installNetworkApis();
  installWebSocket();
  installDomUrlMapping();
  installNavigationBridge();
}

export function browserProxyRuntimeScript(basePath: string, targetOrigin: string, wsBase: string): string {
  return `<script data-pi-web-proxy-runtime="1">(${installBrowserProxyRuntime.toString()})(${JSON.stringify(normalizedPrefix(basePath))},${JSON.stringify(targetOrigin)},${JSON.stringify(wsBase)});</script>`;
}

/** Rewrite one HTML response for the token-scoped proxy prefix and install the runtime. */
export function rewriteProxyHtml(html: string, basePath: string, targetOrigin: string, wsBase: string): string {
  const prefix = normalizedPrefix(basePath);
  let out = rewriteUrlAttributes(html, prefix, targetOrigin);
  out = rewriteStyleAttributes(out, prefix, targetOrigin);
  out = rewriteInlineStyles(out, prefix, targetOrigin);
  out = rewriteInlineScriptContent(out, prefix, targetOrigin);
  out = injectProxyScripts(out, browserProxyRuntimeScript(prefix, targetOrigin, wsBase));
  return out;
}
