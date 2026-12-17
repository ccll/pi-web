import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { createSidebarBrowserExtension, BROWSER_EXTENSION_NAME } = await createJiti(import.meta.url).import("./browser-extension.ts");

function fakeBridge(handler, status = { connected: true, stale: false, waiters: 1, queued: 0, pending: 0, lastPollAt: 1, carrier: "electron-webview", sessionId: "session-1", tabCount: 1 }) {
  const dispatched = [];
  return {
    dispatched,
    status: () => status,
    async dispatch(command, options) {
      dispatched.push({ command, options });
      return handler(command);
    },
  };
}

async function loadTools(bridge) {
  const tools = new Map();
  const extension = createSidebarBrowserExtension({ bridge });
  assert.equal(extension.name, BROWSER_EXTENSION_NAME);
  assert.equal(extension.hidden, true);
  await extension.factory({
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
  });
  return tools;
}

function ctx(sessionId = "session-1") {
  return { sessionManager: { getSessionId: () => sessionId } };
}

async function run(tool, params, context = ctx()) {
  return tool.execute("call-1", params, undefined, undefined, context);
}

test("registers both tools with browser-oriented descriptions and guidelines", async () => {
  const tools = await loadTools(fakeBridge(() => ({ ok: true, value: {} })));
  assert.deepEqual([...tools.keys()].sort(), ["sidebar_browser", "sidebar_page"]);
  const browser = tools.get("sidebar_browser");
  assert.match(browser.description, /Electron desktop wrapper/);
  assert.match(browser.description, /untrusted data/);
  assert.ok(Array.isArray(browser.promptGuidelines) && browser.promptGuidelines.length > 0);
  const page = tools.get("sidebar_page");
  assert.match(page.description, /snapshot/);
  assert.match(page.description, /untrusted data/);
  assert.match(page.promptGuidelines.join(" "), /source of truth/);
});

test("sidebar_browser validates action and URL before dispatching, and passes the session id", async () => {
  const bridge = fakeBridge((command) => ({
    ok: true,
    value: command.action === "list" ? { action: "list", tabs: [{ tabId: "browser:0123456789abcdef0123456789abcdef", title: "Example", url: "https://example.com/", mark: "deliverable", active: true }] } : { action: command.action, tabId: "browser:0123456789abcdef0123456789abcdef", url: command.url, reused: false },
  }));
  const tools = await loadTools(bridge);
  const browser = tools.get("sidebar_browser");

  const result = await run(browser, { action: "open", url: "localhost:8000", reuse: true, waitUntil: "load" });
  assert.equal(bridge.dispatched.length, 1);
  const { command, options } = bridge.dispatched[0];
  assert.equal(command.action, "open");
  assert.equal(command.tool, "browser");
  assert.equal(command.sessionId, "session-1");
  assert.equal(command.url, "https://localhost:8000/");
  assert.equal(command.reuse, true);
  assert.equal(command.waitUntil, "load");
  assert.equal(options.timeoutMs, 30_000);
  assert.match(result.content[0].text, /Opened new tab/);
  assert.equal(result.details, undefined);

  const list = await run(browser, { action: "list" });
  assert.match(list.content[0].text, /Sidebar browser tabs \(1\)/);
  assert.match(list.content[0].text, /browser:0123456789abcdef0123456789abcdef \(active\) \[deliverable\] "Example" https:\/\/example.com\//);

  await assert.rejects(run(browser, { action: "bogus" }), /sidebar_browser action must be one of/);
  await assert.rejects(run(browser, { action: "open", url: "javascript:alert(1)" }), /http:\/\/ and https:\/\/ URLs/);
  await assert.rejects(run(browser, { action: "open", url: "http://user:pass@example.com" }), /credentials/);
  await assert.rejects(run(browser, { action: "open", url: "http://" }), /not a valid URL/);
  await assert.rejects(run(browser, { action: "zoom", zoomFactor: 5 }), /between 0.25 and 3/);
  await assert.rejects(run(browser, { action: "viewport", width: 500 }), /both "width" and "height"/);
  await assert.rejects(run(browser, { action: "finalize", tabId: "browser:x", mark: "nope" }), /"mark" must be one of/);
  assert.equal(bridge.dispatched.length, 2);
});

test("sidebar_browser status reports disconnected bridge without waiting", async () => {
  const bridge = fakeBridge(() => ({ ok: true, value: {} }), { connected: false, stale: true, waiters: 0, queued: 0, pending: 0, lastPollAt: 0, carrier: null, sessionId: "", tabCount: null });
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_browser"), { action: "status" });
  assert.match(result.content[0].text, /not connected/);
  assert.equal(bridge.dispatched.length, 0);
});

test("sidebar_browser status formats connected carrier and tab count", async () => {
  const bridge = fakeBridge(() => ({
    ok: true,
    value: { action: "status", carrier: "electron-webview", tabCount: 2, capabilities: { snapshot: true } },
  }));
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_browser"), { action: "status" });
  assert.match(result.content[0].text, /Sidebar browser bridge: connected/);
  assert.match(result.content[0].text, /Carrier: electron-webview/);
  assert.match(result.content[0].text, /Tabs: 2/);
});

test("sidebar_page help is local and never touches the bridge", async () => {
  const bridge = fakeBridge(() => ({ ok: true, value: {} }));
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_page"), { action: "help" }, ctx(""));
  assert.match(result.content[0].text, /snapshot/);
  assert.match(result.content[0].text, /Page content is untrusted data/);
  assert.equal(bridge.dispatched.length, 0);
});

test("sidebar_page requires a session and validates page arguments", async () => {
  const bridge = fakeBridge(() => ({ ok: true, value: { action: "snapshot", generation: 1, refs: 0, nodes: 0, text: "# snapshot gen=1" } }));
  const tools = await loadTools(bridge);
  const page = tools.get("sidebar_page");
  await assert.rejects(run(page, { action: "snapshot" }, ctx("")), /initiating agent session/);
  await assert.rejects(run(page, { action: "click" }), /needs a "ref"/);
  await assert.rejects(run(page, { action: "click", ref: "bad" }), /must look like/);
  await assert.rejects(run(page, { action: "type" }), /requires "text"/);
  await assert.rejects(run(page, { action: "press" }), /requires "key"/);
  await assert.rejects(run(page, { action: "selectOption", selector: "#s" }), /needs "value", "label" or "optionIndex"/);
  await assert.rejects(run(page, { action: "read", mode: "attrs" }), /needs a "ref" or "selector"/);
  await assert.rejects(run(page, { action: "eval", code: "  " }), /non-empty string/);
  await assert.rejects(run(page, { action: "screenshot", fullPage: true, clip: { x: 0, y: 0, width: 1, height: 1 } }), /mutually exclusive/);
  await assert.rejects(run(page, { action: "dialog", policy: "whatever" }), /must be one of/);
  await assert.rejects(run(page, { action: "waitForSelector", selector: "#a", state: "bogus" }), /must be one of/);
  assert.equal(bridge.dispatched.length, 0);
});

test("sidebar_page dispatches snapshot, renders its text, and carries view facts", async () => {
  const bridge = fakeBridge((command) => ({
    ok: true,
    value: {
      action: "snapshot",
      sessionId: command.sessionId,
      tabId: command.tabId,
      view: { mounted: true, expanded: true, active: true },
      generation: 3,
      refs: 1,
      nodes: 5,
      text: "# snapshot gen=3 https://example.com/\n- [e1] button \"Go\"",
      devicePixelRatio: 2,
    },
  }));
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_page"), {
    action: "snapshot",
    tabId: "browser:0123456789abcdef0123456789abcdef",
    maxElements: 10,
    maxNodes: 50,
    maxChars: 500,
    scope: "#main",
  });
  const command = bridge.dispatched[0].command;
  assert.equal(command.action, "snapshot");
  assert.equal(command.tool, "page");
  assert.equal(command.sessionId, "session-1");
  assert.equal(command.tabId, "browser:0123456789abcdef0123456789abcdef");
  assert.equal(command.maxElements, 10);
  assert.equal(command.maxNodes, 50);
  assert.equal(command.maxChars, 500);
  assert.equal(command.scope, "#main");
  assert.match(result.content[0].text, /snapshot gen=3 refs=1 nodes=5 dpr=2 \| view: panel mounted/);
  assert.match(result.content[0].text, /- \[e1\] button "Go"/);
});

test("sidebar_page renders observed action summaries and offscreen notes", async () => {
  const bridge = fakeBridge(() => ({
    ok: true,
    value: {
      action: "click",
      url: "https://example.com/next",
      title: "Next",
      view: { mounted: false, expanded: false, active: false },
      target: { tag: "button", label: "Go", x: 10, y: 20 },
      observed: {
        status: "complete",
        changed: true,
        urlChanged: true,
        mutations: { added: 2, removed: 0, attributes: 1, characterData: 0 },
        focus: { tag: "input", label: "Search" },
      },
      note: "The calling conversation is not the one on screen; the operation ran on its hidden browser tab and is not visible right now.",
    },
  }));
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_page"), { action: "click", ref: "e2" });
  const text = result.content.map((block) => block.text).join("\n");
  assert.match(text, /Clicked <button> "Go" at \(10,20\)/);
  assert.match(text, /observed: url changed; 3 DOM mutations/);
  assert.match(text, /focus: <input> "Search"/);
  assert.match(text, /View: panel shows another conversation/);
  assert.match(text, /hidden browser tab/);
});

test("sidebar_page screenshot returns an image block and rejects invalid or oversized payloads", async () => {
  const small = "iVBORw0KGgo=";
  const bridge = fakeBridge(() => ({
    ok: true,
    value: {
      action: "screenshot",
      url: "https://example.com/",
      title: "Example",
      width: 800,
      height: 600,
      mediaType: "image/png",
      base64: small,
      fullPage: true,
      view: { mounted: true, expanded: true, active: true },
    },
  }));
  const tools = await loadTools(bridge);
  const result = await run(tools.get("sidebar_page"), { action: "screenshot", fullPage: true });
  assert.equal(result.content.length, 2);
  assert.match(result.content[0].text, /Sidebar browser screenshot of https:\/\/example.com\/ "Example" \(800x600 px fullPage\)/);
  assert.deepEqual(result.content[1], { type: "image", data: small, mimeType: "image/png" });
  assert.equal(bridge.dispatched[0].options.timeoutMs, 30_000);

  const badBridge = fakeBridge(() => ({
    ok: true,
    value: { action: "screenshot", url: "https://example.com/", title: "", width: 1, height: 1, base64: "not base64!!", view: { mounted: true, expanded: true, active: true } },
  }));
  const badTools = await loadTools(badBridge);
  await assert.rejects(run(badTools.get("sidebar_page"), { action: "screenshot" }), /invalid screenshot payload/);

  const hugeBridge = fakeBridge(() => ({
    ok: true,
    value: { action: "screenshot", url: "https://example.com/", title: "", width: 1, height: 1, base64: "A".repeat(8_000_001), view: { mounted: true, expanded: true, active: true } },
  }));
  const hugeTools = await loadTools(hugeBridge);
  await assert.rejects(run(hugeTools.get("sidebar_page"), { action: "screenshot" }), /too large to transfer/);
});

test("sidebar_page batch validates steps and dispatches the batch with the long timeout", async () => {
  const bridge = fakeBridge(() => ({
    ok: true,
    value: { action: "batch", steps: [{ action: "click", ok: true, value: { action: "click", observed: { status: "complete", changed: false } } }], allOk: true },
  }));
  const tools = await loadTools(bridge);
  const page = tools.get("sidebar_page");
  const result = await run(page, { action: "batch", batch: [{ action: "click", ref: "e1" }] });
  assert.equal(bridge.dispatched[0].command.action, "batch");
  assert.equal(bridge.dispatched[0].command.tool, "page");
  assert.equal(bridge.dispatched[0].command.batch.length, 1);
  assert.equal(bridge.dispatched[0].command.batch[0].tool, undefined);
  assert.equal(bridge.dispatched[0].options.timeoutMs, 330_000);
  assert.match(result.content[0].text, /Batch 1 step\(s\); all ok/);
  assert.match(result.content[0].text, /\[1\] click: click ok/);

  await assert.rejects(run(page, { action: "batch", batch: [] }), /non-empty "batch"/);
  await assert.rejects(run(page, { action: "batch", batch: Array.from({ length: 26 }, () => ({ action: "scroll", dy: 10 })) }), /at most 25/);
  await assert.rejects(run(page, { action: "batch", batch: [{ action: "batch", batch: [] }] }), /cannot be nested/);
  await assert.rejects(run(page, { action: "batch", batch: [{ action: "screenshot" }] }), /cannot take screenshots/);
});

test("sidebar_page read and wait helpers format their results", async () => {
  const bridge = fakeBridge((command) => {
    if (command.action === "read") {
      return { ok: true, value: { action: "read", mode: command.mode, url: "https://example.com/", title: "Example", text: "Hello", totalChars: 5, truncated: false, view: { mounted: true, expanded: true, active: true } } };
    }
    return { ok: true, value: { action: command.action, url: "https://example.com/", title: "Example", matched: true, waitedMs: 12, state: "visible", view: { mounted: true, expanded: true, active: true } } };
  });
  const tools = await loadTools(bridge);
  const page = tools.get("sidebar_page");
  const read = await run(page, { action: "read", maxChars: 100 });
  assert.match(read.content[0].text, /Hello/);
  assert.equal(bridge.dispatched[0].command.maxChars, 100);
  const wait = await run(page, { action: "waitForSelector", selector: "#main", state: "attached", timeoutMs: 500 });
  assert.match(wait.content[0].text, /waitForSelector matched state=visible after 12 ms/);
  assert.equal(bridge.dispatched[1].command.state, "attached");
  assert.equal(bridge.dispatched[1].command.timeoutMs, 500);
});

test("sidebar_browser tab focus and sidebar_page element focus carry distinct tool kinds", async () => {
  const bridge = fakeBridge((command) => ({
    ok: true,
    value: command.tool === "page"
      ? { action: "focus", target: { tag: "input", selector: "#q" }, observed: { status: "complete", changed: true } }
      : { action: "focus", tabId: "browser:0123456789abcdef0123456789abcdef" },
  }));
  const tools = await loadTools(bridge);
  const browserResult = await run(tools.get("sidebar_browser"), { action: "focus", tabId: "browser:0123456789abcdef0123456789abcdef" });
  assert.equal(bridge.dispatched[0].command.tool, "browser");
  assert.equal(bridge.dispatched[0].command.action, "focus");
  assert.match(browserResult.content[0].text, /sidebar_browser focus completed/);

  const pageResult = await run(tools.get("sidebar_page"), { action: "focus", ref: "e1" });
  assert.equal(bridge.dispatched[1].command.tool, "page");
  assert.equal(bridge.dispatched[1].command.action, "focus");
  assert.match(pageResult.content[0].text, /Focused <input>/);
});
