import assert from "node:assert/strict";
import test from "node:test";

const { isHttpExternalHref, shouldOpenExternalLinkInSidebar } = await import("./external-links.ts");

test("only HTTP(S) links use the sidebar browser destination", () => {
  assert.equal(isHttpExternalHref("http://127.0.0.1:8000/"), true);
  assert.equal(isHttpExternalHref("https://example.com/docs?q=1#x"), true);
  assert.equal(isHttpExternalHref("mailto:hi@example.com"), false);
  assert.equal(isHttpExternalHref("obsidian://open?vault=notes"), false);
  assert.equal(isHttpExternalHref("javascript:alert(1)"), false);
  assert.equal(isHttpExternalHref("file:///tmp/report.html"), false);
  assert.equal(isHttpExternalHref("relative/path.md"), false);
  assert.equal(isHttpExternalHref(undefined), false);
});

test("a plain primary click opens in the sidebar; modified clicks stay native", () => {
  const click = { defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
  assert.equal(shouldOpenExternalLinkInSidebar(click), true);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, metaKey: true }), false);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, ctrlKey: true }), false);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, shiftKey: true }), false);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, altKey: true }), false);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, button: 1 }), false);
  assert.equal(shouldOpenExternalLinkInSidebar({ ...click, defaultPrevented: true }), false);
});
