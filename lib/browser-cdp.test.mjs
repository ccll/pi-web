import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-cdp-test-"));
process.env.PI_WEB_BROWSER_PROFILE_DIR = profileDir;
const service = await jiti.import("./browser-cdp-service.ts");

const PAGE_HTML = `<!doctype html><meta charset="utf-8"><title>CDP test page</title>
<body style="margin:0;font:16px sans-serif">
<div style="padding:20px">
  <input id="q" style="width:320px;height:40px;font-size:18px">
  <button id="b" style="width:140px;height:44px;font-size:18px">Click me</button>
  <div id="hover" style="width:160px;height:40px;cursor:pointer">pointer</div>
  <div id="plain" style="width:160px;height:40px">plain text</div>
  <div id="empty" style="width:160px;height:40px;background:#eee"></div>
  <div id="out" style="margin-top:12px;font-size:20px">ready</div>
  <div style="height:1600px"></div>
</div>
<script>
  const out = document.getElementById('out');
  document.getElementById('b').addEventListener('click', () => { out.textContent = 'clicked:' + document.getElementById('q').value; });
  document.getElementById('q').addEventListener('input', (e) => { out.textContent = 'typed:' + e.target.value; });
</script></body>`;

function startPageServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE_HTML);
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function waitFor(check, timeoutMs = 5000, intervalMs = 40) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = async () => {
      try {
        const value = await check();
        if (value) {
          resolve(value);
          return;
        }
      } catch (error) {
        if (Date.now() >= deadline) {
          reject(error);
          return;
        }
      }
      if (Date.now() >= deadline) {
        reject(new Error("condition timed out"));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    void tick();
  });
}

function jpegDimensions(base64) {
  const bytes = Buffer.from(base64, "base64");
  let index = 2;
  while (index + 8 < bytes.length) {
    if (bytes[index] !== 0xff) {
      index += 1;
      continue;
    }
    const marker = bytes[index + 1];
    if (marker >= 0xc0 && marker <= 0xc2) {
      return { width: bytes.readUInt16BE(index + 7), height: bytes.readUInt16BE(index + 5) };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      index += 2;
      continue;
    }
    const length = bytes.readUInt16BE(index + 2);
    if (length < 2) break;
    index += 2 + length;
  }
  throw new Error("JPEG dimensions not found");
}

function frameStreamReader(stream, controller, onState) {
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return async function nextFrame(accept, timeoutMs = 5000) {
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (line.trim() === "") continue;
          const message = JSON.parse(line);
          if (message.type === "state") onState?.();
          if (message.type === "frame") {
            const size = jpegDimensions(message.data);
            if (accept(size, message)) return { message, size };
          }
        }
      }
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}

test("CDP browser carrier drives a real page, stream, input and screenshots", { skip: !service.cdpCapabilities().available && "no Chrome binary" }, async () => {
  const pageServer = await startPageServer();
  const origin = "http://127.0.0.1:4080";
  const tabId = `browser:${"b".repeat(32)}`;
  const view = { mounted: true, expanded: true, active: true };
  const run = (request) => service.runCdpCommand(request, origin);
  try {
    const ensured = await run({ type: "ensure", tabId, url: pageServer.url, width: 800, height: 600 });
    assert.equal(ensured.viewport.width, 800);
    assert.equal(ensured.viewport.height, 600);
    assert.equal(ensured.facts.url, pageServer.url);

    const loaded = await waitFor(async () => {
      const result = await run({ type: "facts", tabId });
      return result.facts.title === "CDP test page" && result.facts.loading === false ? result : null;
    });
    assert.equal(loaded.facts.url, pageServer.url);
    assert.equal(loaded.facts.canGoBack, true);

    // A navigate response carries the settled title and load state, not the
    // host placeholder or a loading flag that a following state would correct.
    const navigated = await run({ type: "navigate", tabId, url: pageServer.url });
    assert.equal(navigated.facts.title, "CDP test page");
    assert.equal(navigated.facts.loading, false);

    const pageInfo = await run({ type: "pageInfo", tabId });
    assert.equal(pageInfo.pageInfo.viewport.width, 800);
    assert.equal(pageInfo.pageInfo.viewport.height, 600);

    const action = (command) => run({ type: "pageAction", tabId, command: { sessionId: "s1", ...command }, context: { view } });
    const identity = await action({
      action: "eval",
      code: "(async () => { const d = navigator.userAgentData; const high = d ? await d.getHighEntropyValues(['fullVersionList', 'uaFullVersion']) : null; return { ua: navigator.userAgent, webdriver: navigator.webdriver, brands: d ? d.brands : null, high }; })()",
    });
    const fingerprint = JSON.parse(String(identity.value.result));
    assert.equal(fingerprint.webdriver, false, "navigator.webdriver is hidden");
    assert.equal(fingerprint.ua.includes("HeadlessChrome"), false, "UA is not the headless build");
    assert.match(fingerprint.ua, /Chrome\/\d+/);
    assert.ok(Array.isArray(fingerprint.brands) && fingerprint.brands.length > 0, "UA client hints brands stay populated");
    assert.ok(Array.isArray(fingerprint.high?.fullVersionList) && fingerprint.high.fullVersionList.length > 0, "UA client hints high-entropy versions stay populated");
    const typed = await action({ action: "type", selector: "#q", text: "hello cdp" });
    assert.equal(typed.value.typed, 9);
    const clicked = await action({ action: "click", selector: "#b" });
    assert.equal(clicked.value.action, "click");
    const out = await action({ action: "read", selector: "#out", mode: "text" });
    assert.match(JSON.stringify(out.value), /clicked:hello cdp/);

    const screenshot = await action({ action: "screenshot", fullPage: true });
    assert.equal(screenshot.value.width, 800);
    assert.ok(screenshot.value.height > 600, `fullPage height ${screenshot.value.height}`);
    assert.ok(screenshot.value.base64.length > 0);
    const clip = await action({ action: "screenshot", clip: { x: 10, y: 10, width: 200, height: 100 } });
    assert.equal(clip.value.width, 200);
    assert.equal(clip.value.height, 100);

    // The full-page screenshot resized a temporary viewport; the layout returns to 800x600.
    const infoAfterShot = await run({ type: "pageInfo", tabId });
    assert.equal(infoAfterShot.pageInfo.viewport.width, 800);
    assert.equal(infoAfterShot.pageInfo.viewport.height, 600);

    // Manual input: click the input via CDP coordinates, then insert text.
    const inputBox = await action({
      action: "eval",
      code: "(() => { const r = document.getElementById('q').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()",
    });
    const parsedBox = JSON.parse(String(inputBox.value.result));
    await run({ type: "input", tabId, event: { kind: "mouse", type: "click", x: parsedBox.x, y: parsedBox.y, button: "left", buttons: 1, clickCount: 1, modifiers: 0 } });
    await run({ type: "input", tabId, event: { kind: "text", text: "手动输入" } });
    const valueAfterInput = await action({ action: "eval", code: "document.getElementById('q').value" });
    assert.match(String(valueAfterInput.value.result), /手动输入/);

    // Manual move returns the computed cursor under the pointer.
    const pointOf = async (selector) => {
      const box = await action({
        action: "eval",
        code: `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
      });
      return JSON.parse(String(box.value.result));
    };
    const moveTo = async (selector) => {
      const point = await pointOf(selector);
      return run({ type: "input", tabId, event: { kind: "mouse", type: "move", x: point.x, y: point.y, button: "none", buttons: 0, clickCount: 0, modifiers: 0 } });
    };
    assert.equal((await moveTo("#hover")).cursor, "pointer");
    assert.equal((await moveTo("#q")).cursor, "text");
    assert.equal((await moveTo("#plain")).cursor, "text");
    assert.equal((await moveTo("#empty")).cursor, "default");
    assert.equal((await moveTo("#b")).cursor, "default");

    // Dragging the page scrollbar keeps the pressed button on move events;
    // a move with button "none" stops the scrollbar drag after the press.
    const metrics = JSON.parse(String((await action({
      action: "eval",
      code: "({ innerWidth, clientWidth: document.documentElement.clientWidth, innerHeight })",
    })).value.result));
    const scrollbarWidth = metrics.innerWidth - metrics.clientWidth;
    if (scrollbarWidth >= 4) {
      await action({ action: "eval", code: "window.scrollTo(0, 0); 'ok'" });
      const scrollbarX = metrics.clientWidth + scrollbarWidth / 2;
      const startY = 120;
      const endY = 300;
      await run({ type: "input", tabId, event: { kind: "mouse", type: "down", x: scrollbarX, y: startY, button: "left", buttons: 1, clickCount: 1, modifiers: 0 } });
      for (let y = startY + 10; y <= endY; y += 10) {
        await run({ type: "input", tabId, event: { kind: "mouse", type: "move", x: scrollbarX, y, button: "left", buttons: 1, clickCount: 0, modifiers: 0 } });
      }
      await run({ type: "input", tabId, event: { kind: "mouse", type: "up", x: scrollbarX, y: endY, button: "left", buttons: 0, clickCount: 1, modifiers: 0 } });
      const scrolled = JSON.parse(String((await action({ action: "eval", code: "window.scrollY" })).value.result));
      assert.ok(scrolled > 100, `scrollbar drag moved the page (scrollY ${scrolled})`);
      await action({ action: "eval", code: "window.scrollTo(0, 0); 'ok'" });
    }

    // Frame stream yields JPEG frames and a state message.
    const controller = new AbortController();
    const stream = await service.openCdpStream(tabId, origin, controller.signal);
    let states = 0;
    const nextFrame = frameStreamReader(stream, controller, () => {
      states += 1;
    });
    const firstFrame = await nextFrame(() => true);
    assert.ok(firstFrame !== null, "stream delivered at least one frame");
    assert.ok(states >= 1, "stream delivered page state");
    assert.deepEqual(firstFrame.size, { width: 800, height: 600 });

    // Enlarging the layout after the stream started restarts the screencast at
    // the new viewport size instead of keeping frames capped at 800 px wide.
    const grown = await run({ type: "layout", tabId, width: 1000, height: 700 });
    assert.equal(grown.viewport.width, 1000);
    assert.equal(grown.viewport.height, 700);
    const grownFrame = await nextFrame((size) => size.width === 1000);
    assert.ok(grownFrame !== null, "stream delivered a frame at the resized viewport");
    assert.deepEqual(grownFrame.size, { width: 1000, height: 700 });

    // A HiDPI client gets frames captured at its device pixel ratio, and the
    // page renders at that ratio too.
    const hidpi = await run({ type: "layout", tabId, width: 1000, height: 700, devicePixelRatio: 2 });
    assert.equal(hidpi.viewport.width, 1000);
    assert.equal(hidpi.viewport.height, 700);
    const hidpiFrame = await nextFrame((size) => size.width === 2000, 15_000);
    assert.ok(hidpiFrame !== null, "stream delivered a frame at the device pixel ratio");
    assert.deepEqual(hidpiFrame.size, { width: 2000, height: 1400 });
    const renderedRatio = JSON.parse(String((await action({ action: "eval", code: "devicePixelRatio" })).value.result));
    assert.equal(renderedRatio, 2);
    // A page change produces a new device-resolution frame; the capture that
    // delivered the previous frame does not loop on its own.
    await action({ action: "eval", code: "document.body.style.background = '#0f0'; 'ok'" });
    const changedFrame = await nextFrame(
      (size, message) => size.width === 2000 && message.data !== hidpiFrame.message.data,
      15_000,
    );
    assert.ok(changedFrame !== null, "a page change delivered a new device-resolution frame");
    controller.abort();

    // A failed navigation records the error text and keeps the attempted URL.
    await assert.rejects(
      () => run({ type: "navigate", tabId, url: "http://127.0.0.1:1/" }),
      /ERR_CONNECTION_REFUSED|ERR_UNSAFE_PORT/,
    );
    const failed = await run({ type: "facts", tabId });
    assert.equal(failed.facts.url, "http://127.0.0.1:1/");
    assert.match(String(failed.error), /ERR_/);
    assert.equal(failed.facts.loading, false);

    // The Pi Web application origin is rejected by server-side navigation validation.
    await assert.rejects(() => run({ type: "navigate", tabId, url: origin }), /application origin/);

    await run({ type: "release", tabId });
  } finally {
    pageServer.server.close();
    service.shutdownCdpBrowser();
  }
});

test("CDP browser can run as a real GUI window when DISPLAY is available", { skip: !process.env.DISPLAY && "no DISPLAY" }, async () => {
  process.env.PI_WEB_BROWSER_HEADFUL = "1";
  const pageServer = await startPageServer();
  const origin = "http://127.0.0.1:4080";
  const tabId = `browser:${"c".repeat(32)}`;
  const view = { mounted: true, expanded: true, active: true };
  const run = (request) => service.runCdpCommand(request, origin);
  try {
    const ensured = await run({ type: "ensure", tabId, url: pageServer.url, width: 600, height: 500 });
    assert.equal(ensured.viewport.width, 600);
    assert.equal(ensured.viewport.height, 500);
    await waitFor(async () => {
      const result = await run({ type: "facts", tabId });
      return result.facts.title === "CDP test page" && result.facts.loading === false ? result : null;
    });
    const action = (command) => run({ type: "pageAction", tabId, command: { sessionId: "s1", ...command }, context: { view } });
    const identity = await action({
      action: "eval",
      code: "({ ua: navigator.userAgent, webdriver: navigator.webdriver, innerWidth: window.innerWidth, innerHeight: window.innerHeight, outerWidth: window.outerWidth, outerHeight: window.outerHeight })",
    });
    const fingerprint = JSON.parse(String(identity.value.result));
    assert.equal(fingerprint.webdriver, false);
    assert.equal(fingerprint.ua.includes("HeadlessChrome"), false);
    assert.equal(fingerprint.innerWidth, 600);
    assert.equal(fingerprint.innerHeight, 500);
    assert.ok(fingerprint.outerWidth > fingerprint.innerWidth, "headful window has browser chrome around the viewport");
    assert.ok(fingerprint.outerHeight > fingerprint.innerHeight);

    const layout = await run({ type: "layout", tabId, width: 520, height: 640 });
    assert.equal(layout.viewport.width, 520);
    assert.equal(layout.viewport.height, 640);
    const resized = await run({ type: "viewport", tabId, width: 700, height: 560 });
    assert.equal(resized.viewport.width, 700);
    assert.equal(resized.viewport.height, 560);
    const reset = await run({ type: "viewport", tabId, reset: true });
    assert.equal(reset.viewport.width, 520);
    assert.equal(reset.viewport.height, 640);

    const screenshot = await action({ action: "screenshot", fullPage: true });
    assert.ok(screenshot.value.width >= 520);
    assert.ok(screenshot.value.height > 640);

    // Resizing the window after the stream opened restarts the screencast at
    // the new viewport size instead of keeping the old frame cap.
    const streamController = new AbortController();
    const stream = await service.openCdpStream(tabId, origin, streamController.signal);
    const nextFrame = frameStreamReader(stream, streamController);
    assert.equal((await nextFrame((size) => size.width === 520, 15_000))?.size.width, 520);
    const grownLayout = await run({ type: "layout", tabId, width: 760, height: 620 });
    assert.equal(grownLayout.viewport.width, 760);
    assert.equal((await nextFrame((size) => size.width === 760, 15_000))?.size.width, 760);

    // A HiDPI client renders and streams at its device pixel ratio while the
    // real window keeps tracking the panel's CSS size.
    const hidpiLayout = await run({ type: "layout", tabId, width: 760, height: 620, devicePixelRatio: 2 });
    assert.equal(hidpiLayout.viewport.width, 760);
    assert.equal(hidpiLayout.viewport.height, 620);
    const hidpiFrame = await nextFrame((size) => size.width === 1520, 15_000);
    assert.ok(hidpiFrame !== null, "stream delivered a frame at the device pixel ratio");
    assert.deepEqual(hidpiFrame.size, { width: 1520, height: 1240 });
    const hidpiMetrics = JSON.parse(String((await action({
      action: "eval",
      code: "({ dpr: devicePixelRatio, w: innerWidth, h: innerHeight })",
    })).value.result));
    assert.equal(hidpiMetrics.dpr, 2);
    assert.equal(hidpiMetrics.w, 760);
    assert.equal(hidpiMetrics.h, 620);
    const hidpiResized = await run({ type: "viewport", tabId, width: 700, height: 560 });
    assert.equal(hidpiResized.viewport.width, 700);
    assert.equal(hidpiResized.viewport.height, 560);
    assert.equal((await nextFrame((size) => size.width === 1400, 15_000))?.size.width, 1400);
    const hidpiReset = await run({ type: "viewport", tabId, reset: true });
    assert.equal(hidpiReset.viewport.width, 760);
    assert.equal(hidpiReset.viewport.height, 620);
    const restored = await run({ type: "layout", tabId, width: 760, height: 620, devicePixelRatio: 1 });
    assert.equal(restored.viewport.width, 760);
    assert.equal((await nextFrame((size) => size.width === 760, 15_000))?.size.width, 760);
    // The window keeps tracking the panel after the emulation was applied.
    const scaledDown = await run({ type: "viewport", tabId, width: 700, height: 560 });
    assert.equal(scaledDown.viewport.width, 700);
    assert.equal(scaledDown.viewport.height, 560);
    assert.equal((await nextFrame((size) => size.width === 700, 15_000))?.size.width, 700);
    const scaledReset = await run({ type: "viewport", tabId, reset: true });
    assert.equal(scaledReset.viewport.width, 760);
    assert.equal(scaledReset.viewport.height, 620);
    streamController.abort();
    await run({ type: "release", tabId });
  } finally {
    delete process.env.PI_WEB_BROWSER_HEADFUL;
    pageServer.server.close();
    service.shutdownCdpBrowser();
  }
});
