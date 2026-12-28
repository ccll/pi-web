import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createJiti } from "jiti";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const start = source.indexOf("  const sideTabOwner = activeSessionFamily?.root.id ?? null;");
const end = source.indexOf("  // sessionStorage is empty during SSR.", start);
assert.ok(start !== -1 && end > start);
const effect = stripTypeScriptTypes(source.slice(start, end));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { restoreSideTabs, sideTabsKey } = await jiti.import("./side-tab-state.ts");
const { sideChatTitle } = await jiti.import("../lib/session-family.ts");
const { sessionPanelOwner, switchPanelWorkspace } = await jiti.import("./session-panel-state.ts");

const sessions = [
  { id: "side-a", relation: { kind: "side", parentSessionId: "main-a" } },
  { id: "side-b", relation: { kind: "side", parentSessionId: "main-b" } },
];

function createSideHarness({
  root = "main-b",
  sessionId = "main-b",
  agentTabs = [],
  activeFileTabId = null,
  rightPanelOpen = false,
  store = new Map(),
  sideTabOwner = "main-a",
  savedOnWorkspaceSwitch = true,
  restoredSideActive = null,
  restoredSideTabIds = [],
}) {
  const context = vm.createContext({
    activeSessionFamily: { root: { id: root } },
    selectedSession: { id: sessionId },
    sideTabOwnerRef: { current: sideTabOwner },
    sideTabsReadyRef: { current: true },
    sideTabsSavedOnWorkspaceSwitchRef: { current: savedOnWorkspaceSwitch },
    restoredSideActiveRef: { current: restoredSideActive },
    restoredSideTabsRef: { current: { owner: null, ids: new Set(restoredSideTabIds) } },
    agentTabs,
    activeFileTabId,
    rightPanelOpen,
    catalogLoaded: true,
    initialSessionRestored: true,
    sessionCatalog: sessions,
    restoreSideTabs,
    sideTabsKey,
    window: { sessionStorage: { getItem: (key) => store.get(key) ?? null } },
    rememberSideTabs(key) {
      store.set(sideTabsKey(key), JSON.stringify({
        tabs: context.agentTabs.filter((tab) => tab.side),
        activeId: context.activeFileTabId,
        open: context.rightPanelOpen,
      }));
    },
    setAgentTabs(value) { context.agentTabs = typeof value === "function" ? value(context.agentTabs) : value; },
    setActiveFileTabId(value) { context.activeFileTabId = value; },
    setRightPanelOpen(value) { context.rightPanelOpen = value; },
    useEffect(callback) { callback(); },
  });
  const run = () => vm.runInContext(`{ ${effect} }`, context);
  return { context, run, store };
}

test("switching main sessions swaps side tabs, keeps subagent tabs, and restores active/open only for an empty panel", () => {
  const store = new Map([
    [sideTabsKey("main-a"), JSON.stringify({ tabs: [{ sessionId: "side-a", label: "A", side: true }], activeId: "agent:side-a", open: true })],
    [sideTabsKey("main-b"), JSON.stringify({ tabs: [{ sessionId: "side-b", label: "B", side: true }], activeId: "agent:side-b", open: true })],
  ]);
  const harness = createSideHarness({
    agentTabs: [
      { sessionId: "side-a", label: "A", side: true },
      { sessionId: "child-a", label: "Plan", owner: sessionPanelOwner("main-a") },
    ],
    store,
  });
  harness.run();
  assert.equal(harness.context.sideTabOwnerRef.current, "main-b");
  assert.deepEqual(Array.from(harness.context.agentTabs, (tab) => tab.sessionId), ["child-a", "side-b"]);
  assert.equal(harness.context.agentTabs.find((tab) => tab.sessionId === "child-a").owner, "session:main-a");
  assert.equal(harness.context.activeFileTabId, "agent:side-b");
  assert.equal(harness.context.rightPanelOpen, true);
  assert.equal(harness.context.restoredSideActiveRef.current, "agent:side-b");
  assert.deepEqual(Array.from(harness.context.restoredSideTabsRef.current.ids), ["agent:side-b"]);

  // Back to main-a: a workspace switch cleared active/open and saved main-b first.
  harness.context.activeSessionFamily = { root: { id: "main-a" } };
  harness.context.selectedSession = { id: "main-a" };
  harness.context.activeFileTabId = null;
  harness.context.rightPanelOpen = false;
  harness.context.sideTabsSavedOnWorkspaceSwitchRef.current = true;
  harness.run();
  assert.deepEqual(Array.from(harness.context.agentTabs, (tab) => tab.sessionId), ["child-a", "side-a"]);
  assert.equal(harness.context.activeFileTabId, "agent:side-a");
  assert.equal(harness.context.rightPanelOpen, true);
});

test("a workspace-restored active tab is not overridden by a restored side tab", () => {
  const store = new Map([
    [sideTabsKey("main-b"), JSON.stringify({ tabs: [{ sessionId: "side-b", label: "B", side: true }], activeId: "agent:side-b", open: false })],
  ]);
  const harness = createSideHarness({
    activeFileTabId: "file:/repo/a.ts",
    rightPanelOpen: true,
    store,
  });
  harness.run();
  assert.equal(harness.context.activeFileTabId, "file:/repo/a.ts");
  assert.equal(harness.context.rightPanelOpen, true);
  assert.deepEqual(Array.from(harness.context.agentTabs, (tab) => tab.sessionId), ["side-b"]);
});

test("an empty panel stays open while the page gets its first session, not across a switch", () => {
  const saved = JSON.stringify({ tabs: [{ sessionId: "side-a", label: "A", side: true }], activeId: "agent:side-a", open: false });
  const panel = (session) => {
    const context = vm.createContext({
      activeSessionFamily: null, selectedSession: null,
      sideTabOwnerRef: { current: null },
      sideTabsReadyRef: { current: false },
      sideTabsSavedOnWorkspaceSwitchRef: { current: false },
      restoredSideActiveRef: { current: null },
      restoredSideTabsRef: { current: { owner: null, ids: new Set() } },
      activeFileTabId: null, rightPanelOpen: true,
      catalogLoaded: false, initialSessionRestored: true,
      fileTabs: [], terminalTabs: [], sessionCatalog: sessions,
      restoreSideTabs, sideTabsKey,
      window: { sessionStorage: { getItem: (key) => key === sideTabsKey("main-a") ? saved : null } },
      rememberSideTabs() {}, setAgentTabs() {},
      setActiveFileTabId(value) { context.activeFileTabId = value; },
      setRightPanelOpen(value) { context.rightPanelOpen = value; },
      useEffect(callback) { callback(); },
    });
    const show = (id) => {
      Object.assign(context, { activeSessionFamily: id && { root: { id } }, selectedSession: id && { id } });
      vm.runInContext(`{ ${effect} }`, context);
      return [context.rightPanelOpen, context.activeFileTabId];
    };
    show(session);
    context.catalogLoaded = true;
    return show;
  };
  // A link to a session: its own saved panel was closed, and its side tab fills the open one.
  assert.deepEqual(panel("main-a")("main-a"), [true, "agent:side-a"]);
  // A new chat, then the session of its first prompt.
  const show = panel(null);
  assert.deepEqual(show(null), [true, null]);
  assert.deepEqual(show("main-c"), [true, null]);
  assert.deepEqual(show("main-b"), [false, null]);
});

test("two unnamed side tabs match the Agents list regardless of open order", () => {
  const start = source.indexOf("  const handleOpenSubagentTab = useCallback(");
  const end = source.indexOf("  // The agent switcher's side-panel button", start);
  assert.ok(start !== -1 && end > start);
  const context = vm.createContext({
    useCallback: (callback) => callback,
    panelOwnerRef: { current: "session:main" },
    tabs: [],
    setAgentTabs(update) { context.tabs = update(context.tabs); },
    setActiveFileTabId() {}, setRightPanelOpen() {},
    isMobile: false,
  });
  const family = [
    { id: "side-a", name: "Side chat", created: "2026-01-01", relation: { kind: "side" } },
    { id: "side-b", name: "Side chat", created: "2026-01-02", relation: { kind: "side" } },
  ];
  const open = vm.runInContext(`${stripTypeScriptTypes(source.slice(start, end))}\nhandleOpenSubagentTab`, context);
  open("side-b", sideChatTitle(family[1], "Side chat", family), true);
  open("side-a", sideChatTitle(family[0], "Side chat", family), true);
  assert.deepEqual(Array.from(context.tabs, (tab) => tab.label), ["Side chat 2", "Side chat 1"]);
});

test("visible agent tabs keep side tabs and only the current owner's subagent tabs", () => {
  const start = source.indexOf("  const visibleAgentTabs = useMemo(");
  const end = source.indexOf("  const livePanelRef = useRef", start);
  assert.ok(start !== -1 && end > start);
  const context = vm.createContext({
    useMemo: (factory) => factory(),
    agentTabs: [
      { sessionId: "side-a", label: "A", side: true },
      { sessionId: "child-a", label: "Plan A", owner: "session:a" },
      { sessionId: "child-b", label: "Plan B", owner: "session:b" },
    ],
    panelOwner: "session:a",
  });
  const visible = vm.runInContext(`${stripTypeScriptTypes(source.slice(start, end))}\nvisibleAgentTabs`, context);
  assert.deepEqual(Array.from(visible, (tab) => tab.sessionId), ["side-a", "child-a"]);
});

test("switchPanelOwner saves the current side tabs before active/open change and keeps subagent tabs", () => {
  const start = source.indexOf("  const switchPanelOwner = useCallback(");
  const end = source.indexOf("\n  // Same path format", start);
  assert.ok(start !== -1 && end > start);
  const state = {
    agentTabs: [
      { sessionId: "side-a", label: "A", side: true },
      { sessionId: "child-a", label: "Plan", owner: "session:main-a" },
    ],
    activeTabId: "agent:side-a",
    open: true,
    fileTabs: [],
  };
  const saved = [];
  const context = vm.createContext({
    useCallback: (callback) => callback,
    panelWorkspacesRef: { current: new Map() },
    livePanelRef: { current: { fileTabs: [], gitHistoryCwd: null, activeTabId: "agent:side-a", open: true } },
    panelGenerationRef: { current: 0 },
    panelOwnerRef: { current: "session:main-a" },
    agentTabs: state.agentTabs,
    activeFileTabIdRef: { current: "agent:side-a" },
    rightPanelOpenRef: { current: true },
    backgroundTasksOpenRef: { current: false },
    sideTabsReadyRef: { current: true },
    sideTabOwnerRef: { current: "main-a" },
    sideTabsSavedOnWorkspaceSwitchRef: { current: false },
    switchPanelWorkspace,
    rememberSideTabs(key) {
      saved.push({ key, tabs: context.agentTabs.filter((tab) => tab.side), activeId: context.activeFileTabIdRef.current, open: context.rightPanelOpenRef.current });
    },
    setPanelGeneration() {}, setFileTabs() {}, setKeptFileTabIds() {}, setGitHistoryCwd() {},
    setActiveFileTabId(value) {
      state.activeTabId = value;
      context.activeFileTabIdRef.current = value;
      context.livePanelRef.current.activeTabId = value;
    },
    setRightPanelOpen(value) {
      state.open = value;
      context.rightPanelOpenRef.current = value;
      context.livePanelRef.current.open = value;
    },
    setBackgroundTasksOpen(value) { context.backgroundTasksOpen = value; },
  });
  vm.runInContext(`${stripTypeScriptTypes(source.slice(start, end))}\nswitchPanelOwner("session:main-b")`, context);
  assert.deepEqual(saved, [{ key: "main-a", tabs: [state.agentTabs[0]], activeId: "agent:side-a", open: true }]);
  assert.equal(context.sideTabsSavedOnWorkspaceSwitchRef.current, true);
  assert.deepEqual(Array.from(context.agentTabs, (tab) => tab.sessionId), ["side-a", "child-a"]);
  assert.equal(state.activeTabId, null);
  assert.equal(state.open, false);
});
