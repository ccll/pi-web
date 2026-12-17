import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const {
  applyBrowserTabPatch,
  browserTabLabel,
  closeBrowserTabsForSession,
  createBrowserTabRecord,
  newBrowserTabId,
} = await createJiti(import.meta.url).import("./browser-tab-state.ts");

test("tab ids use the browser:<32 hex> shape and are unique", () => {
  const first = newBrowserTabId();
  const second = newBrowserTabId();
  assert.match(first, /^browser:[a-f0-9]{32}$/);
  assert.match(second, /^browser:[a-f0-9]{32}$/);
  assert.notEqual(first, second);
});

test("creates records with hostname titles and loading state", () => {
  const record = createBrowserTabRecord({
    sessionId: "s1",
    workspace: "cwd:/tmp/project",
    url: "https://example.com/a",
  });
  assert.equal(record.title, "example.com");
  assert.equal(record.loading, true);
  assert.equal(record.zoom, 1);
  assert.equal(record.canGoBack, false);
  assert.equal(record.frame, null);

  const blank = createBrowserTabRecord({ sessionId: "s1", workspace: "session:s1" });
  assert.equal(blank.url, "");
  assert.equal(blank.title, "");
  assert.equal(blank.loading, false);
});

test("labels fall back from title to hostname to the new-tab text", () => {
  assert.equal(browserTabLabel({ title: "Docs", url: "https://example.com/a" }), "Docs");
  assert.equal(browserTabLabel({ title: "", url: "https://example.com/a" }), "example.com");
  assert.equal(browserTabLabel({ title: "", url: "" }, "New tab"), "New tab");
});

test("patch updates facts, clears errors and marks, and ignores unchanged values", () => {
  const record = createBrowserTabRecord({ sessionId: "s1", workspace: "cwd:/tmp", url: "https://example.com/" });
  const patched = applyBrowserTabPatch(record, {
    title: "Example",
    loading: false,
    canGoBack: true,
    frame: { width: 800, height: 600 },
    error: "boom",
    mark: "deliverable",
  });
  assert.equal(patched.title, "Example");
  assert.equal(patched.loading, false);
  assert.equal(patched.canGoBack, true);
  assert.deepEqual(patched.frame, { width: 800, height: 600 });
  assert.equal(patched.error, "boom");
  assert.equal(patched.mark, "deliverable");

  const cleared = applyBrowserTabPatch(patched, { error: null, mark: null });
  assert.equal(cleared.error, undefined);
  assert.equal(cleared.mark, undefined);
  assert.equal("error" in cleared, false);
  assert.equal("mark" in cleared, false);

  const unchanged = applyBrowserTabPatch(cleared, { title: "Example", loading: false });
  assert.equal(unchanged, cleared);
});

test("closing a session removes only its tabs", () => {
  const tabs = [
    createBrowserTabRecord({ sessionId: "s1", workspace: "cwd:/a" }),
    createBrowserTabRecord({ sessionId: "s2", workspace: "cwd:/b" }),
    createBrowserTabRecord({ sessionId: "s1", workspace: "cwd:/a" }),
  ];
  const remaining = closeBrowserTabsForSession(tabs, "s1");
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].sessionId, "s2");
  assert.equal(closeBrowserTabsForSession(remaining, "missing"), remaining);
});
