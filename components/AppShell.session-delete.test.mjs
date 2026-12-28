import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createJiti } from "jiti";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { freshPanelOwner, sessionPanelOwner } = await jiti.import("./session-panel-state.ts");

function handleSessionDeletedBody() {
  const start = source.indexOf("  const handleSessionDeleted = useCallback");
  const end = source.indexOf("  const handleOpenFile = useCallback", start);
  assert.notEqual(start, -1, "handleSessionDeleted callback not found");
  assert.notEqual(end, -1, "handleOpenFile callback not found after handleSessionDeleted");
  return source.slice(start, end);
}

// Runs the actual callback in a vm sandbox. `capturedSelectedSession` models
// the stale state the closure captured at the delete click; `active` is what
// the render-synced ref holds when the DELETE finally completes.
function runHandleSessionDeleted(capturedSelectedSession, active, {
  panelWorkspaces = new Map(),
  terminalTabs = [],
  agentTabs = [],
} = {}) {
  const state = {
    setSelectedSession: [],
    setNewSessionCwd: [],
    newSessionDraftId: null,
    sessionKey: 0,
    routerReplaced: null,
    refreshBumped: false,
    panelWorkspaces,
    terminalTabs,
    agentTabs,
    forgottenOwners: [],
    closedBrowserSessions: [],
    switches: [],
  };
  const context = vm.createContext({
    crypto: globalThis.crypto,
    window: { location: { pathname: "/", search: "" } },
    router: { replace: (url) => { state.routerReplaced = url; } },
    capturedSelectedSession,
    selectedSession: capturedSelectedSession, // the stale closure value, if the code reads it
    selectedSessionRef: { current: active },
    activeNewSessionDraftKeyRef: { current: null },
    panelWorkspacesRef: { current: panelWorkspaces },
    sessionPanelOwner,
    freshPanelOwner,
    invalidateWorkspaceRestore() {},
    forgetPanelOwner(states, owner) {
      state.forgottenOwners.push(owner);
      states.delete(owner);
    },
    switchPanelOwner(owner, options) {
      state.switches.push({ owner, options });
    },
    closeBrowserTabsForSession(sessionId) { state.closedBrowserSessions.push(sessionId); },
    clearTabOpenSession() {},
    setRefreshKey: () => { state.refreshBumped = true; },
    setTerminalTabs: (value) => {
      state.terminalTabs = typeof value === "function" ? value(state.terminalTabs) : value;
    },
    setAgentTabs: (value) => {
      state.agentTabs = typeof value === "function" ? value(state.agentTabs) : value;
    },
    setNewSessionDraftId: (id) => { state.newSessionDraftId = id; },
    setSelectedSession: (value) => { state.setSelectedSession.push(value); },
    setNewSessionCwd: (value) => { state.setNewSessionCwd.push(value); },
    setSessionKey: (fn) => { state.sessionKey = fn(state.sessionKey); },
    setActiveTopPanel() {},
    useCallback: (callback) => callback,
  });
  vm.runInContext(stripTypeScriptTypes(`${handleSessionDeletedBody()}
    handleSessionDeleted("gone-session");
  `), context);
  return state;
}

test("an extension's session end leaves the session and closes only its panel", () => {
  assert.match(source, /onSessionEnded=\{handleSessionEnded\}/);
  const start = source.indexOf("  const handleSessionEnded = useCallback");
  const end = source.indexOf("  // The Agents switcher's Delete", start);
  const state = { deleted: [], closed: [] };
  const context = vm.createContext({
    useCallback: (callback) => callback,
    handleSessionDeleted: (id) => state.deleted.push(id),
    handleCloseFileTab: (id) => state.closed.push(id),
  });
  vm.runInContext(stripTypeScriptTypes(`${source.slice(start, end)}
    handleSessionEnded("side-session");
  `), context);
  assert.deepEqual(state.deleted, ["side-session"]);
  assert.deepEqual(state.closed, ["agent:side-session"]);
});

test("a delete completing after the user navigated away keeps the new chat and cleans only the deleted owner", () => {
  const deleting = { id: "gone-session", cwd: "/project-a", projectKey: "/project-a" };
  const navigatedTo = { id: "next-session", cwd: "/project-b", projectKey: "/project-b" };
  const owner = sessionPanelOwner("gone-session");
  const terminal = { id: "0123456789abcdef0123456789abcdef", cwd: "/project-a", n: 1, owner };
  const otherTerminal = { id: "fedcba9876543210fedcba9876543210", cwd: "/project-b", n: 1, owner: sessionPanelOwner("next-session") };
  const panelWorkspaces = new Map([
    [owner, { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false, generation: 0 }],
    [sessionPanelOwner("next-session"), { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false, generation: 0 }],
  ]);
  const state = runHandleSessionDeleted(deleting, navigatedTo, {
    panelWorkspaces,
    terminalTabs: [terminal, otherTerminal],
    agentTabs: [
      { sessionId: "side-1", label: "Side", side: true },
      { sessionId: "child-gone", label: "Gone", owner },
      { sessionId: "child-gone-other-owner", label: "Other", owner: sessionPanelOwner("next-session") },
    ],
  });
  assert.equal(state.refreshBumped, true, "sidebar list still refreshes");
  assert.deepEqual(state.setSelectedSession, [], "selection is untouched");
  assert.deepEqual(state.setNewSessionCwd, [], "no empty composer");
  assert.equal(state.newSessionDraftId, null);
  assert.equal(state.sessionKey, 0, "chat does not remount");
  assert.equal(state.routerReplaced, null, "URL does not move");
  assert.deepEqual(state.forgottenOwners, [owner]);
  assert.deepEqual(state.closedBrowserSessions, ["gone-session"]);
  assert.deepEqual(state.switches, [], "the live panel of the next session does not move");
  assert.equal(panelWorkspaces.has(owner), false);
  assert.ok(panelWorkspaces.has(sessionPanelOwner("next-session")));
  assert.equal(state.terminalTabs.find((tab) => tab.id === terminal.id).closing, "close");
  assert.equal(state.terminalTabs.find((tab) => tab.id === otherTerminal.id).closing, undefined);
  assert.deepEqual(
    Array.from(state.agentTabs, (tab) => tab.sessionId),
    ["side-1", "child-gone-other-owner"],
  );
});

test("a delete completing while the user is still on it falls back to an empty composer and drops the live panel", () => {
  const session = { id: "gone-session", cwd: "/project-a", projectKey: "/project-a" };
  const state = runHandleSessionDeleted(session, session);
  assert.equal(state.refreshBumped, true);
  assert.deepEqual(state.setSelectedSession, [null]);
  assert.deepEqual(state.setNewSessionCwd, ["/project-a"]);
  assert.ok(state.newSessionDraftId);
  assert.equal(state.sessionKey, 1, "chat remounts as a fresh composer");
  assert.equal(state.routerReplaced, `?cwd=${encodeURIComponent("/project-a")}`);
  assert.equal(state.forgottenOwners[0], sessionPanelOwner("gone-session"));
  assert.equal(state.switches.length, 1);
  assert.equal(state.switches[0].owner, freshPanelOwner(state.newSessionDraftId));
  assert.deepEqual(JSON.parse(JSON.stringify(state.switches[0].options)), { dropCurrent: true });
});

test("a side chat's stored draft goes only once its delete succeeded", async () => {
  const start = source.indexOf("  const handleDeleteFamilyMember = useCallback");
  const end = source.indexOf("\n  }, [", start);
  assert.notEqual(start, -1, "handleDeleteFamilyMember callback not found");
  for (const refusal of [null, { error: "HTTP 500" }]) {
    const cleared = [];
    const context = vm.createContext({
      useCallback: (callback) => callback,
      deleteFamilyMember: async () => refusal,
      clearDraft: (id) => cleared.push(id),
      handleCloseFileTab() {},
      selectedSessionRef: { current: null },
      handleSelectSession() {},
      setRefreshKey() {},
      handleSessionDeleted() {},
    });
    const handleDeleteFamilyMember = vm.runInContext(stripTypeScriptTypes(`${source.slice(start, end)}\n  }, []);\nhandleDeleteFamilyMember`), context);
    const error = await handleDeleteFamilyMember("side-chat", { id: "main" });
    assert.equal(error, refusal?.error ?? null);
    assert.deepEqual(cleared, refusal ? [] : ["side-chat"]);
  }
});
