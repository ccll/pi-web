/**
 * Per-owner memory of the right panel workspace. Client only, kept in page
 * memory: each session (or fresh composer draft) has its own file tabs, git
 * history tab, active tab and open state. Switching owners parks the live
 * workspace and restores the target's, so two sessions in one project never
 * share file tabs. Browser tabs are stored per session in useBrowserSidebar;
 * terminals and subagent tabs carry their owner in AppShell.
 */

import type { FileViewerState } from "@/lib/file-viewer-state";
import { saveFileViewerState } from "./file-tab-state";
import type { Tab } from "./TabBar";

export function sessionPanelOwner(sessionId: string): string {
  return `session:${sessionId}`;
}

export function freshPanelOwner(draftId: string): string {
  return `new:${draftId}`;
}

export interface PanelWorkspaceState {
  fileTabs: Tab[];
  gitHistoryCwd: string | null;
  activeTabId: string | null;
  open: boolean;
  /** The fork-only background-tasks tab is open in this workspace. */
  backgroundTasksOpen?: boolean;
}

// A parked workspace keeps the generation its tabs were live in: the viewer
// that unmounts after the switch reports under it, so its state lands in these
// tabs even when the workspace switched to has the same file open.
export interface ParkedPanelWorkspace extends PanelWorkspaceState {
  generation: number;
}

export function emptyPanelWorkspace(): PanelWorkspaceState {
  return { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false };
}

export function switchPanelWorkspace(
  states: Map<string, ParkedPanelWorkspace>,
  currentOwner: string | null,
  nextOwner: string,
  current: PanelWorkspaceState,
  generation: number,
): PanelWorkspaceState {
  if (currentOwner === nextOwner) return current;
  if (currentOwner) states.set(currentOwner, { ...current, generation });
  const parked = states.get(nextOwner);
  if (!parked) return emptyPanelWorkspace();
  // Live tabs are never parked: the map holds only the workspaces left.
  states.delete(nextOwner);
  return {
    fileTabs: parked.fileTabs,
    gitHistoryCwd: parked.gitHistoryCwd,
    activeTabId: parked.activeTabId,
    open: parked.open,
    ...(parked.backgroundTasksOpen !== undefined ? { backgroundTasksOpen: parked.backgroundTasksOpen } : {}),
  };
}

export function saveParkedFileViewerState(
  states: Map<string, ParkedPanelWorkspace>,
  generation: number,
  tabId: string,
  viewerRevision: number,
  viewerState: FileViewerState,
): void {
  for (const [owner, workspace] of states) {
    if (workspace.generation !== generation) continue;
    states.set(owner, {
      ...workspace,
      fileTabs: saveFileViewerState(workspace.fileTabs, tabId, viewerRevision, viewerState),
    });
    return;
  }
}

export function forgetPanelOwner(states: Map<string, ParkedPanelWorkspace>, owner: string): void {
  states.delete(owner);
}

/** Move a parked workspace to another owner, as when a fresh composer becomes a real session. */
export function rekeyPanelOwner(
  states: Map<string, ParkedPanelWorkspace>,
  from: string,
  to: string,
): void {
  if (from === to) return;
  const parked = states.get(from);
  if (parked === undefined) return;
  states.delete(from);
  states.set(to, parked);
}

export interface SavedPanelState {
  open: boolean;
  activeTabId: string | null;
  backgroundTasksOpen?: boolean;
}

export function savedPanelState(
  states: Map<string, ParkedPanelWorkspace>,
  owner: string,
): SavedPanelState | null {
  const saved = states.get(owner);
  return saved === undefined
    ? null
    : {
      open: saved.open,
      activeTabId: saved.activeTabId,
      ...(saved.backgroundTasksOpen !== undefined ? { backgroundTasksOpen: saved.backgroundTasksOpen } : {}),
    };
}

/** Update a parked owner's open state and active tab, creating an empty workspace when absent. */
export function updateParkedPanel(
  states: Map<string, ParkedPanelWorkspace>,
  owner: string,
  updater: (state: SavedPanelState) => SavedPanelState,
): void {
  const existing = states.get(owner) ?? { ...emptyPanelWorkspace(), generation: -1 };
  const next = updater({
    open: existing.open,
    activeTabId: existing.activeTabId,
    ...(existing.backgroundTasksOpen !== undefined ? { backgroundTasksOpen: existing.backgroundTasksOpen } : {}),
  });
  states.set(owner, {
    ...existing,
    open: next.open,
    activeTabId: next.activeTabId,
    ...(next.backgroundTasksOpen !== undefined ? { backgroundTasksOpen: next.backgroundTasksOpen } : {}),
  });
}

/** The browser tabs the strip shows for the selected session; other sessions keep theirs mounted. */
export function browserTabsForSession<T extends { sessionId: string }>(
  tabs: readonly T[],
  sessionId: string | null | undefined,
): T[] {
  if (typeof sessionId !== "string" || sessionId === "") return [];
  return tabs.filter((tab) => tab.sessionId === sessionId);
}
