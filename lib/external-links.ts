/** Ordinary chat HTTP(S) link clicks and their side-browser destination. Client and test safe. */

export interface ExternalLinkClickEvent {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Only absolute HTTP(S) links go to the sidebar browser; other schemes keep their native handling. */
export function isHttpExternalHref(href: string | undefined): boolean {
  if (!href) return false;
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * A plain primary click opens in the sidebar browser, as DSH's default for
 * chat links. Modified clicks and the middle button keep the browser/Electron
 * new-tab behavior (and a phone has no modifier-click).
 */
export function shouldOpenExternalLinkInSidebar(event: ExternalLinkClickEvent): boolean {
  return !event.defaultPrevented
    && event.button === 0
    && !event.metaKey
    && !event.ctrlKey
    && !event.shiftKey
    && !event.altKey;
}
