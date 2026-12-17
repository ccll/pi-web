/** Browser-side resolution of token-scoped preview proxy URLs. */

import { BROWSER_PROXY_PATH_PREFIX, browserProxyUrl, needsBrowserProxy } from "./browser-proxy-shared";

const proxyBaseCache = new Map<string, Promise<string>>();

const PROXY_BASE_PATTERN = new RegExp(`^${BROWSER_PROXY_PATH_PREFIX}/[A-Za-z0-9_-]{16,128}/$`);

export function clearBrowserProxyBaseCache(targetOrigin?: string): void {
  if (targetOrigin === undefined) proxyBaseCache.clear();
  else proxyBaseCache.delete(targetOrigin);
}

/** Ask the Pi Web server for a capability URL that previews one server-local origin. */
export async function resolveBrowserProxyBase(targetOrigin: string, fresh = false): Promise<string> {
  const key = new URL(targetOrigin).origin;
  if (fresh) proxyBaseCache.delete(key);
  let pending = proxyBaseCache.get(key);
  if (!pending) {
    pending = fetch("/api/browser/proxy-target", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: key }),
      cache: "no-store",
    }).then(async (response) => {
      let body: { baseUrl?: unknown; error?: unknown } | null = null;
      try {
        body = await response.json() as { baseUrl?: unknown; error?: unknown };
      } catch {
        body = null;
      }
      if (!response.ok) {
        const message = typeof body?.error === "string" && body.error !== "" ? body.error : `preview proxy failed (${response.status})`;
        throw new Error(message);
      }
      const baseUrl = body?.baseUrl;
      if (typeof baseUrl !== "string" || !PROXY_BASE_PATTERN.test(baseUrl)) {
        throw new Error("preview proxy returned an invalid base URL");
      }
      return baseUrl;
    }).catch((error: unknown) => {
      proxyBaseCache.delete(key);
      throw error;
    });
    proxyBaseCache.set(key, pending);
  }
  return pending;
}

/**
 * The URL to load in the right-panel carrier for a browser tab: the open
 * address itself locally, or the server's token-scoped proxy path for a
 * loopback dev server when Pi Web is opened from another machine.
 */
export async function resolveBrowserFrameUrl(
  targetUrl: string,
  pageOrigin: string | undefined,
  options: { fresh?: boolean; onProxyBase?: (basePath: string, targetOrigin: string) => void } = {},
): Promise<{ src: string; proxied: boolean }> {
  if (!needsBrowserProxy(targetUrl, pageOrigin)) return { src: targetUrl, proxied: false };
  const targetOrigin = new URL(targetUrl).origin;
  const basePath = await resolveBrowserProxyBase(targetOrigin, options.fresh === true);
  options.onProxyBase?.(basePath, targetOrigin);
  return { src: browserProxyUrl(targetUrl, basePath), proxied: true };
}

