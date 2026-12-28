import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const cdp = await jiti.import("./browser-cdp-protocol.ts");
const input = await jiti.import("./browser-cdp-input.ts");
const protocol = await jiti.import("./browser-protocol.ts");

const tabId = `browser:${"a".repeat(32)}`;
const view = { mounted: true, expanded: true, active: true };

test("parseCdpRequest validates ensure, navigation and viewport fields", () => {
  const ensure = cdp.parseCdpRequest({ type: "ensure", tabId, url: "https://www.baidu.com/", width: 1000, height: 700 });
  assert.equal(ensure.ok, true);
  assert.deepEqual(ensure.value, { type: "ensure", tabId, url: "https://www.baidu.com/", width: 1000, height: 700 });

  assert.equal(cdp.parseCdpRequest({ type: "ensure", tabId: "browser:nope" }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "ensure", tabId, width: 10, height: 700 }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "navigate", tabId, url: "  " }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "navigate", tabId, url: "https://example.com/" }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "viewport", tabId }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "viewport", tabId, width: 800, height: 600 }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "viewport", tabId, reset: true }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800 }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800, height: 600 }).ok, true);
  const hidpi = cdp.parseCdpRequest({ type: "ensure", tabId, width: 800, height: 600, devicePixelRatio: 2 });
  assert.equal(hidpi.ok, true);
  assert.equal(hidpi.value.devicePixelRatio, 2);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800, height: 600, devicePixelRatio: 1.5 }).value.devicePixelRatio, 1.5);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800, height: 600, devicePixelRatio: 0.5 }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800, height: 600, devicePixelRatio: 8 }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "layout", tabId, width: 800, height: 600, devicePixelRatio: "2" }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "facts", tabId }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "unknown", tabId }).ok, false);
});

test("parseCdpRequest validates pageAction commands and their view context", () => {
  const ok = cdp.parseCdpRequest({
    type: "pageAction",
    tabId,
    command: { sessionId: "s1", action: "snapshot", maxElements: 10 },
    context: { view },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.type, "pageAction");
  assert.equal(ok.value.command.action, "snapshot");

  assert.equal(cdp.parseCdpRequest({ type: "pageAction", tabId, command: { sessionId: "s1", action: "bogus" }, context: { view } }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "pageAction", tabId, command: { sessionId: "s1", action: "snapshot" }, context: { view: { mounted: true } } }).ok, false);
  assert.equal(cdp.parseCdpRequest({
    type: "pageAction",
    tabId,
    command: { sessionId: "s1", action: "dialog", policy: "accept" },
    context: { view, dialogPolicy: { policy: "accept", text: "ok" } },
  }).ok, true);
  assert.equal(cdp.parseCdpRequest({
    type: "pageAction",
    tabId,
    command: { sessionId: "s1", action: "dialog" },
    context: { view, dialogPolicy: { policy: "deny", text: "" } },
  }).ok, false);
});

test("parseCdpRequest validates manual input events", () => {
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "mouse", type: "click", x: 10, y: 20, button: "left", buttons: 1, clickCount: 1, modifiers: 0 } }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "mouse", type: "zoom", x: 10, y: 20 } }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "mouse", type: "click", x: 1e9, y: 0 } }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "wheel", x: 10, y: 20, deltaX: 0, deltaY: -120, modifiers: 0 } }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "key", type: "press", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 0 } }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "key", type: "press", key: "a", code: "KeyA", keyCode: 65, modifiers: 99 } }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "text", text: "中文" } }).ok, true);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "text", text: "x".repeat(cdp.MAX_CDP_TEXT_LENGTH + 1) } }).ok, false);
  assert.equal(cdp.parseCdpRequest({ type: "input", tabId, event: { kind: "paste", text: "x" } }).ok, false);
});

test("parseBrowserCommandFields validates tool commands for the server boundary", () => {
  const ok = protocol.parseBrowserCommandFields({ sessionId: "s1", action: "click", selector: "#go", tool: "page" });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.action, "click");
  assert.equal(ok.value.tool, "page");
  assert.equal(ok.value.selector, "#go");
  assert.equal(protocol.parseBrowserCommandFields({ sessionId: "s1", action: "not-an-action" }).ok, false);
  assert.equal(protocol.parseBrowserCommandFields(null).ok, false);
});

test("browser poll query and carrier parsing accept the CDP carrier", () => {
  const parsed = protocol.parseBrowserPollQuery(new URLSearchParams({ clientId: "c1", sessionId: "s1", carrier: "cdp-stream", tabCount: "1" }));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.carrier, "cdp-stream");
});

test("electron input events map to CDP keys, codes and modifier bits", () => {
  assert.equal(input.cdpModifierMask(["alt", "control", "meta", "shift"]), 1 | 2 | 4 | 8);
  assert.equal(input.cdpButtonMask("left"), 1);
  assert.equal(input.cdpButtonMask("right"), 2);
  assert.equal(input.cdpButtonMask("middle"), 4);

  assert.deepEqual(input.electronKeyDescriptor("Enter"), { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  assert.deepEqual(input.electronKeyDescriptor("ArrowLeft"), { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
  assert.deepEqual(input.electronKeyDescriptor("a", ["shift"]), { key: "A", code: "KeyA", windowsVirtualKeyCode: 65 });
  assert.deepEqual(input.electronKeyDescriptor("A", ["shift"]), { key: "A", code: "KeyA", windowsVirtualKeyCode: 65 });
  assert.deepEqual(input.electronKeyDescriptor("1", ["shift"]), { key: "!", code: "Digit1", windowsVirtualKeyCode: 49 });
  assert.deepEqual(input.electronKeyDescriptor("Space"), { key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  assert.deepEqual(input.electronKeyDescriptor("Slash", ["shift"]), { key: "?", code: "Slash", windowsVirtualKeyCode: 191 });
  assert.deepEqual(input.electronKeyDescriptor("F12"), { key: "F12", code: "F12", windowsVirtualKeyCode: 123 });
});
