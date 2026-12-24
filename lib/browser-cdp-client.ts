/** Browser-side detection and command access for the server-hosted CDP carrier. */

import type { BrowserCarrier } from "./browser-protocol";
import type { CdpCapabilities, CdpRequest } from "./browser-cdp-protocol";
import { getDesktopBrowserBridge } from "./desktop-bridge";

let carrierPromise: Promise<BrowserCarrier> | null = null;

/** Resolve the carrier once per page: desktop webview, server CDP stream, or Web iframe fallback. */
export function resolveBrowserCarrier(): Promise<BrowserCarrier> {
  if (typeof window === "undefined") return Promise.resolve("web-iframe");
  if (getDesktopBrowserBridge() !== null) return Promise.resolve("electron-webview");
  if (carrierPromise === null) {
    carrierPromise = fetch("/api/browser/cdp", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return "web-iframe" as BrowserCarrier;
        let body: Partial<CdpCapabilities> | null = null;
        try {
          body = await response.json() as Partial<CdpCapabilities>;
        } catch {
          body = null;
        }
        return body?.available === true ? ("cdp-stream" as BrowserCarrier) : ("web-iframe" as BrowserCarrier);
      })
      .catch(() => "web-iframe" as BrowserCarrier);
  }
  return carrierPromise;
}

export function resetBrowserCarrierCache(): void {
  carrierPromise = null;
}

type WithoutTabId<T> = T extends unknown ? Omit<T, "tabId"> : never;
type CdpRequestPayload = WithoutTabId<CdpRequest>;

export async function cdpCommand(
  tabId: string,
  payload: CdpRequestPayload,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetch("/api/browser/cdp", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tabId, ...payload }),
    cache: "no-store",
    ...(signal === undefined ? {} : { signal }),
  });
  let body: Record<string, unknown> | null = null;
  try {
    body = await response.json() as Record<string, unknown>;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const message = typeof body?.error === "string" && body.error !== "" ? body.error : `browser command failed (${response.status})`;
    throw new Error(message);
  }
  return body ?? {};
}

export function cdpStreamUrl(tabId: string): string {
  return `/api/browser/cdp/stream?tabId=${encodeURIComponent(tabId)}`;
}

const releaseTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function cancelScheduledCdpRelease(tabId: string): void {
  const timer = releaseTimers.get(tabId);
  if (timer === undefined) return;
  clearTimeout(timer);
  releaseTimers.delete(tabId);
}

/** Release the server page after a tab unmounts; canceled on a quick remount (StrictMode). */
export function scheduleCdpRelease(tabId: string, delayMs = 1000): void {
  cancelScheduledCdpRelease(tabId);
  const timer = setTimeout(() => {
    releaseTimers.delete(tabId);
    void cdpCommand(tabId, { type: "release" }).catch(() => {});
  }, delayMs);
  releaseTimers.set(tabId, timer);
}
