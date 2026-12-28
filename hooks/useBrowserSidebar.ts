"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveBrowserCarrier } from "@/lib/browser-cdp-client";
import { browserTitleForUrl, parseBrowserAddress } from "@/lib/browser-url";
import {
  BROWSER_PAGE_HELP,
  parseBrowserPollResponse,
  isBrowserPageAction,
  isBrowserTabAction,
  type BrowserCommandEntry,
  type BrowserCommandResult,
  type BrowserDialogPolicyState,
  type BrowserPageAction,
  type BrowserPageInfo,
  type BrowserTabHandle,
  type BrowserTabRuntimeFacts,
  type BrowserTabAction,
  type BrowserViewFacts,
  type PageActionContext,
} from "@/lib/browser-protocol";
import {
  applyBrowserTabPatch,
  closeBrowserTabsForSession,
  createBrowserTabRecord,
  type BrowserTabPatch,
  type BrowserTabRecord,
} from "@/lib/browser-tab-state";
import { BrowserSessionQueue } from "@/lib/browser-session-queue";

export interface BrowserSidebarHost {
  getSelectedSessionId(): string | null;
  getWorkspace(sessionId: string): string;
  /** Activate `tabId` (unless empty) and open the right panel in the session's own panel state. */
  openPanel(sessionId: string, tabId: string): void;
  hidePanel(sessionId: string): void;
  isPanelOpen(sessionId: string): boolean;
  getActiveTabId(sessionId: string): string | null;
  closeTabFromHost(sessionId: string, tabId: string): void;
}

export interface BrowserSidebarOpenOptions {
  sessionId: string;
  workspace: string;
  url?: string;
  title?: string;
  focus?: boolean;
}

export interface BrowserSidebarApi {
  tabs: BrowserTabRecord[];
  openTab(options: BrowserSidebarOpenOptions): BrowserTabRecord;
  closeTab(tabId: string): void;
  closeTabsForSession(sessionId: string): void;
  rekeyTabsForSession(fromSessionId: string, toSessionId: string): void;
  updateTab(tabId: string, patch: BrowserTabPatch): void;
  registerHandle(tabId: string, handle: BrowserTabHandle | null): () => void;
}

const NAVIGATION_TIMEOUT_MS = 20_000;
const OFFSCREEN_NOTE = "The calling conversation is not the one on screen; the operation ran on its own hidden browser tab and is not visible right now.";
const BROWSER_CAPABILITIES = {
  snapshot: true,
  refs: true,
  batch: true,
  waitStates: true,
  keyboardCombos: true,
  typingModes: ["fill", "keyboard"],
  actions: ["click", "dblclick", "rightClick", "hover", "focus", "clear", "type", "press", "selectOption", "check", "uncheck", "scroll", "scrollIntoView", "dialog"],
  snapshotDetail: { shadow: true, iframes: "same-origin" },
  screenshot: { viewport: true, clip: true, fullPage: true },
  dialogs: "recorded+policy",
  tabs: { list: true, open: true, reuse: true, show: true, hide: true, zoom: true, viewport: true, viewportResize: true, back: true, forward: true, finalize: true },
};

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function delayWithSignal(ms: number, signal: AbortSignal): Promise<void> {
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

function newClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} did not finish within ${Math.round(ms / 1000)}s; the page may still be loading.`));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function browserAddressFailure(reason: string): string {
  if (reason === "empty") return "enter an http:// or https:// url";
  if (reason === "protocol") return "the sidebar browser only opens http:// and https:// URLs";
  if (reason === "credentials") return "URLs with credentials are not supported by the sidebar browser";
  if (reason === "application-origin") return "the sidebar browser cannot open the Pi Web application origin";
  return "that is not a valid URL";
}

function hasPageTarget(command: BrowserCommandEntry): boolean {
  return (typeof command.ref === "string" && command.ref !== "")
    || (typeof command.selector === "string" && command.selector !== "")
    || (typeof command.contains === "string" && command.contains !== "")
    || (typeof command.x === "number" && typeof command.y === "number");
}

function isPageToolCommand(command: BrowserCommandEntry): boolean {
  if (command.tool === "page") return true;
  if (command.tool === "browser") return false;
  if (!isBrowserPageAction(command.action)) return false;
  if (command.action === "focus") return hasPageTarget(command);
  return true;
}

function plainFacts(tab: BrowserTabRecord): BrowserTabRuntimeFacts {
  return {
    url: tab.url,
    title: tab.title,
    loading: tab.loading,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward,
    zoom: tab.zoom,
    frame: tab.frame,
  };
}

export function useBrowserSidebar(host: BrowserSidebarHost): BrowserSidebarApi {
  const hostRef = useRef(host);
  hostRef.current = host;
  const tabsRef = useRef<BrowserTabRecord[]>([]);
  const [tabs, setTabs] = useState<BrowserTabRecord[]>([]);
  const handlesRef = useRef(new Map<string, BrowserTabHandle>());
  const dialogPoliciesRef = useRef(new Map<string, BrowserDialogPolicyState>());
  const browserActiveRef = useRef(new Map<string, string>());
  const executeRef = useRef<(command: BrowserCommandEntry) => Promise<BrowserCommandResult>>(async () => ({ ok: false, error: "browser bridge is not ready" }));

  const updateTabs = useCallback((updater: (previous: BrowserTabRecord[]) => BrowserTabRecord[]) => {
    const previous = tabsRef.current;
    const next = updater(previous);
    if (next === previous) return;
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const updateTab = useCallback((tabId: string, patch: BrowserTabPatch) => {
    updateTabs((previous) => {
      let changed = false;
      const next = previous.map((tab) => {
        if (tab.id !== tabId) return tab;
        const patched = applyBrowserTabPatch(tab, patch);
        if (patched !== tab) changed = true;
        return patched;
      });
      return changed ? next : previous;
    });
  }, [updateTabs]);

  const openTab = useCallback((options: BrowserSidebarOpenOptions): BrowserTabRecord => {
    const record = createBrowserTabRecord({
      sessionId: options.sessionId,
      workspace: options.workspace,
      url: options.url,
      title: options.title,
    });
    updateTabs((previous) => [...previous, record]);
    if (options.focus !== false) {
      browserActiveRef.current.set(options.sessionId, record.id);
      hostRef.current.openPanel(options.sessionId, record.id);
    }
    return record;
  }, [updateTabs]);

  const closeTab = useCallback((tabId: string) => {
    dialogPoliciesRef.current.delete(tabId);
    const closing = tabsRef.current.find((tab) => tab.id === tabId);
    if (closing !== undefined && browserActiveRef.current.get(closing.sessionId) === tabId) {
      const remaining = tabsRef.current.filter((tab) => tab.id !== tabId && tab.sessionId === closing.sessionId);
      if (remaining.length === 0) browserActiveRef.current.delete(closing.sessionId);
      else browserActiveRef.current.set(closing.sessionId, remaining[remaining.length - 1].id);
    }
    updateTabs((previous) => {
      const next = previous.filter((tab) => tab.id !== tabId);
      return next.length === previous.length ? previous : next;
    });
  }, [updateTabs]);

  const closeTabsForSession = useCallback((sessionId: string) => {
    browserActiveRef.current.delete(sessionId);
    updateTabs((previous) => {
      const next = closeBrowserTabsForSession(previous, sessionId);
      if (next === previous) return previous;
      for (const tab of previous) {
        if (tab.sessionId === sessionId) dialogPoliciesRef.current.delete(tab.id);
      }
      return next;
    });
  }, [updateTabs]);

  const rekeyTabsForSession = useCallback((fromSessionId: string, toSessionId: string) => {
    if (fromSessionId === "" || toSessionId === "" || fromSessionId === toSessionId) return;
    updateTabs((previous) => {
      let changed = false;
      const next = previous.map((tab) => {
        if (tab.sessionId !== fromSessionId) return tab;
        changed = true;
        return {
          ...tab,
          sessionId: toSessionId,
          workspace: tab.workspace === `session:${fromSessionId}` ? `session:${toSessionId}` : tab.workspace,
        };
      });
      return changed ? next : previous;
    });
    const active = browserActiveRef.current.get(fromSessionId);
    if (active !== undefined) {
      browserActiveRef.current.delete(fromSessionId);
      browserActiveRef.current.set(toSessionId, active);
    }
  }, [updateTabs]);

  const registerHandle = useCallback((tabId: string, handle: BrowserTabHandle | null): () => void => {
    if (handle === null) {
      handlesRef.current.delete(tabId);
      return () => {};
    }
    handlesRef.current.set(tabId, handle);
    return () => {
      if (handlesRef.current.get(tabId) === handle) handlesRef.current.delete(tabId);
    };
  }, []);

  const tabsForSession = useCallback((sessionId: string): BrowserTabRecord[] =>
    tabsRef.current.filter((tab) => tab.sessionId === sessionId), []);

  const liveFacts = useCallback((tab: BrowserTabRecord, handle?: BrowserTabHandle | null): BrowserTabRuntimeFacts => {
    const target = handle === undefined ? handlesRef.current.get(tab.id) : handle;
    if (target !== undefined && target !== null) {
      try {
        const live = target.getFacts();
        // While a load is pending the record carries the requested target; a
        // guest handle may not have observed the navigation yet.
        const loading = tab.loading || live.loading;
        const useLiveText = !loading;
        return {
          url: (useLiveText ? live.url : tab.url) || (useLiveText ? tab.url : live.url),
          title: (useLiveText ? live.title : tab.title) || (useLiveText ? tab.title : live.title),
          loading,
          canGoBack: live.canGoBack,
          canGoForward: live.canGoForward,
          zoom: Number.isFinite(live.zoom) ? live.zoom : tab.zoom,
          frame: live.frame ?? tab.frame,
        };
      } catch {
        return plainFacts(tab);
      }
    }
    return plainFacts(tab);
  }, []);

  const factsValue = useCallback((facts: BrowserTabRuntimeFacts): Record<string, unknown> => ({
    ...(facts.url !== "" ? { url: facts.url } : {}),
    ...(facts.title !== "" ? { title: facts.title } : {}),
    loading: facts.loading,
    zoom: facts.zoom,
    ...(facts.frame !== null ? { frame: facts.frame } : {}),
  }), []);

  const waitForHandle = useCallback(async (tabId: string, timeoutMs = 2000): Promise<BrowserTabHandle | null> => {
    const existing = handlesRef.current.get(tabId);
    if (existing !== undefined) return existing;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!tabsRef.current.some((tab) => tab.id === tabId)) return null;
      await sleep(25);
      const handle = handlesRef.current.get(tabId);
      if (handle !== undefined) return handle;
    }
    return handlesRef.current.get(tabId) ?? null;
  }, []);

  const activeBrowserTabId = useCallback((sessionId: string, sessionTabs: BrowserTabRecord[]): string => {
    const hostActive = hostRef.current.getActiveTabId(sessionId);
    if (hostActive !== null && sessionTabs.some((tab) => tab.id === hostActive)) return hostActive;
    const remembered = browserActiveRef.current.get(sessionId);
    if (remembered !== undefined && sessionTabs.some((tab) => tab.id === remembered)) return remembered;
    return sessionTabs[sessionTabs.length - 1]?.id ?? "";
  }, []);

  const viewFacts = useCallback((sessionId: string, tabId: string): BrowserViewFacts => {
    const mounted = hostRef.current.getSelectedSessionId() === sessionId;
    return {
      mounted,
      expanded: hostRef.current.isPanelOpen(sessionId),
      active: mounted && hostRef.current.getActiveTabId(sessionId) === tabId,
    };
  }, []);

  const resolveTab = useCallback((sessionId: string, tabId?: string): BrowserTabRecord => {
    const sessionTabs = tabsForSession(sessionId);
    if (sessionTabs.length === 0) {
      throw new Error('No sidebar browser tab is open in this conversation; open one with sidebar_browser action "open" first.');
    }
    if (typeof tabId === "string" && tabId !== "") {
      const match = sessionTabs.find((tab) => tab.id === tabId);
      if (match === undefined) {
        throw new Error(`No sidebar browser tab "${tabId}" is open for this conversation; call sidebar_browser action "list" to see the open tabs.`);
      }
      return match;
    }
    const activeId = activeBrowserTabId(sessionId, sessionTabs);
    return sessionTabs.find((tab) => tab.id === activeId) ?? sessionTabs[sessionTabs.length - 1];
  }, [activeBrowserTabId, tabsForSession]);

  const tabInfo = useCallback((tab: BrowserTabRecord, activeId: string | null): Record<string, unknown> => {
    const facts = liveFacts(tab);
    const info: Record<string, unknown> = { tabId: tab.id, kind: "browser" };
    if (facts.url !== "") info.url = facts.url;
    if (facts.title !== "") info.title = facts.title;
    info.loading = facts.loading;
    info.zoom = facts.zoom;
    if (facts.frame !== null) info.frame = facts.frame;
    if (tab.id === activeId) info.active = true;
    if (tab.mark !== undefined) info.mark = tab.mark;
    return info;
  }, [liveFacts]);

  const settleTab = useCallback(async (sessionId: string, tabId: string, waitUntil: string | undefined, timeoutMs: number | undefined): Promise<BrowserTabRuntimeFacts> => {
    if (waitUntil === undefined) {
      const tab = tabsRef.current.find((entry) => entry.id === tabId && entry.sessionId === sessionId);
      return tab === undefined ? plainFacts({ id: tabId, sessionId, workspace: "", url: "", title: "", loading: false, canGoBack: false, canGoForward: false, zoom: 1, frame: null }) : liveFacts(tab);
    }
    const timeout = typeof timeoutMs === "number" ? Math.min(Math.max(timeoutMs, 100), 10_000) : 8000;
    const deadline = Date.now() + timeout;
    let latest = tabsRef.current.find((entry) => entry.id === tabId && entry.sessionId === sessionId);
    let lastFacts = latest === undefined ? null : liveFacts(latest);
    while (Date.now() < deadline) {
      latest = tabsRef.current.find((entry) => entry.id === tabId && entry.sessionId === sessionId);
      if (latest === undefined) break;
      const facts = liveFacts(latest);
      lastFacts = facts;
      if (!facts.loading && facts.url !== "" && !facts.url.startsWith("about:blank")) break;
      await sleep(60);
    }
    return lastFacts ?? plainFacts({ id: tabId, sessionId, workspace: "", url: "", title: "", loading: false, canGoBack: false, canGoForward: false, zoom: 1, frame: null });
  }, [liveFacts]);

  const parseCommandUrl = useCallback((raw: string | undefined, action: string): string => {
    if (typeof raw !== "string" || raw.trim() === "") throw new Error(`[bad-target] ${action} needs url`);
    const parsed = parseBrowserAddress(raw, typeof window !== "undefined" ? window.location.origin : undefined);
    if (!parsed.ok) throw new Error(`[bad-target] ${browserAddressFailure(parsed.reason)}`);
    return parsed.target.url;
  }, []);

  const runPageCommand = useCallback(async (command: BrowserCommandEntry, action: BrowserPageAction): Promise<Record<string, unknown>> => {
    const sessionId = command.sessionId;
    if (sessionId === "") throw new Error("the host did not name a calling session");
    if (action === "help") return { action: "help", sessionId, help: BROWSER_PAGE_HELP };
    const carrier = await resolveBrowserCarrier();
    if (carrier === "web-iframe") {
      throw new Error("Page content control needs the desktop Electron browser wrapper or the server CDP browser; this page uses a sandboxed cross-origin iframe that page script cannot inspect. Tab management and navigation still work.");
    }
    const tab = resolveTab(sessionId, command.tabId);
    const handle = await waitForHandle(tab.id);
    if (handle === null) {
      throw new Error(`Browser tab ${tab.id} has no mounted browser page yet; wait for it to finish opening or reload it with sidebar_browser action "reload".`);
    }
    const view = viewFacts(sessionId, tab.id);
    const context: PageActionContext = {
      view,
      tabList: () => tabsForSession(sessionId).map((entry) => {
        const facts = liveFacts(entry);
        return {
          tabId: entry.id,
          ...(facts.url !== "" ? { url: facts.url } : {}),
          ...(facts.title !== "" ? { title: facts.title } : {}),
        };
      }),
      dialogPolicy: dialogPoliciesRef.current.get(tab.id),
      onDialogPolicy: (policy) => {
        dialogPoliciesRef.current.set(tab.id, policy);
      },
    };
    const value = await handle.executePageAction(command, context);
    if (action === "dialog" && typeof value.policy === "string") {
      const policy = value.policy;
      if (policy === "dismiss" || policy === "accept" || policy === "answer") {
        dialogPoliciesRef.current.set(tab.id, {
          policy,
          text: typeof value.text === "string" ? value.text : "",
        });
      }
    }
    if (!view.mounted) {
      const existing = typeof value.note === "string" && value.note !== "" ? `${value.note} ` : "";
      return { ...value, note: `${existing}${OFFSCREEN_NOTE}` };
    }
    return value;
  }, [liveFacts, resolveTab, tabsForSession, viewFacts, waitForHandle]);

  const runTabCommand = useCallback(async (command: BrowserCommandEntry, action: BrowserTabAction): Promise<Record<string, unknown>> => {
    const sessionId = command.sessionId;
    const carrier = await resolveBrowserCarrier();
    const nativeControl = carrier !== "web-iframe";
    if (action === "status") {
      const count = sessionId === "" ? tabsRef.current.length : tabsForSession(sessionId).length;
      return {
        action: "status",
        ...(sessionId === "" ? {} : { sessionId }),
        pageConnected: true,
        carrier,
        tabCount: count,
        capabilities: {
          ...BROWSER_CAPABILITIES,
          pageControl: nativeControl ? "native" : "unavailable",
          tabs: {
            ...BROWSER_CAPABILITIES.tabs,
            zoom: carrier === "electron-webview",
            viewport: nativeControl,
            viewportResize: nativeControl,
            back: nativeControl,
            forward: nativeControl,
          },
        },
        note: `browser bridge connected; carrier=${carrier}; native page control=${nativeControl ? "available" : "unavailable"}; tabs=${count}`,
      };
    }
    if (sessionId === "") throw new Error("the host did not name a calling session");

    if (action === "list") {
      const sessionTabs = tabsForSession(sessionId);
      const mounted = hostRef.current.getSelectedSessionId() === sessionId;
      const active = activeBrowserTabId(sessionId, sessionTabs);
      const expanded = hostRef.current.isPanelOpen(sessionId);
      return {
        action: "list",
        sessionId,
        mounted,
        expanded,
        tabs: sessionTabs.map((tab) => tabInfo(tab, active)),
      };
    }

    if (action === "open") {
      const targetUrl = parseCommandUrl(command.url, "open");
      const workspace = hostRef.current.getWorkspace(sessionId);
      if (command.reuse === true) {
        const hostname = browserTitleForUrl(targetUrl);
        const existing = tabsForSession(sessionId).find((tab) => {
          const facts = liveFacts(tab);
          const candidate = facts.url || tab.url;
          return candidate !== "" && browserTitleForUrl(candidate) === hostname;
        });
        if (existing !== undefined) {
          browserActiveRef.current.set(sessionId, existing.id);
          hostRef.current.openPanel(sessionId, existing.id);
          const handle = await waitForHandle(existing.id);
          updateTab(existing.id, { url: targetUrl, title: browserTitleForUrl(targetUrl), loading: true, error: null });
          if (handle !== null) {
            try {
              await withTimeout(handle.loadUrl(targetUrl), NAVIGATION_TIMEOUT_MS, "The navigation");
            } catch (error) {
              updateTab(existing.id, { loading: false });
              throw error;
            }
          }
          const facts = command.waitUntil === undefined
            ? liveFacts(tabsRef.current.find((tab) => tab.id === existing.id) ?? existing)
            : await settleTab(sessionId, existing.id, command.waitUntil, command.timeoutMs);
          return {
            action: "open",
            sessionId,
            tabId: existing.id,
            ...factsValue(facts),
            url: command.waitUntil === undefined ? targetUrl : (facts.url || targetUrl),
            reused: true,
          };
        }
      }
      const record = openTab({ sessionId, workspace, url: targetUrl, title: browserTitleForUrl(targetUrl), focus: true });
      const facts = command.waitUntil === undefined
        ? liveFacts(tabsRef.current.find((tab) => tab.id === record.id) ?? record)
        : await settleTab(sessionId, record.id, command.waitUntil, command.timeoutMs);
      return {
        action: "open",
        sessionId,
        tabId: record.id,
        ...factsValue(facts),
        url: command.waitUntil === undefined ? targetUrl : (facts.url || targetUrl),
        reused: false,
      };
    }

    if (action === "navigate") {
      const targetUrl = parseCommandUrl(command.url, "navigate");
      const tab = resolveTab(sessionId, command.tabId);
      const handle = await waitForHandle(tab.id);
      if (handle === null) throw new Error(`Browser tab ${tab.id} has no mounted browser page yet; wait for it to load or reload it with sidebar_browser action "reload".`);
      updateTab(tab.id, { url: targetUrl, title: browserTitleForUrl(targetUrl), loading: true, error: null });
      try {
        await withTimeout(handle.loadUrl(targetUrl), NAVIGATION_TIMEOUT_MS, "The navigation");
      } catch (error) {
        updateTab(tab.id, { loading: false });
        throw error;
      }
      const facts = command.waitUntil === undefined
        ? liveFacts(tabsRef.current.find((entry) => entry.id === tab.id) ?? tab)
        : await settleTab(sessionId, tab.id, command.waitUntil, command.timeoutMs);
      const view = viewFacts(sessionId, tab.id);
      return {
        action: "navigate",
        sessionId,
        tabId: tab.id,
        ...factsValue(facts),
        url: command.waitUntil === undefined ? targetUrl : (facts.url || targetUrl),
        ...(view.mounted ? {} : { note: OFFSCREEN_NOTE }),
      };
    }

    if (action === "reload") {
      const tab = resolveTab(sessionId, command.tabId);
      const handle = await waitForHandle(tab.id);
      if (handle === null) throw new Error(`Browser tab ${tab.id} has no mounted browser page yet; wait for it to load or reload it with sidebar_browser action "reload".`);
      const view = viewFacts(sessionId, tab.id);
      updateTab(tab.id, { loading: true, error: null });
      try {
        await withTimeout(handle.reload(), NAVIGATION_TIMEOUT_MS, "The navigation");
      } catch (error) {
        updateTab(tab.id, { loading: false });
        throw error;
      }
      const facts = command.waitUntil === undefined
        ? liveFacts(tabsRef.current.find((entry) => entry.id === tab.id) ?? tab)
        : await settleTab(sessionId, tab.id, command.waitUntil, command.timeoutMs);
      return {
        action: "reload",
        sessionId,
        tabId: tab.id,
        ...factsValue(facts),
        ...(facts.url !== "" ? { url: facts.url } : {}),
        ...(view.mounted ? {} : { note: OFFSCREEN_NOTE }),
      };
    }

    if (action === "back" || action === "forward") {
      if (carrier === "web-iframe") {
        throw new Error(`[unsupported] ${action} needs the desktop Electron browser wrapper or the server CDP browser; the sandboxed Web iframe cannot drive page history`);
      }
      const tab = resolveTab(sessionId, command.tabId);
      const handle = await waitForHandle(tab.id);
      if (handle === null) throw new Error(`Browser tab ${tab.id} has no mounted browser page yet; wait for it to load or reload it with sidebar_browser action "reload".`);
      const before = liveFacts(tab, handle);
      const canGo = action === "back" ? before.canGoBack : before.canGoForward;
      if (!canGo) throw new Error(`[no-history] the tab has no ${action} history`);
      const view = viewFacts(sessionId, tab.id);
      updateTab(tab.id, { loading: true, error: null });
      try {
        if (action === "back") await handle.goBack();
        else await handle.goForward();
      } catch (error) {
        updateTab(tab.id, { loading: false });
        throw error;
      }
      const facts = await settleTab(sessionId, tab.id, command.waitUntil, command.timeoutMs ?? 8000);
      return {
        action,
        sessionId,
        tabId: tab.id,
        ...factsValue(facts),
        canGoBack: facts.canGoBack,
        canGoForward: facts.canGoForward,
        ...(view.mounted ? {} : { note: OFFSCREEN_NOTE }),
      };
    }

    if (action === "focus") {
      const tab = resolveTab(sessionId, command.tabId);
      browserActiveRef.current.set(sessionId, tab.id);
      hostRef.current.openPanel(sessionId, tab.id);
      return { action: "focus", sessionId, tabId: tab.id };
    }

    if (action === "close") {
      const tab = resolveTab(sessionId, command.tabId);
      dialogPoliciesRef.current.delete(tab.id);
      if (browserActiveRef.current.get(sessionId) === tab.id) {
        const remaining = tabsForSession(sessionId).filter((entry) => entry.id !== tab.id);
        if (remaining.length === 0) browserActiveRef.current.delete(sessionId);
        else browserActiveRef.current.set(sessionId, remaining[remaining.length - 1].id);
      }
      hostRef.current.closeTabFromHost(sessionId, tab.id);
      return { action: "close", sessionId, tabId: tab.id };
    }

    if (action === "show" || action === "hide") {
      if (action === "show") {
        if (!hostRef.current.isPanelOpen(sessionId)) {
          const sessionTabs = tabsForSession(sessionId);
          const tabId = activeBrowserTabId(sessionId, sessionTabs);
          hostRef.current.openPanel(sessionId, tabId);
        }
      } else if (hostRef.current.isPanelOpen(sessionId)) {
        hostRef.current.hidePanel(sessionId);
      }
      return { action, sessionId, expanded: hostRef.current.isPanelOpen(sessionId) };
    }

    if (action === "zoom") {
      if (carrier === "web-iframe") {
        throw new Error("[unsupported] zoom needs the desktop Electron browser wrapper; the Web iframe fallback has no guest zoom control");
      }
      const tab = resolveTab(sessionId, command.tabId);
      const handle = await waitForHandle(tab.id);
      if (handle === null) throw new Error(`Browser tab ${tab.id} has no mounted browser page yet; wait for it to load or reload it with sidebar_browser action "reload".`);
      if (command.zoomFactor !== undefined) {
        if (!Number.isFinite(command.zoomFactor) || command.zoomFactor < 0.25 || command.zoomFactor > 3) {
          throw new Error("[bad-zoom] zoomFactor must be a number between 0.25 and 3");
        }
      }
      const result = await handle.setZoom(command.zoomFactor);
      return {
        action: "zoom",
        sessionId,
        tabId: tab.id,
        zoom: result.zoom,
        ...(result.frame === null ? {} : { frame: result.frame }),
      };
    }

    if (action === "viewport") {
      if (carrier === "web-iframe") {
        throw new Error("[unsupported] viewport sizing needs the desktop Electron browser wrapper or the server CDP browser; the Web iframe fallback cannot resize the page viewport");
      }
      const resizeRequested = command.reset === true || command.width !== undefined || command.height !== undefined;
      if (resizeRequested) {
        const target = resolveTab(sessionId, command.tabId);
        const handle = await waitForHandle(target.id);
        if (handle === null) throw new Error("[unsupported] this tab has no native guest to resize");
        await handle.setViewport({
          ...(command.width === undefined ? {} : { width: command.width }),
          ...(command.height === undefined ? {} : { height: command.height }),
          ...(command.reset === true ? { reset: true } : {}),
        });
        await sleep(20);
      }
      const viewTabs = typeof command.tabId === "string" && command.tabId !== ""
        ? [resolveTab(sessionId, command.tabId)]
        : tabsForSession(sessionId);
      if (viewTabs.length === 0) throw new Error('No sidebar browser tab is open in this conversation; open one with sidebar_browser action "open" first.');
      const entries = await Promise.all(viewTabs.map(async (tab) => {
        const handle = handlesRef.current.get(tab.id);
        const facts = liveFacts(tab, handle);
        let pageInfo: BrowserPageInfo | null = null;
        if (handle !== undefined) {
          try {
            pageInfo = await handle.getPageInfo();
          } catch {
            pageInfo = null;
          }
        }
        return {
          tabId: tab.id,
          ...(pageInfo !== null ? { viewport: pageInfo.viewport, scroll: pageInfo.scroll } : facts.frame !== null ? { viewport: facts.frame } : {}),
          ...(pageInfo !== null && pageInfo.url !== "" ? { url: pageInfo.url } : facts.url !== "" ? { url: facts.url } : {}),
          ...(pageInfo !== null && pageInfo.title !== "" ? { title: pageInfo.title } : facts.title !== "" ? { title: facts.title } : {}),
          ...(facts.frame !== null ? { frame: facts.frame } : {}),
          zoom: facts.zoom,
          ...(pageInfo !== null && pageInfo.devicePixelRatio !== undefined ? { devicePixelRatio: pageInfo.devicePixelRatio } : {}),
        };
      }));
      const first = entries.length === 1 ? entries[0] : undefined;
      const firstDpr = entries.find((entry) => typeof entry.devicePixelRatio === "number")?.devicePixelRatio;
      return {
        action: "viewport",
        sessionId,
        ...(first === undefined ? { tabs: entries } : first),
        ...(resizeRequested
          ? { applied: command.reset === true ? "reset" : { width: command.width, height: command.height } }
          : {}),
        devicePixelRatio: typeof firstDpr === "number" ? firstDpr : (typeof window !== "undefined" ? window.devicePixelRatio : undefined),
      };
    }

    if (action === "finalize") {
      const tab = resolveTab(sessionId, command.tabId);
      const mark = command.mark;
      if (mark !== "deliverable" && mark !== "handoff" && mark !== "none") {
        throw new Error('[bad-mark] finalize needs mark "deliverable", "handoff" or "none"');
      }
      updateTab(tab.id, { mark: mark === "none" ? null : mark });
      const marks: Record<string, string> = {};
      for (const entry of tabsForSession(sessionId)) {
        if (entry.mark !== undefined) marks[entry.id] = entry.mark;
      }
      const tabAfter = tabsRef.current.find((entry) => entry.id === tab.id) ?? tab;
      if (tabAfter.mark !== undefined) marks[tab.id] = tabAfter.mark;
      return { action: "finalize", sessionId, tabId: tab.id, mark, marks };
    }

    throw new Error(`unknown sidebar action "${String(action)}"`);
  }, [activeBrowserTabId, factsValue, liveFacts, openTab, parseCommandUrl, resolveTab, settleTab, tabInfo, tabsForSession, updateTab, viewFacts, waitForHandle]);

  const executeCommand = useCallback(async (command: BrowserCommandEntry): Promise<BrowserCommandResult> => {
    try {
      const action = command.action;
      if (isPageToolCommand(command)) {
        if (!isBrowserPageAction(action)) throw new Error(`unknown sidebar page action "${String(action)}"`);
        const value = await runPageCommand(command, action);
        return { ok: true, value };
      }
      if (!isBrowserTabAction(action)) throw new Error(`unknown sidebar action "${String(action)}"`);
      const value = await runTabCommand(command, action);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
  }, [runPageCommand, runTabCommand]);
  executeRef.current = executeCommand;

  const clientIdRef = useRef<string | null>(null);
  if (clientIdRef.current === null) clientIdRef.current = newClientId();
  const ownedSessionIdsKey = useMemo(() => {
    const ids = new Set<string>();
    for (const tab of tabs) {
      if (tab.sessionId !== "") ids.add(tab.sessionId);
    }
    return [...ids].sort().join("\n");
  }, [tabs]);
  const selectedSessionId = hostRef.current.getSelectedSessionId();
  const wakePollRef = useRef<() => void>(() => {});
  useEffect(() => {
    wakePollRef.current();
  }, [ownedSessionIdsKey, selectedSessionId]);

  useEffect(() => {
    const controller = new AbortController();
    let stopped = false;
    let parked: AbortController | null = null;
    let wakeParked: (() => void) | null = null;
    const sessionQueue = new BrowserSessionQueue();
    wakePollRef.current = () => wakeParked?.();
    const postResult = async (id: string, result: BrowserCommandResult): Promise<void> => {
      const body = JSON.stringify({
        id,
        ok: result.ok === true,
        ...(result.value !== undefined ? { value: result.value } : {}),
        ...(typeof result.error === "string" ? { error: result.error } : {}),
      });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (stopped || controller.signal.aborted) return;
        try {
          const response = await fetch("/api/browser/result", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
            signal: controller.signal,
          });
          if (response.ok) return;
        } catch {
          if (stopped || controller.signal.aborted) return;
        }
        if (attempt < 3) await delayWithSignal(250 * (attempt + 1), controller.signal);
      }
    };
    const pollOnce = async (request: AbortController): Promise<BrowserCommandEntry[]> => {
      const sessionId = hostRef.current.getSelectedSessionId() ?? "";
      const ownedSessions = [...new Set(tabsRef.current.map((tab) => tab.sessionId).filter((id) => id !== ""))];
      const params = new URLSearchParams({
        clientId: clientIdRef.current ?? "",
        sessionId,
        carrier: await resolveBrowserCarrier(),
        tabCount: String(tabsRef.current.length),
      });
      for (const id of ownedSessions) params.append("ownedSessionId", id);
      const response = await fetch(`/api/browser/poll?${params.toString()}`, {
        signal: request.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`bridge poll failed with HTTP ${response.status}`);
      const commands = parseBrowserPollResponse(await response.json());
      if (commands === null) throw new Error("bridge poll returned an invalid payload");
      return commands;
    };
    const runCommand = (command: BrowserCommandEntry): void => {
      void sessionQueue.run(command.sessionId, async () => {
        if (stopped || controller.signal.aborted) return;
        const result = await executeRef.current(command);
        if (stopped || controller.signal.aborted) return;
        await postResult(command.id, result);
      });
    };
    const launchPoll = (): { request: AbortController; done: Promise<{ kind: "done" } | { kind: "error"; error: unknown }> } => {
      const request = new AbortController();
      parked = request;
      const abortOnStop = () => request.abort();
      controller.signal.addEventListener("abort", abortOnStop, { once: true });
      const commands = pollOnce(request).finally(() => {
        controller.signal.removeEventListener("abort", abortOnStop);
        if (parked === request) parked = null;
      });
      void commands.then((entries) => {
        if (stopped || controller.signal.aborted) return;
        for (const command of entries) runCommand(command);
      }, () => {});
      return {
        request,
        done: commands.then(
          () => ({ kind: "done" as const }),
          (error: unknown) => ({ kind: "error" as const, error }),
        ),
      };
    };
    const loop = async (): Promise<void> => {
      let failures = 0;
      while (!stopped && !controller.signal.aborted) {
        const { done } = launchPoll();
        let wakeNow: () => void = () => {};
        const wakePromise = new Promise<"wake">((resolve) => {
          wakeNow = () => resolve("wake");
        });
        wakeParked = wakeNow;
        const outcome = await Promise.race([
          done,
          wakePromise.then(() => ({ kind: "wake" as const, error: undefined })),
        ]);
        if (wakeParked === wakeNow) wakeParked = null;
        if (stopped || controller.signal.aborted) return;
        if (outcome.kind === "wake") {
          failures = 0;
          continue;
        }
        if (outcome.kind === "error") {
          failures += 1;
          await delayWithSignal(Math.min(5000, 400 * failures), controller.signal);
          continue;
        }
        failures = 0;
      }
    };
    void loop();
    return () => {
      stopped = true;
      controller.abort();
      parked?.abort();
      wakeParked = null;
      wakePollRef.current = () => {};
    };
  }, []);

  return {
    tabs,
    openTab,
    closeTab,
    closeTabsForSession,
    rekeyTabsForSession,
    updateTab,
    registerHandle,
  };
}
