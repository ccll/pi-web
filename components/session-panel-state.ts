/**
 * Per-session memory of the right panel's open state and active tab. Client
 * only, kept in page memory: file tabs still park per project, while browser
 * tabs belong to the session that opened them. Returning to a session puts the
 * panel back as the person left it, including a hidden panel and the browser
 * tab it will show once the panel is opened again.
 */

export interface SessionPanelState {
  open: boolean;
  activeTabId: string | null;
}

export function rememberSessionPanelState(
  states: Map<string, SessionPanelState>,
  sessionId: string | null | undefined,
  state: SessionPanelState,
): void {
  if (typeof sessionId !== "string" || sessionId === "") return;
  states.set(sessionId, { open: state.open, activeTabId: state.activeTabId });
}

export function forgetSessionPanelState(states: Map<string, SessionPanelState>, sessionId: string): void {
  states.delete(sessionId);
}

export function savedSessionPanelState(
  states: Map<string, SessionPanelState>,
  sessionId: string | null | undefined,
): SessionPanelState | null {
  if (typeof sessionId !== "string" || sessionId === "") return null;
  const saved = states.get(sessionId);
  return saved === undefined ? null : { open: saved.open, activeTabId: saved.activeTabId };
}

export interface SessionPanelRestoreOptions {
  tabAvailable: (tabId: string) => boolean;
  fallbackActiveTabId: string | null;
}

/** Restore the saved panel, replacing an active tab that no longer exists. */
export function resolveSessionPanelState(
  saved: SessionPanelState,
  options: SessionPanelRestoreOptions,
): SessionPanelState {
  if (saved.activeTabId === null) return { open: saved.open, activeTabId: null };
  if (options.tabAvailable(saved.activeTabId)) {
    return { open: saved.open, activeTabId: saved.activeTabId };
  }
  return {
    open: saved.open && options.fallbackActiveTabId !== null,
    activeTabId: options.fallbackActiveTabId,
  };
}

/** The browser tabs the strip shows for the selected session; other sessions keep theirs mounted. */
export function browserTabsForSession<T extends { sessionId: string }>(
  tabs: readonly T[],
  sessionId: string | null | undefined,
): T[] {
  if (typeof sessionId !== "string" || sessionId === "") return [];
  return tabs.filter((tab) => tab.sessionId === sessionId);
}
