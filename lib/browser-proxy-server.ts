/**
 * Server-side capability tokens, HTTP reverse proxy and WebSocket relay for
 * previewing loopback dev servers from a remote Pi Web browser.
 *
 * The proxy is an allow-listed loopback/private-network forwarder reached only
 * through an unguessable token minted by an authenticated Pi Web API request.
 * Cookies and Pi Web credentials are never forwarded; Pi Web's own HTML is
 * wrapped in an opaque-origin sandbox iframe on the client, so proxied page
 * script cannot use the application origin's API access.
 */

import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import {
  BROWSER_PROXY_PATH_PREFIX,
  BROWSER_PROXY_ROOT_SEGMENT,
  BROWSER_PROXY_WS_PATH_PREFIX,
  browserProxyBasePath,
  browserProxyUrlFromParts,
  browserProxyWsPath,
  isLoopbackHostname,
  normalizeProxyHostname,
} from "./browser-proxy-shared";
import { MAX_BROWSER_PROXY_REWRITE_BYTES, rewriteProxyCss, rewriteProxyHtml, rewriteProxyJs } from "./browser-proxy-rewrite";
import { readBodyWithinLimit, RequestBodyTooLargeError } from "./bounded-form-data";
import { MAX_BROWSER_URL_LENGTH } from "./browser-url";

export const BROWSER_PROXY_TTL_MS = 8 * 60 * 60 * 1000;
export const MAX_BROWSER_PROXY_TARGETS = 128;
export const MAX_BROWSER_PROXY_WS_CONNECTIONS = 64;
const MAX_BROWSER_PROXY_WS_PATH_LENGTH = 4096;
const MAX_BROWSER_PROXY_WS_MESSAGE_BYTES = 4 * 1024 * 1024;
const MAX_BROWSER_PROXY_WS_PENDING_MESSAGES = 256;

interface ProxyTargetEntry {
  token: string;
  targetOrigin: string;
  expiresAt: number;
}

interface ProxyTargetStore {
  byToken: Map<string, ProxyTargetEntry>;
  byOrigin: Map<string, string>;
}

const TARGET_STORE_KEY = Symbol.for("pi-web:browser-proxy-targets");
const WS_STORE_KEY = Symbol.for("pi-web:browser-proxy-ws");

function targetStore(): ProxyTargetStore {
  const globalObject = globalThis as unknown as Record<symbol, ProxyTargetStore | undefined>;
  let store = globalObject[TARGET_STORE_KEY];
  if (!store) {
    store = { byToken: new Map(), byOrigin: new Map() };
    globalObject[TARGET_STORE_KEY] = store;
  }
  return store;
}

function nowMs(): number {
  return Date.now();
}

function pruneTargetStore(store: ProxyTargetStore, currentTime: number): void {
  for (const [token, entry] of store.byToken) {
    if (entry.expiresAt > currentTime) continue;
    store.byToken.delete(token);
    if (store.byOrigin.get(entry.targetOrigin) === token) store.byOrigin.delete(entry.targetOrigin);
  }
  while (store.byToken.size > MAX_BROWSER_PROXY_TARGETS) {
    const oldest = store.byToken.values().next().value as ProxyTargetEntry | undefined;
    if (!oldest) break;
    store.byToken.delete(oldest.token);
    if (store.byOrigin.get(oldest.targetOrigin) === oldest.token) store.byOrigin.delete(oldest.targetOrigin);
  }
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

function privateIpv4(host: string): boolean {
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts as [number, number, number, number];
  return a === 10
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || (a === 100 && b >= 64 && b <= 127);
}

/** Server-local dev servers: loopback, private/link-local IPs, `.local` and bare LAN names. */
export function isProxyableTargetHostname(hostname: string): boolean {
  const host = normalizeProxyHostname(hostname);
  if (isLoopbackHostname(host)) return true;
  if (host.endsWith(".local")) return true;
  const family = isIP(host);
  if (family === 4) return privateIpv4(host);
  if (family === 6) return host === "::1" || /^(?:fc|fd|fe[89ab])/i.test(host);
  return /^[^.:]+$/.test(host);
}

export interface BrowserProxyTargetResult {
  ok: true;
  token: string;
  baseUrl: string;
  targetOrigin: string;
}

export type BrowserProxyTargetFailure = { ok: false; error: string };

export function createBrowserProxyTarget(
  input: unknown,
  options: { appOrigin?: string; serverPort?: string } = {},
): BrowserProxyTargetResult | BrowserProxyTargetFailure {
  if (typeof input !== "string" || input.trim() === "") return { ok: false, error: "A target URL is required" };
  if (input.length > MAX_BROWSER_URL_LENGTH) return { ok: false, error: "Target URL is too long" };
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, error: "Invalid target URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "Only HTTP(S) dev servers can be previewed" };
  if (url.username !== "" || url.password !== "") return { ok: false, error: "URLs with credentials cannot be previewed" };
  if (!isProxyableTargetHostname(url.hostname)) return { ok: false, error: "Only loopback or local-network dev server addresses can use the remote preview proxy" };
  const origin = url.origin;
  if (options.appOrigin && options.appOrigin !== "null") {
    try {
      if (new URL(options.appOrigin).origin === origin) return { ok: false, error: "The Pi Web application origin cannot be proxied" };
    } catch {
      // ignore an unusable app origin
    }
  }
  if (options.serverPort && isLoopbackHostname(url.hostname)) {
    const targetPort = url.port !== "" ? url.port : (url.protocol === "https:" ? "443" : "80");
    if (targetPort === options.serverPort) return { ok: false, error: "The Pi Web server port cannot be proxied to itself" };
  }

  const currentTime = nowMs();
  const store = targetStore();
  pruneTargetStore(store, currentTime);
  const existingToken = store.byOrigin.get(origin);
  if (existingToken) {
    const existing = store.byToken.get(existingToken);
    if (existing && existing.expiresAt > currentTime) {
      existing.expiresAt = currentTime + BROWSER_PROXY_TTL_MS;
      return { ok: true, token: existing.token, baseUrl: browserProxyBasePath(existing.token), targetOrigin: origin };
    }
  }
  const token = randomBytes(18).toString("base64url");
  const entry: ProxyTargetEntry = { token, targetOrigin: origin, expiresAt: currentTime + BROWSER_PROXY_TTL_MS };
  store.byToken.set(token, entry);
  store.byOrigin.set(origin, token);
  pruneTargetStore(store, currentTime);
  return { ok: true, token, baseUrl: browserProxyBasePath(token), targetOrigin: origin };
}

export function getBrowserProxyTarget(token: string): ProxyTargetEntry | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  const currentTime = nowMs();
  const store = targetStore();
  const entry = store.byToken.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= currentTime) {
    store.byToken.delete(token);
    if (store.byOrigin.get(entry.targetOrigin) === token) store.byOrigin.delete(entry.targetOrigin);
    return null;
  }
  entry.expiresAt = currentTime + BROWSER_PROXY_TTL_MS;
  return entry;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Accel-Buffering": "no",
};

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const STRIPPED_RESPONSE_HEADERS = new Set([
  ...HOP_BY_HOP_HEADERS,
  "content-length",
  "content-encoding",
  "set-cookie",
  "x-frame-options",
  "content-security-policy",
  "content-security-policy-report-only",
  "access-control-allow-origin",
  "cache-control",
  "referrer-policy",
]);

function proxyTextResponse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export function browserProxyOptionsResponse(request: Request): Response {
  const requestedHeaders = request.headers.get("access-control-request-headers");
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": requestedHeaders ?? "*",
      "Access-Control-Max-Age": "600",
    },
  });
}

/** Reconstruct the upstream URL from a request path under `/browser-proxy/<token>/`. */
export function browserProxyUpstreamUrl(requestUrl: string, token: string, targetOrigin: string): URL | null {
  let parsedRequest: URL;
  try {
    parsedRequest = new URL(requestUrl);
  } catch {
    return null;
  }
  const prefix = `${BROWSER_PROXY_PATH_PREFIX}/${token}`;
  const pathname = parsedRequest.pathname;
  if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
  const rest = pathname.slice(prefix.length) || "/";
  if (!rest.startsWith("/") || rest.startsWith("//")) return null;
  let upstreamPath = rest;
  if (rest === `/${BROWSER_PROXY_ROOT_SEGMENT}`) upstreamPath = "/";
  else if (rest.endsWith(`/${BROWSER_PROXY_ROOT_SEGMENT}`)) {
    upstreamPath = `${rest.slice(0, -(BROWSER_PROXY_ROOT_SEGMENT.length + 1))}/`;
  }
  try {
    // Concatenate rather than URL-resolving so an upstream path can never change the target authority.
    const upstream = new URL(`${targetOrigin.replace(/\/$/, "")}${upstreamPath}${parsedRequest.search}`);
    if (upstream.origin !== targetOrigin.replace(/\/$/, "")) return null;
    return upstream;
  } catch {
    return null;
  }
}

function rewriteLocationHeader(location: string, upstreamUrl: URL, targetOrigin: string, basePath: string): string {
  try {
    const resolved = new URL(location, upstreamUrl.href);
    if (resolved.origin === targetOrigin) {
      return browserProxyUrlFromParts(resolved.pathname, resolved.search, resolved.hash, basePath);
    }
  } catch {
    // Leave malformed locations to the browser.
  }
  return location;
}

function isRewritableText(contentType: string): "html" | "css" | "js" | null {
  if (/\btext\/html\b/i.test(contentType) || /\bapplication\/xhtml\+xml\b/i.test(contentType)) return "html";
  if (/\btext\/css\b/i.test(contentType)) return "css";
  if (/\b(?:javascript|ecmascript)\b/i.test(contentType)) return "js";
  return null;
}

function upstreamFetchHeaders(request: Request): Headers {
  const headers = new Headers();
  const forward = ["accept", "accept-language", "cache-control", "content-type", "range", "if-range", "user-agent", "x-requested-with"];
  for (const name of forward) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

/** Forward one HTTP request from the sandboxed proxy iframe to its loopback target. */
export async function handleBrowserProxyRequest(request: Request, token: string): Promise<Response> {
  if (request.method === "OPTIONS") return browserProxyOptionsResponse(request);
  const entry = getBrowserProxyTarget(token);
  if (!entry) return proxyTextResponse(404, "Browser preview link is no longer valid; reload the browser tab.");
  const targetOrigin = entry.targetOrigin;
  const upstreamUrl = browserProxyUpstreamUrl(request.url, token, targetOrigin);
  if (!upstreamUrl) return proxyTextResponse(400, "Invalid browser preview path");
  const basePath = browserProxyBasePath(token);
  const wsBase = browserProxyWsPath(token);

  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers: upstreamFetchHeaders(request),
    redirect: "manual",
    signal: request.signal,
    cache: "no-store",
  };
  if (request.method !== "GET" && request.method !== "HEAD" && request.body !== null) {
    init.body = request.body;
    init.duplex = "half";
  }

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl.href, init);
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499, headers: CORS_HEADERS });
    const message = error instanceof Error ? error.message : String(error);
    return proxyTextResponse(502, `Browser preview could not reach ${targetOrigin}: ${message}`);
  }

  const headers = new Headers();
  for (const [name, value] of upstream.headers) {
    if (STRIPPED_RESPONSE_HEADERS.has(name.toLowerCase())) continue;
    if (name.toLowerCase() === "location") continue;
    headers.set(name, value);
  }
  for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
  const location = upstream.headers.get("location");
  if (location !== null) headers.set("location", rewriteLocationHeader(location, upstreamUrl, targetOrigin, basePath));

  const status = upstream.status;
  if (request.method === "HEAD" || status === 204 || status === 205 || status === 304) {
    return new Response(null, { status, headers });
  }

  const contentType = upstream.headers.get("content-type") ?? "";
  const rewriteKind = status === 206 ? null : isRewritableText(contentType);
  if (rewriteKind !== null) {
    const declaredLength = Number(upstream.headers.get("content-length") ?? "");
    if (!Number.isSafeInteger(declaredLength) || declaredLength <= MAX_BROWSER_PROXY_REWRITE_BYTES) {
      try {
        const raw = new Uint8Array(await upstream.arrayBuffer());
        if (raw.byteLength <= MAX_BROWSER_PROXY_REWRITE_BYTES) {
          const text = new TextDecoder("utf-8").decode(raw);
          let rewritten: string;
          if (rewriteKind === "html") rewritten = rewriteProxyHtml(text, basePath, targetOrigin, wsBase);
          else if (rewriteKind === "css") rewritten = rewriteProxyCss(text, basePath, targetOrigin);
          else rewritten = rewriteProxyJs(text, basePath, targetOrigin);
          return new Response(new TextEncoder().encode(rewritten), { status, headers });
        }
        return new Response(raw, { status, headers });
      } catch (error) {
        if (request.signal.aborted) return new Response(null, { status: 499, headers: CORS_HEADERS });
        const message = error instanceof Error ? error.message : String(error);
        return proxyTextResponse(502, `Browser preview could not read ${targetOrigin}: ${message}`);
      }
    }
  }

  return new Response(upstream.body, { status, headers });
}

interface ProxyWsConnection {
  sid: string;
  token: string;
  targetOrigin: string;
  ws: WebSocket;
  encoder: TextEncoder;
  controller: ReadableStreamDefaultController<Uint8Array>;
  wsOpen: boolean;
  closed: boolean;
  pending: Array<{ text: string } | { binary: Buffer }>;
}

interface ProxyWsStore {
  connections: Map<string, ProxyWsConnection>;
}

function wsStore(): ProxyWsStore {
  const globalObject = globalThis as unknown as Record<symbol, ProxyWsStore | undefined>;
  let store = globalObject[WS_STORE_KEY];
  if (!store) {
    store = { connections: new Map() };
    globalObject[WS_STORE_KEY] = store;
  }
  return store;
}

function encodeWsLine(value: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(value)}\n`);
}

function wsTargetUrl(targetOrigin: string, path: string): string | null {
  if (path.length === 0 || path.length > MAX_BROWSER_PROXY_WS_PATH_LENGTH) return null;
  if (!path.startsWith("/") || /[\r\n\0]/.test(path)) return null;
  try {
    const origin = new URL(targetOrigin);
    const wsOrigin = `${origin.protocol === "https:" ? "wss:" : "ws:"}//${origin.host}`;
    const parsed = new URL(`${wsOrigin}${path}`);
    if (`${parsed.protocol}//${parsed.host}` !== wsOrigin) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function sendWsControl(connection: ProxyWsConnection, line: Uint8Array): void {
  if (connection.closed) return;
  try {
    connection.controller.enqueue(line);
  } catch {
    connection.closed = true;
  }
}

function closeWsConnection(connection: ProxyWsConnection): void {
  if (connection.closed) return;
  connection.closed = true;
  const store = wsStore();
  if (store.connections.get(connection.sid) === connection) store.connections.delete(connection.sid);
  try {
    connection.ws.close();
  } catch {
    // already closed
  }
  try {
    connection.controller.close();
  } catch {
    // stream already closed or errored
  }
}

function wsMessageLine(data: unknown): Uint8Array | Promise<Uint8Array> | null {
  if (typeof data === "string") return encodeWsLine({ t: "s", d: data });
  let buffer: Buffer | null = null;
  if (data instanceof ArrayBuffer) buffer = Buffer.from(data);
  else if (ArrayBuffer.isView(data)) buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  else if (typeof Blob !== "undefined" && data instanceof Blob) {
    return data.arrayBuffer().then((value) => encodeWsLine({ t: "b", d: Buffer.from(value).toString("base64") }));
  }
  if (buffer === null) return null;
  return encodeWsLine({ t: "b", d: buffer.toString("base64") });
}

/** Relay one target WebSocket (dev-server HMR/events) over an HTTP NDJSON stream. */
export function handleBrowserProxyWsStream(request: Request, token: string): Response {
  if (request.method === "OPTIONS") return browserProxyOptionsResponse(request);
  const entry = getBrowserProxyTarget(token);
  if (!entry) return proxyTextResponse(404, "Browser preview websocket link is no longer valid; reload the browser tab.");
  const path = new URL(request.url).searchParams.get("path") ?? "";
  const wsUrl = wsTargetUrl(entry.targetOrigin, path);
  if (wsUrl === null) return proxyTextResponse(400, "Invalid browser preview websocket path");
  if (typeof WebSocket !== "function") return proxyTextResponse(501, "WebSocket relay is unavailable in this Node runtime");
  const sid = randomBytes(12).toString("base64url");

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
        ws.binaryType = "arraybuffer";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        controller.enqueue(encodeWsLine({ t: "e" }));
        controller.enqueue(encodeWsLine({ t: "c", code: 1006, reason: message }));
        controller.close();
        return;
      }
      const connection: ProxyWsConnection = {
        sid,
        token,
        targetOrigin: entry.targetOrigin,
        ws,
        encoder,
        controller,
        wsOpen: false,
        closed: false,
        pending: [],
      };
      const store = wsStore();
      if (store.connections.size >= MAX_BROWSER_PROXY_WS_CONNECTIONS) {
        try {
          ws.close();
        } catch {
          // ignore
        }
        controller.enqueue(encodeWsLine({ t: "e" }));
        controller.enqueue(encodeWsLine({ t: "c", code: 1013, reason: "too many preview connections" }));
        controller.close();
        return;
      }
      store.connections.set(sid, connection);
      try {
        controller.enqueue(encodeWsLine({ t: "o", sid }));
      } catch {
        closeWsConnection(connection);
        return;
      }

      ws.addEventListener("open", () => {
        connection.wsOpen = true;
        const queued = connection.pending.splice(0, connection.pending.length);
        for (const item of queued) {
          try {
            if ("text" in item) ws.send(item.text);
            else ws.send(item.binary);
          } catch {
            // ignore a message that raced the close
          }
        }
      });
      ws.addEventListener("message", (event) => {
        if (connection.closed) return;
        const line = wsMessageLine(event.data);
        if (line === null) return;
        if (line instanceof Uint8Array) sendWsControl(connection, line);
        else void line.then((encoded) => sendWsControl(connection, encoded)).catch(() => {});
      });
      ws.addEventListener("close", (event) => {
        if (connection.closed) return;
        sendWsControl(connection, encodeWsLine({ t: "c", code: event.code, reason: event.reason }));
        closeWsConnection(connection);
      });
      ws.addEventListener("error", () => {
        if (connection.closed) return;
        sendWsControl(connection, encodeWsLine({ t: "e" }));
      });
    },
    cancel() {
      const connection = wsStore().connections.get(sid);
      if (connection) closeWsConnection(connection);
    },
  });

  const onAbort = () => {
    const connection = wsStore().connections.get(sid);
    if (connection) closeWsConnection(connection);
  };
  request.signal.addEventListener("abort", onAbort, { once: true });

  return new Response(stream, {
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/x-ndjson",
    },
  });
}

/** Accept one WebSocket tunnel message or close from the browser shim. */
export async function handleBrowserProxyWsPost(request: Request, token: string): Promise<Response> {
  if (request.method === "OPTIONS") return browserProxyOptionsResponse(request);
  const entry = getBrowserProxyTarget(token);
  if (!entry) return proxyTextResponse(404, "Browser preview websocket link is no longer valid; reload the browser tab.");
  const url = new URL(request.url);
  const sid = url.searchParams.get("sid") ?? "";
  const op = url.searchParams.get("op") ?? "send";
  const connection = wsStore().connections.get(sid);
  if (!connection || connection.token !== token || connection.targetOrigin !== entry.targetOrigin) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (op === "close") {
    closeWsConnection(connection);
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  let raw: Uint8Array;
  try {
    raw = await readBodyWithinLimit(request, MAX_BROWSER_PROXY_WS_MESSAGE_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return proxyTextResponse(413, "WebSocket message is too large");
    return proxyTextResponse(400, "Invalid WebSocket message");
  }
  const text = new TextDecoder("utf-8").decode(raw);
  if (text.length < 2) return new Response(null, { status: 204, headers: CORS_HEADERS });
  const kind = text.slice(0, 2);
  if (kind !== "s:" && kind !== "b:") return new Response(null, { status: 204, headers: CORS_HEADERS });
  const payload = kind === "s:" ? { text: text.slice(2) } : { binary: Buffer.from(text.slice(2), "base64") };
  if (connection.closed) return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (!connection.wsOpen) {
    if (connection.pending.length >= MAX_BROWSER_PROXY_WS_PENDING_MESSAGES) connection.pending.shift();
    connection.pending.push(payload);
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  try {
    if ("text" in payload && typeof payload.text === "string") connection.ws.send(payload.text);
    else if ("binary" in payload && payload.binary !== undefined) connection.ws.send(payload.binary);
  } catch {
    // The socket closed while the message was in flight.
  }
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export { BROWSER_PROXY_PATH_PREFIX, BROWSER_PROXY_WS_PATH_PREFIX };
