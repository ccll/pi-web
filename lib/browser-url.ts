/** Address parsing for the sidebar browser's HTTP(S) allowlist. Client and server safe. */

/** Maximum accepted address length; bounds persisted tab state and bridge payloads. */
export const MAX_BROWSER_URL_LENGTH = 16 * 1024;

export interface BrowserTarget {
  readonly url: string;
  readonly title: string;
}

export type BrowserAddressFailure =
  | "empty"
  | "invalid"
  | "protocol"
  | "credentials"
  | "application-origin";

export type BrowserAddressResult =
  | { readonly ok: true; readonly target: BrowserTarget }
  | { readonly ok: false; readonly reason: BrowserAddressFailure };

/**
 * Parse one address-bar or typed-open value into the fixed HTTP(S) allowlist.
 * Scheme-less input becomes HTTPS; `host:port` is treated as an authority, not a scheme.
 */
export function parseBrowserAddress(input: string, applicationOrigin?: string): BrowserAddressResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };
  if (trimmed.length > MAX_BROWSER_URL_LENGTH) return { ok: false, reason: "invalid" };
  const explicitScheme = /^[A-Za-z][A-Za-z\d+.-]*:(?!\d+(?:[/?#]|$))/u.test(trimmed);
  const candidate = explicitScheme ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (url.username !== "" || url.password !== "") return { ok: false, reason: "credentials" };
  if (url.protocol === "https:" || url.protocol === "http:") {
    if (applicationOrigin !== undefined && applicationOrigin !== "null") {
      try {
        if (url.origin === new URL(applicationOrigin).origin) return { ok: false, reason: "application-origin" };
      } catch {
        // An unavailable application origin cannot grant access to a target.
      }
    }
    return { ok: true, target: { url: url.href, title: url.hostname } };
  }
  return { ok: false, reason: "protocol" };
}

/** Hostname of one HTTP(S) address, or null when it cannot be parsed. */
export function browserHostname(url: string): string | null {
  if (url.trim() === "") return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname;
  } catch {
    return null;
  }
}

/** Default tab label derived from an address: its hostname, or empty for a blank tab. */
export function browserTitleForUrl(url: string): string {
  return browserHostname(url) ?? "";
}
