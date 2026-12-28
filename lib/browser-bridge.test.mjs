import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { BrowserBridge } = await createJiti(import.meta.url).import("./browser-bridge.ts");

function query(overrides = {}) {
  return { clientId: "client-a", sessionId: "session-1", carrier: "electron-webview", tabCount: 0, ...overrides };
}

function command(overrides = {}) {
  return { action: "list", sessionId: "session-1", ...overrides };
}

test("poll parks for the hold window and returns no commands on timeout", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 30 });
  t.after(() => bridge.dispose());
  const started = Date.now();
  const answer = await bridge.poll(query());
  assert.deepEqual(answer, { commands: [] });
  assert.ok(Date.now() - started >= 20);
  assert.equal(bridge.connected, false);
});

test("dispatch delivers to a parked poll and result settles the call", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 100, resultTimeoutMs: 200 });
  t.after(() => bridge.dispose());
  const parked = bridge.poll(query());
  const dispatched = bridge.dispatch(command());
  const delivery = await parked;
  assert.equal(delivery.commands.length, 1);
  const entry = delivery.commands[0];
  assert.equal(entry.action, "list");
  assert.equal(entry.sessionId, "session-1");
  assert.equal(typeof entry.id, "string");
  assert.equal(bridge.result("unknown-id", { ok: true }), false);
  assert.equal(bridge.result(entry.id, { ok: true, value: { action: "list", tabs: [] } }), true);
  assert.deepEqual(await dispatched, { ok: true, value: { action: "list", tabs: [] } });
  assert.equal(bridge.result(entry.id, { ok: true }), false);
});

test("dispatch waits for a poll that arrives shortly after it", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 50, clientWaitMs: 200, resultTimeoutMs: 200 });
  t.after(() => bridge.dispose());
  const controller = new AbortController();
  const first = bridge.poll(query(), controller.signal);
  controller.abort();
  await first;
  assert.equal(bridge.status().connected, false);
  assert.equal(bridge.status().stale, false);

  const dispatched = bridge.dispatch(command({ action: "status" }));
  await new Promise((resolve) => setTimeout(resolve, 20));
  const parked = bridge.poll(query());
  const delivery = await parked;
  assert.equal(delivery.commands.length, 1);
  bridge.result(delivery.commands[0].id, { ok: true, value: { action: "status" } });
  assert.deepEqual(await dispatched, { ok: true, value: { action: "status" } });
});

test("prefers a parked poll showing the command's session", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 200, resultTimeoutMs: 200 });
  t.after(() => bridge.dispose());
  const first = bridge.poll(query({ clientId: "a", sessionId: "session-1" }));
  const second = bridge.poll(query({ clientId: "b", sessionId: "session-2" }));
  const dispatched = bridge.dispatch(command({ sessionId: "session-2" }));
  const delivery = await second;
  assert.equal(delivery.commands.length, 1);
  assert.equal(delivery.commands[0].sessionId, "session-2");
  bridge.result(delivery.commands[0].id, { ok: true, value: { action: "list" } });
  assert.deepEqual(await dispatched, { ok: true, value: { action: "list" } });
  const firstDelivery = await first;
  assert.deepEqual(firstDelivery, { commands: [] });
});

test("delivers to the page owning the session, even when another page shows it", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 80, resultTimeoutMs: 200 });
  t.after(() => bridge.dispose());
  const owner = bridge.poll(query({ clientId: "owner", sessionId: "session-2", ownedSessionIds: ["session-1"] }));
  const other = bridge.poll(query({ clientId: "other", sessionId: "session-1", ownedSessionIds: ["session-3"] }));
  const dispatched = bridge.dispatch(command({ sessionId: "session-1" }));
  const delivery = await owner;
  assert.equal(delivery.commands.length, 1);
  assert.equal(delivery.commands[0].sessionId, "session-1");
  bridge.result(delivery.commands[0].id, { ok: true, value: { action: "list" } });
  assert.deepEqual(await dispatched, { ok: true, value: { action: "list" } });
  assert.deepEqual(await other, { commands: [] });
});

test("replacing an older poll for the same client resolves the old one empty", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 200, resultTimeoutMs: 200 });
  t.after(() => bridge.dispose());
  const older = bridge.poll(query());
  const newer = bridge.poll(query());
  assert.deepEqual(await older, { commands: [] });
  const dispatched = bridge.dispatch(command());
  const delivery = await newer;
  assert.equal(delivery.commands.length, 1);
  bridge.result(delivery.commands[0].id, { ok: true, value: { action: "list" } });
  await dispatched;
});

test("a stale or never-polled client fails with a clear connection error", async (t) => {
  const bridge = new BrowserBridge({ clientWaitMs: 20, clientStaleMs: 50 });
  t.after(() => bridge.dispose());
  await assert.rejects(bridge.dispatch(command()), /not connected to the sidebar browser bridge/);

  const controller = new AbortController();
  const first = bridge.poll(query(), controller.signal);
  controller.abort();
  await first;
  await new Promise((resolve) => setTimeout(resolve, 70));
  await assert.rejects(bridge.dispatch(command()), /not connected to the sidebar browser bridge/);
});

test("a command queued when the poller leaves times out and is removed", async (t) => {
  const bridge = new BrowserBridge({ clientWaitMs: 50, pollHoldMs: 200 });
  t.after(() => bridge.dispose());
  const controller = new AbortController();
  const parked = bridge.poll(query(), controller.signal);
  const dispatched = bridge.dispatch(command(), { timeoutMs: 40 });
  controller.abort();
  await parked;
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(bridge.status().queued, 1);
  await assert.rejects(dispatched, /did not answer within/);
  assert.equal(bridge.status().queued, 0);
  assert.equal(bridge.status().pending, 0);
});

test("an aborted command is removed from the queue", async (t) => {
  const bridge = new BrowserBridge({ clientWaitMs: 50, pollHoldMs: 200 });
  t.after(() => bridge.dispose());
  const pollController = new AbortController();
  const parked = bridge.poll(query(), pollController.signal);
  const commandController = new AbortController();
  const dispatched = bridge.dispatch(command(), { signal: commandController.signal, timeoutMs: 200 });
  pollController.abort();
  await parked;
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(bridge.status().queued, 1);
  commandController.abort();
  await assert.rejects(dispatched, { name: "AbortError" });
  assert.equal(bridge.status().queued, 0);
});

test("dispose settles parked polls and pending calls", async (t) => {
  const bridge = new BrowserBridge({ pollHoldMs: 200 });
  t.after(() => bridge.dispose());
  const parked = bridge.poll(query());
  const dispatched = bridge.dispatch(command(), { timeoutMs: 200 });
  const delivery = await parked;
  bridge.dispose();
  assert.deepEqual(await dispatched, { ok: false, error: "the sidebar browser bridge was disposed" });
  assert.equal(delivery.commands.length, 1);
});
