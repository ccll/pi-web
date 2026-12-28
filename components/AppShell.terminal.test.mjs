import assert from "node:assert/strict";
import test from "node:test";
import {
  newTerminalTab,
  nextTerminalNumber,
  restoreTerminalTabs,
  terminalTabLabel,
  terminalTabsForOwner,
} from "./terminal-tab-state.ts";

test("restored workspace tabs retain terminal identity and never request a new shell", () => {
  const first = newTerminalTab("/repo/worktree-a", 1, "session:a");
  const second = newTerminalTab("/repo/worktree-b", 1, "session:b");
  assert.notEqual(first.id, second.id);
  const saved = restoreTerminalTabs(JSON.stringify({ tabs: [first, second], activeId: second.id, open: true }));
  assert.deepEqual(saved, {
    tabs: [{ ...first, restored: true }, { ...second, restored: true }],
    activeId: second.id,
    open: true,
  });
});

test("owner round-trips and legacy ownerless or invalid tabs are dropped", () => {
  const owned = newTerminalTab("/repo", 1, "session:a");
  const legacy = { id: newTerminalTab("/repo").id, cwd: "/repo", n: 1 };
  const blankOwner = { id: newTerminalTab("/repo").id, cwd: "/repo", n: 2, owner: "  " };
  const saved = restoreTerminalTabs(JSON.stringify({
    tabs: [owned, legacy, blankOwner, { ...owned, id: "../../bad" }],
    activeId: legacy.id,
    open: true,
  }));
  assert.deepEqual(saved, {
    tabs: [{ ...owned, restored: true }],
    activeId: null,
    open: true,
  });
});

test("storage corruption cannot create invalid or duplicate terminal tabs", () => {
  assert.deepEqual(restoreTerminalTabs("broken"), { tabs: [], activeId: null, open: false });
  assert.deepEqual(restoreTerminalTabs(null), { tabs: [], activeId: null, open: false });
  const tab = newTerminalTab("/repo", 1, "session:a");
  const saved = restoreTerminalTabs(JSON.stringify({
    tabs: [null, {}, tab, tab, { ...tab, id: "../../bad" }, { ...tab, cwd: null }],
    activeId: "missing",
  }));
  assert.deepEqual(saved, { tabs: [{ ...tab, restored: true }], activeId: null, open: false });
});

test("a folder's several terminals are each restored with their own shell and number", () => {
  const first = newTerminalTab("/repo", 1, "session:a");
  const second = newTerminalTab("/repo", 2, "session:a");
  const other = newTerminalTab("/elsewhere", 1, "session:b");
  const saved = restoreTerminalTabs(JSON.stringify({ tabs: [first, other, second], activeId: second.id, open: true }));
  assert.deepEqual(saved.tabs, [{ ...first, restored: true }, { ...other, restored: true }, { ...second, restored: true }]);
  assert.equal(saved.activeId, second.id);
});

test("a tab saved without a number, or with a broken one, is its folder's first", () => {
  const tab = newTerminalTab("/repo", 1, "session:a");
  const other = newTerminalTab("/elsewhere", 1, "session:b");
  const saved = restoreTerminalTabs(JSON.stringify({
    tabs: [{ id: tab.id, cwd: tab.cwd, owner: tab.owner }, { ...other, n: "2" }],
  }));
  assert.deepEqual(saved.tabs.map((restored) => restored.n), [1, 1]);
});

test("new terminals and filtering are scoped to their panel owner", () => {
  const a1 = newTerminalTab("/repo", 1, "session:a");
  const a2 = newTerminalTab("/repo", 2, "session:a");
  const b = newTerminalTab("/repo", 1, "session:b");
  const ownerless = newTerminalTab("/repo");
  assert.equal("owner" in ownerless, false);
  assert.deepEqual(terminalTabsForOwner([a1, a2, b, ownerless], "session:a"), [a1, a2]);
  assert.deepEqual(terminalTabsForOwner([a1, a2, b], "session:b"), [b]);
  assert.deepEqual(terminalTabsForOwner([a1], "session:c"), []);
});

test("a new terminal takes the lowest number its folder has free", () => {
  const tabs = [newTerminalTab("/repo"), newTerminalTab("/repo", 3), newTerminalTab("/other", 2)];
  assert.equal(nextTerminalNumber(tabs, "/repo"), 2);
  assert.equal(nextTerminalNumber(tabs, "/other"), 1);
  assert.equal(nextTerminalNumber([], "/repo"), 1);
});

test("a terminal's label shows its number from the second on", () => {
  assert.equal(terminalTabLabel(newTerminalTab("/repo"), "repo"), "repo");
  assert.equal(terminalTabLabel(newTerminalTab("/repo", 2), "repo"), "repo (2)");
});
