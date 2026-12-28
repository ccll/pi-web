import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  browserTabsForSession,
  emptyPanelWorkspace,
  forgetPanelOwner,
  freshPanelOwner,
  rekeyPanelOwner,
  saveParkedFileViewerState,
  savedPanelState,
  sessionPanelOwner,
  switchPanelWorkspace,
  updateParkedPanel,
} = await jiti.import("./session-panel-state.ts");

const tabA = {
  id: "file:/repo/a.ts",
  label: "a.ts",
  filePath: "/repo/a.ts",
  viewerRevision: 0,
  viewerState: {
    displayMode: "source",
    wrapLines: true,
    scrollTop: 240,
    scrollLeft: 16,
  },
};

const tabB = {
  id: "file:/repo/b.ts",
  label: "b.ts",
  filePath: "/repo/b.ts",
  viewerRevision: 0,
};

test("owners keep session and fresh composer prefixes distinct", () => {
  assert.equal(sessionPanelOwner("abc"), "session:abc");
  assert.equal(freshPanelOwner("initial"), "new:initial");
  assert.notEqual(sessionPanelOwner("x"), freshPanelOwner("x"));
  assert.deepEqual(emptyPanelWorkspace(), {
    fileTabs: [],
    gitHistoryCwd: null,
    activeTabId: null,
    open: false,
  });
});

test("two sessions in one project park and restore independent file tabs, history and panel state", () => {
  const states = new Map();
  const a = {
    fileTabs: [tabA],
    gitHistoryCwd: "/repo",
    activeTabId: tabA.id,
    open: true,
  };
  const b = switchPanelWorkspace(states, sessionPanelOwner("a"), sessionPanelOwner("b"), a, 0);
  assert.deepEqual(b, emptyPanelWorkspace(), "a new session starts with its own empty panel");

  const bWorkspace = {
    fileTabs: [tabB],
    gitHistoryCwd: null,
    activeTabId: tabB.id,
    open: false,
  };
  const backToA = switchPanelWorkspace(states, sessionPanelOwner("b"), sessionPanelOwner("a"), bWorkspace, 1);
  assert.deepEqual(backToA, a);
  assert.equal(states.has(sessionPanelOwner("a")), false, "restored workspace is live, not parked");
  assert.deepEqual(states.get(sessionPanelOwner("b")), { ...bWorkspace, generation: 1 });

  const backToB = switchPanelWorkspace(states, sessionPanelOwner("a"), sessionPanelOwner("b"), backToA, 2);
  assert.deepEqual(backToB, bWorkspace);
});

test("fresh composer promotion rekeys its live owner through parked state", () => {
  const states = new Map();
  const fresh = freshPanelOwner("draft-1");
  const draft = { fileTabs: [tabA], gitHistoryCwd: null, activeTabId: tabA.id, open: true };
  const session = sessionPanelOwner("real");
  switchPanelWorkspace(states, fresh, session, draft, 0);
  assert.deepEqual(states.get(fresh), { ...draft, generation: 0 });

  const fresh2 = freshPanelOwner("draft-2");
  const other = { fileTabs: [tabB], gitHistoryCwd: null, activeTabId: tabB.id, open: false };
  switchPanelWorkspace(states, session, fresh2, other, 1);
  assert.ok(states.has(session));
  rekeyPanelOwner(states, session, sessionPanelOwner("forked"));
  assert.equal(states.has(session), false);
  assert.deepEqual(states.get(sessionPanelOwner("forked")), { ...other, generation: 1 });
  assert.equal(rekeyPanelOwner(states, "missing", "elsewhere"), undefined);
  assert.equal(states.has("elsewhere"), false);
});

test("viewer reports reach only the workspace they rendered in", () => {
  const states = new Map();
  const sourceA = { ...tabA, viewerState: { ...tabA.viewerState, displayMode: "preview" } };
  switchPanelWorkspace(states, "session:a", "session:b", {
    fileTabs: [sourceA],
    gitHistoryCwd: null,
    activeTabId: sourceA.id,
    open: true,
  }, 0);
  const sourceB = { ...tabA, viewerState: { ...tabA.viewerState, scrollTop: 0 } };
  switchPanelWorkspace(states, "session:b", "session:c", {
    fileTabs: [sourceB],
    gitHistoryCwd: null,
    activeTabId: sourceB.id,
    open: true,
  }, 1);

  const previewState = { ...sourceA.viewerState, displayMode: "preview" };
  saveParkedFileViewerState(states, 0, tabA.id, 0, previewState);
  const scrolledB = { ...sourceB.viewerState, scrollTop: 900 };
  saveParkedFileViewerState(states, 1, tabA.id, 0, scrolledB);
  assert.deepEqual(states.get("session:a").fileTabs[0].viewerState, previewState);
  assert.deepEqual(states.get("session:b").fileTabs[0].viewerState, scrolledB);

  // A report from a generation that is no longer parked is dropped.
  saveParkedFileViewerState(states, 7, tabA.id, 0, tabA.viewerState);
  assert.deepEqual(states.get("session:b").fileTabs[0].viewerState, scrolledB);
});

test("forgetting an owner removes only its parked workspace", () => {
  const states = new Map();
  states.set("session:a", { fileTabs: [tabA], gitHistoryCwd: null, activeTabId: tabA.id, open: true, generation: 0 });
  states.set("session:b", { fileTabs: [tabB], gitHistoryCwd: null, activeTabId: tabB.id, open: false, generation: 0 });
  forgetPanelOwner(states, "session:a");
  assert.equal(states.has("session:a"), false);
  assert.ok(states.has("session:b"));
});

test("updating a parked owner creates an empty workspace and saves open and active tab", () => {
  const states = new Map();
  updateParkedPanel(states, "session:a", () => ({ open: true, activeTabId: "browser:a" }));
  assert.deepEqual(savedPanelState(states, "session:a"), { open: true, activeTabId: "browser:a" });
  assert.deepEqual(states.get("session:a"), {
    fileTabs: [],
    gitHistoryCwd: null,
    activeTabId: "browser:a",
    open: true,
    generation: -1,
  });
  assert.equal(savedPanelState(states, "session:missing"), null);

  updateParkedPanel(states, "session:a", (state) => ({ ...state, open: false }));
  assert.deepEqual(savedPanelState(states, "session:a"), { open: false, activeTabId: "browser:a" });
});

test("the strip shows only the selected session's browser tabs", () => {
  const tabs = [
    { sessionId: "session-a", id: "browser:a" },
    { sessionId: "session-b", id: "browser:b" },
    { sessionId: "session-a", id: "browser:c" },
  ];
  assert.deepEqual(browserTabsForSession(tabs, "session-a"), [tabs[0], tabs[2]]);
  assert.deepEqual(browserTabsForSession(tabs, "session-b"), [tabs[1]]);
  assert.deepEqual(browserTabsForSession(tabs, null), []);
});

test("backgroundTasksOpen parks and restores with conditional spread, keeping older shapes exact", () => {
  const states = new Map();
  const a = {
    fileTabs: [tabA],
    gitHistoryCwd: null,
    activeTabId: "background-tasks",
    open: true,
    backgroundTasksOpen: true,
  };
  const b = switchPanelWorkspace(states, sessionPanelOwner("a"), sessionPanelOwner("b"), a, 0);
  assert.deepEqual(b, emptyPanelWorkspace());
  assert.equal("backgroundTasksOpen" in b, false);

  const bWorkspace = {
    fileTabs: [tabB],
    gitHistoryCwd: null,
    activeTabId: tabB.id,
    open: true,
  };
  const backToA = switchPanelWorkspace(states, sessionPanelOwner("b"), sessionPanelOwner("a"), bWorkspace, 1);
  assert.deepEqual(backToA, a);
  assert.equal("backgroundTasksOpen" in states.get(sessionPanelOwner("b")), false);

  const states2 = new Map();
  updateParkedPanel(states2, sessionPanelOwner("c"), () => ({
    open: true,
    activeTabId: "background-tasks",
    backgroundTasksOpen: true,
  }));
  assert.deepEqual(savedPanelState(states2, sessionPanelOwner("c")), {
    open: true,
    activeTabId: "background-tasks",
    backgroundTasksOpen: true,
  });
  updateParkedPanel(states2, sessionPanelOwner("c"), (state) => ({ ...state, open: false, activeTabId: null }));
  assert.deepEqual(savedPanelState(states2, sessionPanelOwner("c")), {
    open: false,
    activeTabId: null,
    backgroundTasksOpen: true,
  });

  const older = new Map([["session:old", { fileTabs: [], gitHistoryCwd: null, activeTabId: null, open: false, generation: 0 }]]);
  assert.deepEqual(savedPanelState(older, "session:old"), { open: false, activeTabId: null });
  assert.equal("backgroundTasksOpen" in savedPanelState(older, "session:old"), false);
});
