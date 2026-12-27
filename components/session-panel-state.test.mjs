import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  browserTabsForSession,
  forgetSessionPanelState,
  rememberSessionPanelState,
  resolveSessionPanelState,
  savedSessionPanelState,
} = await jiti.import("./session-panel-state.ts");

test("each session keeps its own panel state, copied at save time", () => {
  const states = new Map();
  const a = { open: true, activeTabId: "browser:a" };
  rememberSessionPanelState(states, "session-a", a);
  a.open = false;
  rememberSessionPanelState(states, "session-b", { open: false, activeTabId: "browser:b" });
  assert.deepEqual(savedSessionPanelState(states, "session-a"), { open: true, activeTabId: "browser:a" });
  assert.deepEqual(savedSessionPanelState(states, "session-b"), { open: false, activeTabId: "browser:b" });
  assert.equal(savedSessionPanelState(states, "session-c"), null);
  assert.equal(savedSessionPanelState(states, null), null);
  rememberSessionPanelState(states, "", { open: true, activeTabId: "browser:x" });
  assert.equal(savedSessionPanelState(states, ""), null);
  forgetSessionPanelState(states, "session-a");
  assert.equal(savedSessionPanelState(states, "session-a"), null);
});

test("a saved active tab comes back when it still exists", () => {
  for (const open of [true, false]) {
    assert.deepEqual(
      resolveSessionPanelState(
        { open, activeTabId: "browser:a" },
        { tabAvailable: (tabId) => tabId === "browser:a", fallbackActiveTabId: "file:x" },
      ),
      { open, activeTabId: "browser:a" },
    );
  }
  assert.deepEqual(
    resolveSessionPanelState(
      { open: false, activeTabId: null },
      { tabAvailable: () => true, fallbackActiveTabId: "file:x" },
    ),
    { open: false, activeTabId: null },
  );
});

test("a saved active tab that vanished falls back to the session's remaining tab", () => {
  assert.deepEqual(
    resolveSessionPanelState(
      { open: true, activeTabId: "browser:gone" },
      { tabAvailable: (tabId) => tabId === "file:x", fallbackActiveTabId: "file:x" },
    ),
    { open: true, activeTabId: "file:x" },
  );
  assert.deepEqual(
    resolveSessionPanelState(
      { open: true, activeTabId: "browser:gone" },
      { tabAvailable: () => false, fallbackActiveTabId: null },
    ),
    { open: false, activeTabId: null },
  );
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
