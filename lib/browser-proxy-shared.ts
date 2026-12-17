/** Shared remote dev-preview proxy paths and URL helpers. Client and test safe. */

export const BROWSER_PROXY_PATH_PREFIX = "/browser-proxy";
export const BROWSER_PROXY_WS_PATH_PREFIX = "/browser-proxy-ws";
/** Last-segment marker keeping a directory URL's base path stable (Next strips trailing slashes). */
export const BROWSER_PROXY_ROOT_SEGMENT = "__pi_web_proxy_root__";

export function normalizeProxyHostname(hostname: string): string {
  const lower = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (lower.startsWith("[") && lower.endsWith("]")) return lower.slice(1, -1);
  return lower;
}

export function isLoopbackHostname(hostname: string): boolean {
  const host = normalizeProxyHostname(hostname);
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host === "0.0.0.0") return true;
  const match = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return false;
  return match.slice(1).every((part) => {
    const value = Number(part);
    return Number.isInteger(value) && value >= 0 && value <= 255;
  });
}

export function isLoopbackOrigin(origin: string | undefined | null): boolean {
  if (!origin || origin === "null") return false;
  try {
    return isLoopbackHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * A remote browser cannot reach the server's loopback dev servers, so an
 * open HTTP(S) loopback URL is served by the Pi Web server's preview proxy
 * instead. A browser talking to Pi Web on loopback (the normal local setup)
 * keeps loading the address directly.
 */
export function needsBrowserProxy(targetUrl: string, pageOrigin: string | undefined | null): boolean {
  if (!pageOrigin) return false;
  try {
    const target = new URL(targetUrl);
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;
    if (!isLoopbackHostname(target.hostname)) return false;
    return !isLoopbackOrigin(pageOrigin);
  } catch {
    return false;
  }
}

export function browserProxyBasePath(token: string): string {
  return `${BROWSER_PROXY_PATH_PREFIX}/${token}/`;
}

export function browserProxyWsPath(token: string): string {
  return `${BROWSER_PROXY_WS_PATH_PREFIX}/${token}`;
}

function relativeProxyPath(pathname: string): string {
  const trimmed = pathname.replace(/^\.?\//, "");
  if (trimmed === "" || trimmed.endsWith("/")) return `${trimmed}${BROWSER_PROXY_ROOT_SEGMENT}`;
  return trimmed;
}

/** Map a target pathname/search/hash into a path under the token-scoped proxy base. */
export function browserProxyUrlFromParts(pathname: string, search: string, hash: string, basePath: string): string {
  const prefix = basePath.endsWith("/") ? basePath : `${basePath}/`;
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${prefix}${relativeProxyPath(path)}${search}${hash}`;
}

/** Map one open target URL into the preview proxy's token-scoped path. */
export function browserProxyUrl(targetUrl: string, basePath: string): string {
  const target = new URL(targetUrl);
  return browserProxyUrlFromParts(target.pathname, target.search, target.hash, basePath);
}

/** Recover the original target pathname from a proxied pathname (stripping the root marker). */
export function browserProxyTargetPathFromProxyPath(proxyPath: string, basePath: string): string | null {
  const prefix = basePath.endsWith("/") ? basePath : `${basePath}/`;
  if (!proxyPath.startsWith(prefix)) return null;
  const rest = proxyPath.slice(prefix.length);
  if (rest === BROWSER_PROXY_ROOT_SEGMENT) return "/";
  if (rest.endsWith(`/${BROWSER_PROXY_ROOT_SEGMENT}`)) {
    return `/${rest.slice(0, -(BROWSER_PROXY_ROOT_SEGMENT.length + 1))}/`;
  }
  return `/${rest}`;
}

/** Map a proxied URL back to the opened target's URL, or null when it is not under this proxy base. */
export function browserProxyOriginalUrl(proxyUrl: string, basePath: string, targetOrigin: string, fallbackOrigin?: string): string | null {
  try {
    const parsed = new URL(proxyUrl, fallbackOrigin ?? "http://pi-web.invalid");
    const targetPath = browserProxyTargetPathFromProxyPath(parsed.pathname, basePath);
    if (targetPath === null) return null;
    return `${targetOrigin.replace(/\/$/, "")}${targetPath}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}
