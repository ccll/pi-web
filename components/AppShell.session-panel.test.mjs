import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createJiti } from "jiti";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  browserTabsForSession,
  rekeyPanelOwner,
  sessionPanelOwner,
  switchPanelWorkspace,
} = await jiti.import("./session-panel-state.ts");
const { terminalTabsForOwner } = await jiti.import("./terminal-tab-state.ts");

const repairStart = source.indexOf("  // Repair an active tab");
const repairEffectStart = source.indexOf("  useEffect(() => {", repairStart);
const repairEffectEnd = source.indexOf("  // Suppresses sessionKey bump", repairEffectStart);
assert.ok(repairStart !== -1 && repairEffectStart !== -1 && repairEffectEnd > repairEffectStart);
const repairEffect = stripTypeScriptTypes(source.slice(repairEffectStart, repairEffectEnd));

function repairHarness({
  activeFileTabId,
  sessionId = "session-a",
  browserTabs = [],
  fileTabs = [],
  terminalTabs = [],
  visibleAgentTabs = [],
  longLivedTabs = [],
  gitHistoryCwd = null,
  backgroundTasksOpen = false,
  panelOwner = sessionPanelOwner("session-a"),
  sideTabOwner = "root-a",
  restoredSideActive = null,
  pendingSideTabs = [],
} = {}) {
  const context = vm.createContext({
    activeFileTabId,
    selectedSession: sessionId === null ? null : { id: sessionId },
    browserTabs,
    fileTabs,
    terminalTabs,
    visibleAgentTabs,
    longLivedTabs,
    gitHistoryCwd,
    backgroundTasksOpen,
    BACKGROUND_TASKS_TAB_ID: "background-tasks",
    panelOwner,
    sideTabOwner,
    restoredSideActiveRef: { current: restoredSideActive },
    restoredSideTabsRef: {
      current: { owner: sideTabOwner, ids: new Set(pendingSideTabs.map((id) => `agent:${id}`)) },
    },
    browserTabsForSession,
    terminalTabsForOwner,
    LONG_LIVED_UI_TAB_PREFIX: "extension-ui:",
    GIT_HISTORY_TAB_ID: "git:history",
    rightPanelOpen: true,
    setActiveFileTabId(value) { context.activeFileTabId = value; },
    setRightPanelOpen(value) { context.rightPanelOpen = value; },
    useEffect(callback) { callback(); },
  });
  vm.runInContext(`{ ${repairEffect} }`, context);
  return context;
}

test("repair leaves an available active tab untouched", () => {
  const terminal = { id: "0123456789abcdef0123456789abcdef", owner: "session:session-a" };
  const cases = [
    { activeFileTabId: "file:/repo/a.ts", fileTabs: [{ id: "file:/repo/a.ts" }] },
    { activeFileTabId: "browser:a", browserTabs: [{ id: "browser:a", sessionId: "session-a" }] },
    { activeFileTabId: terminal.id, terminalTabs: [terminal] },
    { activeFileTabId: "agent:child-a", visibleAgentTabs: [{ sessionId: "child-a", owner: "session:session-a", label: "Plan" }] },
    { activeFileTabId: "extension-ui:1", longLivedTabs: [{ id: "extension-ui:1" }] },
    { activeFileTabId: "git:history", gitHistoryCwd: "/repo" },
    { activeFileTabId: "background-tasks", backgroundTasksOpen: true },
  ];
  for (const input of cases) {
    const context = repairHarness(input);
    assert.equal(context.activeFileTabId, input.activeFileTabId);
    assert.equal(context.rightPanelOpen, true);
  }
});

test("repair treats a closed background-tasks tab as unavailable", () => {
  const context = repairHarness({
    activeFileTabId: "background-tasks",
    backgroundTasksOpen: false,
    fileTabs: [{ id: "file:/repo/a.ts" }],
  });
  assert.equal(context.activeFileTabId, "file:/repo/a.ts");
  assert.equal(context.rightPanelOpen, true);
});

test("repair falls back from a vanished tab in the documented order", () => {
  const base = {
    activeFileTabId: "browser:gone",
    browserTabs: [
      { id: "browser:one", sessionId: "session-a" },
      { id: "browser:two", sessionId: "session-a" },
      { id: "browser:other", sessionId: "session-b" },
    ],
    fileTabs: [{ id: "file:/repo/a.ts" }, { id: "file:/repo/b.ts" }],
    terminalTabs: [
      { id: "0123456789abcdef0123456789abcdef", owner: "session:session-a" },
      { id: "fedcba9876543210fedcba9876543210", owner: "session:session-b" },
    ],
  };
  const withSide = repairHarness({
    ...base,
    visibleAgentTabs: [{ sessionId: "side-a", side: true, label: "Side" }],
    restoredSideActive: "agent:side-a",
  });
  assert.equal(withSide.activeFileTabId, "agent:side-a");

  const withBrowser = repairHarness(base);
  assert.equal(withBrowser.activeFileTabId, "browser:two");

  const withFile = repairHarness({ ...base, browserTabs: [{ id: "browser:other", sessionId: "session-b" }] });
  assert.equal(withFile.activeFileTabId, "file:/repo/b.ts");

  const withTerminal = repairHarness({
    ...base,
    browserTabs: [{ id: "browser:other", sessionId: "session-b" }],
    fileTabs: [],
  });
  assert.equal(withTerminal.activeFileTabId, "0123456789abcdef0123456789abcdef");

  const withNothing = repairHarness({
    activeFileTabId: "browser:gone",
    browserTabs: [{ id: "browser:other", sessionId: "session-b" }],
  });
  assert.equal(withNothing.activeFileTabId, null);
  assert.equal(withNothing.rightPanelOpen, false);
});

test("repair treats other owners' terminals and subagent tabs as hidden", () => {
  const hiddenTerminal = { id: "0123456789abcdef0123456789abcdef", owner: "session:session-b" };
  let context = repairHarness({
    activeFileTabId: hiddenTerminal.id,
    terminalTabs: [hiddenTerminal],
    fileTabs: [{ id: "file:/repo/a.ts" }],
  });
  assert.equal(context.activeFileTabId, "file:/repo/a.ts");

  context = repairHarness({
    activeFileTabId: "agent:child-b",
    visibleAgentTabs: [
      { sessionId: "side-a", side: true, label: "Side" },
      { sessionId: "child-a", owner: "session:session-a", label: "Plan" },
    ],
    restoredSideActive: "agent:side-a",
    pendingSideTabs: ["side-a"],
  });
  assert.equal(context.activeFileTabId, "agent:side-a");

  // The side tab may only be pending in the side-tabs effect this same commit;
  // it still counts as available for the active side tab.
  context = repairHarness({
    activeFileTabId: "agent:side-a",
    pendingSideTabs: ["side-a"],
  });
  assert.equal(context.activeFileTabId, "agent:side-a");
});

const switchStart = source.indexOf("  const switchPanelOwner = useCallback(");
const switchEnd = source.indexOf("\n  // Same path format", switchStart);
assert.ok(switchStart !== -1 && switchEnd > switchStart);
const switchCallback = stripTypeScriptTypes(source.slice(switchStart, switchEnd));

function createSwitchHarness({ owner = sessionPanelOwner("session-a"), fileTabs = [], gitHistoryCwd = null, activeTabId = null, open = false } = {}) {
  const state = { fileTabs, gitHistoryCwd, activeTabId, open };
  const panelWorkspacesRef = { current: new Map() };
  const livePanelRef = {
    current: { fileTabs: state.fileTabs, gitHistoryCwd: state.gitHistoryCwd, activeTabId: state.activeTabId, open: state.open },
  };
  const panelGenerationRef = { current: 0 };
  const panelOwnerRef = { current: owner };
  const activeFileTabIdRef = { current: activeTabId };
  const rightPanelOpenRef = { current: open };
  const backgroundTasksOpenRef = { current: false };
  const keptIds = [];
  const savedSide = [];
  const context = vm.createContext({
    useCallback: (callback) => callback,
    panelWorkspacesRef,
    livePanelRef,
    panelGenerationRef,
    panelOwnerRef,
    activeFileTabIdRef,
    rightPanelOpenRef,
    backgroundTasksOpenRef,
    sideTabsReadyRef: { current: true },
    sideTabOwnerRef: { current: "root-a" },
    sideTabsSavedOnWorkspaceSwitchRef: { current: false },
    rememberSideTabs(key) {
      savedSide.push({ key, active: activeFileTabIdRef.current, open: rightPanelOpenRef.current });
    },
    switchPanelWorkspace,
    setPanelGeneration(value) { panelGenerationRef.current = value; },
    setFileTabs(value) {
      state.fileTabs = typeof value === "function" ? value(state.fileTabs) : value;
      livePanelRef.current.fileTabs = state.fileTabs;
    },
    setKeptFileTabIds(value) { keptIds.push(value); },
    setGitHistoryCwd(value) {
      state.gitHistoryCwd = typeof value === "function" ? value(state.gitHistoryCwd) : value;
      livePanelRef.current.gitHistoryCwd = state.gitHistoryCwd;
    },
    setActiveFileTabId(value) {
      state.activeTabId = typeof value === "function" ? value(state.activeTabId) : value;
      activeFileTabIdRef.current = state.activeTabId;
      livePanelRef.current.activeTabId = state.activeTabId;
    },
    setRightPanelOpen(value) {
      state.open = typeof value === "function" ? value(state.open) : value;
      rightPanelOpenRef.current = state.open;
      livePanelRef.current.open = state.open;
    },
    setBackgroundTasksOpen(value) { backgroundTasksOpenRef.current = value; },
  });
  const switchPanelOwner = vm.runInContext(`${switchCallback}\nswitchPanelOwner`, context);
  return { context, state, switchPanelOwner, panelWorkspacesRef, panelOwnerRef, keptIds, savedSide };
}

test("switchPanelOwner parks and restores whole workspaces and saves side tabs before changing them", () => {
  const tabA = { id: "file:/repo/a.ts", filePath: "/repo/a.ts" };
  const tabB = { id: "file:/repo/b.ts", filePath: "/repo/b.ts" };
  const harness = createSwitchHarness({
    fileTabs: [tabA],
    gitHistoryCwd: "/repo",
    activeTabId: tabA.id,
    open: true,
  });
  harness.switchPanelOwner(sessionPanelOwner("session-b"));
  assert.deepEqual(harness.state, { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false });
  assert.deepEqual(harness.savedSide, [{ key: "root-a", active: tabA.id, open: true }]);
  assert.equal(harness.context.sideTabsSavedOnWorkspaceSwitchRef.current, true);
  assert.deepEqual(harness.panelWorkspacesRef.current.get(sessionPanelOwner("session-a")), {
    fileTabs: [tabA],
    gitHistoryCwd: "/repo",
    activeTabId: tabA.id,
    open: true,
    generation: 0,
  });

  harness.state.fileTabs = [tabB];
  harness.state.gitHistoryCwd = null;
  harness.state.activeTabId = tabB.id;
  harness.state.open = false;
  harness.context.activeFileTabIdRef.current = tabB.id;
  harness.context.rightPanelOpenRef.current = false;
  harness.context.livePanelRef.current = { ...harness.state };
  harness.switchPanelOwner(sessionPanelOwner("session-a"));
  assert.deepEqual(harness.state, { fileTabs: [tabA], gitHistoryCwd: "/repo", activeTabId: tabA.id, open: true });
  assert.equal(harness.panelOwnerRef.current, sessionPanelOwner("session-a"));
  assert.deepEqual(harness.panelWorkspacesRef.current.get(sessionPanelOwner("session-b")), {
    fileTabs: [tabB],
    gitHistoryCwd: null,
    activeTabId: tabB.id,
    open: false,
    generation: 1,
  });
});

test("switchPanelOwner dropCurrent does not carry the deleted session's workspace", () => {
  const tabA = { id: "file:/repo/a.ts", filePath: "/repo/a.ts" };
  const harness = createSwitchHarness({
    fileTabs: [tabA],
    activeTabId: tabA.id,
    open: true,
  });
  harness.switchPanelOwner("new:draft-1", { dropCurrent: true });
  assert.deepEqual(harness.state, { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false });
  assert.equal(harness.panelWorkspacesRef.current.has(sessionPanelOwner("session-a")), false);
  assert.equal(harness.panelOwnerRef.current, "new:draft-1");
});

const rekeyStart = source.indexOf("  const rekeyPanelOwner = useCallback(");
const rekeyEnd = source.indexOf("\n  const switchPanelOwner", rekeyStart);
assert.ok(rekeyStart !== -1 && rekeyEnd > rekeyStart);
const rekeyCallback = stripTypeScriptTypes(source.slice(rekeyStart, rekeyEnd));

test("rekeyPanelOwner moves parked workspaces and owner tags for a promoted composer or fork", () => {
  const parked = { fileTabs: [{ id: "file:/x" }], gitHistoryCwd: "/repo", activeTabId: "file:/x", open: true, generation: 0 };
  const panelWorkspacesRef = { current: new Map([["new:draft-1", parked]]) };
  const panelOwnerRef = { current: "new:draft-1" };
  const state = { terminalTabs: [{ id: "t1", cwd: "/repo", n: 1, owner: "new:draft-1" }], agentTabs: [{ sessionId: "side-1", label: "Side", side: true }, { sessionId: "child-1", label: "Plan", owner: "new:draft-1" }] };
  const browserRekeys = [];
  const context = vm.createContext({
    useCallback: (callback) => callback,
    panelWorkspacesRef,
    panelOwnerRef,
    terminalTabs: state.terminalTabs,
    agentTabs: state.agentTabs,
    rekeyParkedPanelOwner: rekeyPanelOwner,
    rekeyBrowserTabsForSession: (from, to) => browserRekeys.push([from, to]),
    setTerminalTabs(value) { state.terminalTabs = typeof value === "function" ? value(state.terminalTabs) : value; },
    setAgentTabs(value) { state.agentTabs = typeof value === "function" ? value(state.agentTabs) : value; },
  });
  const rekey = vm.runInContext(`${rekeyCallback}\nrekeyPanelOwner`, context);
  rekey("new:draft-1", sessionPanelOwner("real"));
  assert.equal(panelOwnerRef.current, sessionPanelOwner("real"));
  assert.equal(panelWorkspacesRef.current.has("new:draft-1"), false);
  assert.deepEqual(panelWorkspacesRef.current.get(sessionPanelOwner("real")), parked);
  assert.equal(state.terminalTabs[0].owner, "session:real");
  assert.equal(state.agentTabs.find((tab) => tab.sessionId === "child-1").owner, "session:real");
  assert.equal(state.agentTabs.find((tab) => tab.sessionId === "side-1").owner, undefined);
  assert.deepEqual(browserRekeys, []);

  rekey(sessionPanelOwner("real"), sessionPanelOwner("forked"), { fromSessionId: "real", toSessionId: "forked" });
  assert.equal(panelOwnerRef.current, sessionPanelOwner("forked"));
  assert.equal(state.terminalTabs[0].owner, sessionPanelOwner("forked"));
  assert.equal(state.agentTabs.find((tab) => tab.sessionId === "child-1").owner, sessionPanelOwner("forked"));
  assert.equal(state.agentTabs.find((tab) => tab.sessionId === "side-1").owner, undefined);
  assert.deepEqual(browserRekeys, [["real", "forked"]]);
});

test("the strip, order key and renderers filter terminals, agents and browser tabs by owner", () => {
  const panelStart = source.indexOf("  const panelTabs: Tab[] = orderPanelTabs([");
  const panelEnd = source.indexOf("  // A closed tab leaves the saved order", panelStart);
  assert.ok(panelStart !== -1 && panelEnd > panelStart);
  const panelTabs = source.slice(panelStart, panelEnd);
  assert.match(panelTabs, /browserTabsForSession\(browserTabs, selectedSession\?\.id\)\.map/);
  assert.match(panelTabs, /terminalTabsForOwner\(terminalTabs, panelOwner\)\.map/);
  assert.match(panelTabs, /\.\.\.visibleAgentTabs\.map/);
  assert.doesNotMatch(panelTabs, /\.\.\.agentTabs\.map/);

  const liveStart = source.indexOf("  const livePanelTabIdsKey");
  const liveEnd = source.indexOf("  }, [livePanelTabIdsKey]);", liveStart);
  const liveIds = source.slice(liveStart, liveEnd);
  assert.match(liveIds, /browserTabs\.map\(\(tab\) => tab\.id\)/);
  assert.match(liveIds, /terminalTabs\.map\(\(tab\) => tab\.id\)/);
  assert.match(liveIds, /agentTabs\.map\(\(tab\) => `agent:\$\{tab\.sessionId\}`\)/);
  assert.match(liveIds, /parkedPanelTabIds/);

  assert.match(source, /hidden=\{tab\.id !== activeFileTabId \|\| tab\.owner !== panelOwner\}/);
  assert.match(source, /active=\{rightPanelOpen && tab\.id === activeFileTabId && tab\.owner === panelOwner\}/);
  assert.doesNotMatch(source, /changeFileWorkspace|sessionPanelStatesRef|rememberSessionPanel/);
});

test("navigation handlers switch or rekey the session panel owner", () => {
  const body = (name, next) => {
    const start = source.indexOf(`  const ${name} = useCallback`);
    const end = source.indexOf(`\n  const ${next}`, start);
    assert.ok(start !== -1 && end > start, `${name} not found`);
    return source.slice(start, end);
  };
  assert.match(body("restoreWorkspaceContext", "handleCwdChange"), /switchPanelOwner\(sessionPanelOwner\(s\.id\)\)/);
  assert.match(body("handleCwdChange", "handleSelectSession"), /switchPanelOwner\(freshPanelOwner\(draftId\)\)/);
  assert.match(body("handleSelectSession", "handleNewSession"), /switchPanelOwner\(sessionPanelOwner\(session\.id\)\)/);
  const newSession = source.slice(
    source.indexOf("  const handleNewSession = useCallback"),
    source.indexOf("\n  // Global keyboard shortcuts"),
  );
  assert.match(newSession, /rekeyPanelOwner\(panelOwnerRef\.current, freshPanelOwner\(sessionId\)\)/);
  assert.match(newSession, /switchPanelOwner\(freshPanelOwner\(sessionId\)\)/);
  assert.match(body("handleSessionCreated", "deliverSessionNotification"), /rekeyPanelOwner\(fromOwner, sessionPanelOwner\(session\.id\)/);
  assert.match(body("handleSessionForked", "handleInitialRestoreDone"), /rekeyPanelOwner\(/);
  assert.match(body("handleSessionForked", "handleInitialRestoreDone"), /sessionPanelOwner\(newSessionId\)/);
  const deleted = body("handleSessionDeleted", "handleOpenFile");
  assert.match(deleted, /forgetPanelOwner\(panelWorkspacesRef\.current, owner\)/);
  assert.match(deleted, /switchPanelOwner\(freshPanelOwner\(draftId\), \{ dropCurrent: true \}\)/);
});
