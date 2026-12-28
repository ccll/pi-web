export interface TerminalTab {
  id: string;
  cwd: string;
  /** Which of its folder's terminals this is, shown as "name (2)" from the second on. Fixed for the tab's life. */
  n: number;
  /** The panel workspace that owns this terminal (session:<id> or new:<draft id>). */
  owner?: string;
  restored?: boolean;
  closing?: "close" | "restart";
}

export const TERMINAL_TABS_KEY = "pi-web:terminal-tabs";

export function newTerminalTab(cwd: string, n = 1, owner?: string): TerminalTab {
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return owner === undefined ? { id, cwd, n } : { id, cwd, n, owner };
}

export function terminalTabsForOwner(tabs: readonly TerminalTab[], owner: string): TerminalTab[] {
  return tabs.filter((tab) => tab.owner === owner);
}

/** The lowest number no open terminal of `cwd` has, so a closed terminal's number is used again. */
export function nextTerminalNumber(tabs: readonly TerminalTab[], cwd: string): number {
  let n = 1;
  while (tabs.some((tab) => tab.cwd === cwd && tab.n === n)) n += 1;
  return n;
}

export function terminalTabLabel(tab: TerminalTab, folderName: string): string {
  return tab.n > 1 ? `${folderName} (${tab.n})` : folderName;
}

export function restoreTerminalTabs(raw: string | null): { tabs: TerminalTab[]; activeId: string | null; open: boolean } {
  try {
    const saved = JSON.parse(raw ?? "null");
    const tabs: TerminalTab[] = [];
    for (const tab of Array.isArray(saved?.tabs) ? saved.tabs : []) {
      if (tab && typeof tab.id === "string" && /^[a-f0-9]{32}$/.test(tab.id)
        && typeof tab.cwd === "string" && tab.cwd.trim()
        && typeof tab.owner === "string" && tab.owner.trim()
        && !tabs.some((existing) => existing.id === tab.id)) {
        // Tabs saved before a folder could have several terminals have no number: each was its folder's only one.
        tabs.push({ id: tab.id, cwd: tab.cwd, n: Number.isSafeInteger(tab.n) && tab.n > 0 ? tab.n : 1, owner: tab.owner, restored: true });
      }
    }
    return { tabs, activeId: tabs.some((tab) => tab.id === saved.activeId) ? saved.activeId : null, open: saved?.open === true };
  } catch {
    return { tabs: [], activeId: null, open: false };
  }
}
