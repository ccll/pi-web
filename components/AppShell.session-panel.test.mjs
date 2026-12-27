import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";
import { createJiti } from "jiti";

const source = await readFile(new URL("./AppShell.tsx", import.meta.url), "utf8");
const refStart = source.indexOf("  const sessionPanelSessionRef");
const effectStart = source.indexOf("  useEffect(() => {", refStart);
const effectEnd = source.indexOf("  // Suppresses sessionKey bump", effectStart);
assert.ok(refStart !== -1 && effectStart !== -1 && effectEnd > effectStart);

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  browserTabsForSession,
  rememberSessionPanelState,
  resolveSessionPanelState,
  savedSessionPanelState,
} = await jiti.import("./session-panel-state.ts");

const effectBody = stripTypeScriptTypes(source.slice(effectStart, effectEnd));

function createHarness({
  browserTabs = [],
  fileTabs = [],
  terminalTabs = [],
  agentTabs = [],
  longLivedTabs = [],
  gitHistoryCwd = null,
  sessionCatalog = [],
  sideTabOwner = null,
  saved = [],
} = {}) {
  const states = new Map();
  for (const entry of saved) rememberSessionPanelState(states, entry.sessionId, entry.state);
  const context = vm.createContext({
    catalogLoaded: true,
    initialSessionRestored: true,
    selectedSession: null,
    activeFileTabId: null,
    rightPanelOpen: false,
    agentTabs,
    browserTabs,
    fileTabs,
    gitHistoryCwd,
    longLivedTabs,
    sessionCatalog,
    sideTabOwner,
    terminalTabs,
    sessionPanelSessionRef: { current: null },
    sessionPanelStatesRef: { current: states },
    savedSessionPanelState,
    resolveSessionPanelState,
    browserTabsForSession,
    restoreSideTabs: () => ({ tabs: [], activeId: null, open: false }),
    sideTabsKey: (id) => `pi-web:side-tabs:${id}`,
    window: { sessionStorage: { getItem: () => null } },
    LONG_LIVED_UI_TAB_PREFIX: "extension-ui:",
    GIT_HISTORY_TAB_ID: "git:history",
    setActiveFileTabId(value) { context.activeFileTabId = value; },
    setRightPanelOpen(value) { context.rightPanelOpen = value; },
    useEffect(callback) { callback(); },
  });
  const run = () => vm.runInContext(`{ ${effectBody} }`, context);
  return {
    context,
    select(sessionId) {
      context.selectedSession = sessionId === null ? null : { id: sessionId };
      run();
    },
  };
}

test("returning to a session restores its open panel and active browser tab", () => {
  const harness = createHarness({
    browserTabs: [
      { id: "browser:a", sessionId: "session-a" },
      { id: "browser:b", sessionId: "session-b" },
    ],
    fileTabs: [{ id: "file:/shared.md", filePath: "/shared.md" }],
    saved: [
      { sessionId: "session-a", state: { open: true, activeTabId: "browser:a" } },
      { sessionId: "session-b", state: { open: false, activeTabId: "browser:b" } },
    ],
  });
  harness.select("session-a");
  assert.equal(harness.context.activeFileTabId, "browser:a");
  assert.equal(harness.context.rightPanelOpen, true);

  harness.select("session-b");
  assert.equal(harness.context.activeFileTabId, "browser:b");
  assert.equal(harness.context.rightPanelOpen, false, "a hidden panel stays hidden");

  harness.select("session-a");
  assert.equal(harness.context.activeFileTabId, "browser:a");
  assert.equal(harness.context.rightPanelOpen, true, "the browser panel is back on screen");
});

test("a saved active browser tab that closed while away falls back to a remaining tab", () => {
  const harness = createHarness({
    browserTabs: [
      { id: "browser:a", sessionId: "session-a" },
      { id: "browser:b", sessionId: "session-b" },
    ],
    fileTabs: [{ id: "file:/shared.md", filePath: "/shared.md" }],
    saved: [
      { sessionId: "session-a", state: { open: true, activeTabId: "browser:a" } },
      { sessionId: "session-b", state: { open: true, activeTabId: "browser:b" } },
    ],
  });
  harness.select("session-a");
  harness.context.browserTabs = [{ id: "browser:a", sessionId: "session-a" }];
  harness.select("session-b");
  assert.equal(harness.context.activeFileTabId, "file:/shared.md");
  assert.equal(harness.context.rightPanelOpen, true);
});

test("a saved active tab closed while away with nothing left closes the panel", () => {
  const harness = createHarness({
    saved: [{ sessionId: "session-a", state: { open: true, activeTabId: "browser:gone" } }],
  });
  harness.select("session-a");
  assert.equal(harness.context.activeFileTabId, null);
  assert.equal(harness.context.rightPanelOpen, false);
});

test("a session with no saved state repairs an active browser tab of another session", () => {
  const harness = createHarness({
    browserTabs: [
      { id: "browser:a", sessionId: "session-a" },
      { id: "browser:c", sessionId: "session-c" },
    ],
    saved: [{ sessionId: "session-a", state: { open: true, activeTabId: "browser:a" } }],
  });
  harness.select("session-a");
  assert.equal(harness.context.activeFileTabId, "browser:a");
  harness.select("session-c");
  assert.equal(harness.context.activeFileTabId, "browser:c");
  assert.equal(harness.context.rightPanelOpen, true);
});

test("the strip lists the selected session's browser tabs only", () => {
  const panelStart = source.indexOf("  const panelTabs: Tab[] = orderPanelTabs([");
  const panelEnd = source.indexOf("  // A closed tab leaves the saved order", panelStart);
  assert.ok(panelStart !== -1 && panelEnd > panelStart);
  const panelTabs = source.slice(panelStart, panelEnd);
  assert.match(panelTabs, /browserTabsForSession\(browserTabs, selectedSession\?\.id\)\.map/);
  const liveStart = source.indexOf("  const livePanelTabIdsKey");
  const liveEnd = source.indexOf("  }, [livePanelTabIdsKey]);", liveStart);
  const liveIds = source.slice(liveStart, liveEnd);
  assert.match(liveIds, /browserTabs\.map\(\(tab\) => tab\.id\)/);
});

test("leaving a session remembers its panel before the target workspace or session replaces it", () => {
  const body = (name, next) => {
    const start = source.indexOf(`  const ${name} = useCallback`);
    const end = source.indexOf(`\n  const ${next}`, start);
    assert.ok(start !== -1 && end > start, `${name} not found`);
    return source.slice(start, end);
  };
  for (const [name, next] of [
    ["handleCwdChange", "handleSelectSession"],
    ["handleSelectSession", "handleNewSession"],
    ["handleNewSession", "hydrateSelectedSession"],
  ]) {
    const callback = body(name, next);
    const remember = callback.indexOf("rememberSessionPanel(");
    assert.ok(remember !== -1, `${name} remembers the panel`);
    const change = callback.indexOf("changeFileWorkspace(");
    if (change !== -1) assert.ok(remember < change, `${name} remembers before switchFileWorkspace`);
  }
  const deletedBody = body("handleSessionDeleted", "handleOpenFile");
  assert.match(deletedBody, /forgetSessionPanel\(sessionId\)/);
});
