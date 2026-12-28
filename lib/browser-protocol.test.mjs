import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { parseBrowserPollQuery, parseBrowserPollResponse, parseBrowserResultBody } = await createJiti(import.meta.url).import("./browser-protocol.ts");

test("parseBrowserPollQuery validates the client page identity", () => {
  const ok = parseBrowserPollQuery(new URLSearchParams({ clientId: "c1", sessionId: "s1", carrier: "electron-webview", tabCount: "2" }));
  assert.deepEqual(ok, { ok: true, value: { clientId: "c1", sessionId: "s1", carrier: "electron-webview", tabCount: 2 } });
  assert.equal(parseBrowserPollQuery(new URLSearchParams({ clientId: "", sessionId: "s1", carrier: "web-iframe" })).ok, false);
  assert.equal(parseBrowserPollQuery(new URLSearchParams({ clientId: "c1", sessionId: "s1", carrier: "bogus" })).ok, false);
  assert.equal(parseBrowserPollQuery(new URLSearchParams({ clientId: "c1", sessionId: "s1", carrier: "web-iframe", tabCount: "-1" })).ok, false);
  const owned = parseBrowserPollQuery(new URLSearchParams([
    ["clientId", "c1"],
    ["sessionId", "s2"],
    ["carrier", "cdp-stream"],
    ["ownedSessionId", "s1"],
    ["ownedSessionId", "s2"],
    ["ownedSessionId", "s1"],
  ]));
  assert.deepEqual(owned, {
    ok: true,
    value: { clientId: "c1", sessionId: "s2", carrier: "cdp-stream", ownedSessionIds: ["s1", "s2"] },
  });
  assert.equal(parseBrowserPollQuery(new URLSearchParams([
    ["clientId", "c1"],
    ["sessionId", "s1"],
    ["carrier", "cdp-stream"],
    ["ownedSessionId", "x".repeat(201)],
  ])).ok, false);
});

test("parseBrowserPollResponse keeps the tool discriminator and rejects unknown tools", () => {
  const commands = parseBrowserPollResponse({
    commands: [{
      id: "cmd-1",
      tool: "browser",
      action: "focus",
      sessionId: "s1",
      tabId: "browser:0123456789abcdef0123456789abcdef",
    }],
  });
  assert.equal(commands?.length, 1);
  assert.equal(commands[0].tool, "browser");
  assert.equal(commands[0].action, "focus");
  assert.equal(parseBrowserPollResponse({ commands: [{ id: "cmd-2", tool: "other", action: "focus", sessionId: "s1" }] }), null);
  assert.equal(parseBrowserPollResponse({ commands: [{ id: "cmd-3", tool: "page", action: "bogus", sessionId: "s1" }] }), null);
  assert.equal(parseBrowserPollResponse({ commands: [{ id: "cmd-4", tool: "page", action: "batch", sessionId: "s1", batch: [{ action: "click", tool: "browser", ref: "e1" }] }] })[0].batch[0].tool, undefined);
});

test("parseBrowserResultBody validates the result envelope", () => {
  assert.deepEqual(parseBrowserResultBody({ id: "cmd-1", ok: true, value: { action: "list" } }), { ok: true, value: { id: "cmd-1", result: { ok: true, value: { action: "list" } } } });
  assert.deepEqual(parseBrowserResultBody({ id: "cmd-1", ok: false, error: "failed" }), { ok: true, value: { id: "cmd-1", result: { ok: false, error: "failed" } } });
  assert.equal(parseBrowserResultBody({ id: "", ok: true }).ok, false);
  assert.equal(parseBrowserResultBody({ id: "cmd-1", ok: "yes" }).ok, false);
  assert.equal(parseBrowserResultBody({ id: "cmd-1", ok: true, error: 3 }).ok, false);
});
