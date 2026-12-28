import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// useTranscriptScroll against a stand-in scroll container: the first jump to the newest
// message, the sent prompt anchored at the top, and the live follow that stops once the
// reader scrolls up. The browser check of the real transcript compared these with main.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { useTranscriptScroll } = await jiti.import("./useTranscriptScroll.ts");
const { FAST_SCROLL_DURATION_MS } = await jiti.import("../lib/scroll-animation.ts");

function fakeContainer({ scrollHeight = 5000, clientHeight = 800 } = {}) {
  const listeners = new Set();
  const container = {
    scrollHeight,
    clientHeight,
    scrollTop: 0,
    calls: [],
    getBoundingClientRect: () => ({ top: 0 }),
    scrollTo({ top, behavior }) {
      container.calls.push({ top, behavior });
      // A smooth scroll starts later, in steps (the test sends them as scroll events).
      if (behavior === "smooth") return;
      container.scrollTop = Math.max(0, Math.min(top, container.scrollHeight - container.clientHeight));
    },
    addEventListener(type, listener) { if (type === "scroll") listeners.add(listener); },
    removeEventListener(type, listener) { if (type === "scroll") listeners.delete(listener); },
    emitScroll() { for (const listener of listeners) listener(); },
    userScrollTo(top) { container.scrollTop = top; for (const listener of listeners) listener(); },
  };
  return container;
}

function setup(t, {
  deferInitialScroll = false,
  containerOptions = {},
  anchors = [],
  hasEarlierMessages = false,
  clearPromptAnchorSpacer = () => {},
} = {}) {
  const clock = { now: 0 };
  t.mock.method(performance, "now", () => clock.now);
  let nextFrameId = 0;
  const frames = new Map();
  globalThis.requestAnimationFrame = (callback) => {
    const id = ++nextFrameId;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => { frames.delete(id); };
  const resizeObservers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.active = true;
      resizeObservers.push(this);
    }
    observe() {}
    disconnect() { this.active = false; }
  };
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
    delete globalThis.ResizeObserver;
  });
  const fireResize = () => {
    for (const observer of resizeObservers) if (observer.active) observer.callback([]);
  };
  const agentRunningRef = { current: false };
  const props = {
    messageCount: 0,
    loading: true,
    agentRunning: false,
    agentRunningRef,
    deferInitialScroll,
    getUserMessageAnchors: () => anchors,
    hasEarlierMessages,
    clearPromptAnchorSpacer,
  };
  const hook = renderHook(useTranscriptScroll, props);
  const container = fakeContainer(containerOptions);
  hook.result.scrollContainerRef.current = container;
  const render = (next) => { Object.assign(props, next); hook.rerender({ ...props }); };
  const runFrames = (timestamp = clock.now) => {
    clock.now = timestamp;
    const due = [...frames.values()];
    frames.clear();
    for (const callback of due) callback(timestamp);
  };
  const pendingFrames = () => frames.size;
  return { hook, container, render, runFrames, pendingFrames, fireResize, agentRunningRef, anchors };
}

test("the first messages open at the newest one, unless a saved position is restored", (t) => {
  const opened = setup(t);
  opened.render({ loading: false, messageCount: 20 });
  assert.deepEqual(opened.container.calls, [{ top: 5000, behavior: "instant" }]);

  // No jump of its own: ChatWindow restores the saved message (scrollToMessage) after it.
  const restored = setup(t, { deferInitialScroll: true });
  restored.render({ loading: false, messageCount: 20 });
  assert.deepEqual(restored.container.calls.filter((call) => call.behavior === "instant"), []);
});

test("a sent prompt is scrolled to the top and held there while its run lasts", (t) => {
  const { hook, container, render, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.calls.length = 0;
  // At the tail (scrollTop 4200), the new prompt's row is 1000 px above the view's top.
  hook.result.lastUserMsgRef.current = { getBoundingClientRect: () => ({ top: -1000 }) };

  agentRunningRef.current = true;
  hook.result.anchorPrompt();
  render({ messageCount: 21, agentRunning: true });
  assert.equal(hook.result.promptAnchorActive, true);
  // Its top (4200 - 1000) less 16 px.
  assert.deepEqual(container.calls, [{ top: 3184, behavior: "auto" }]);

  agentRunningRef.current = false;
  render({ agentRunning: false });
  assert.equal(hook.result.promptAnchorActive, false);
});

test("streamed output is followed at the tail, and no longer once the reader scrolls up", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  container.scrollHeight = 5600;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, [{ top: 5600, behavior: "auto" }]);
  assert.equal(hook.result.isReadingHistory(), false);

  container.userScrollTo(1000);
  hook.flush();
  assert.equal(hook.result.navState.visible, true);
  assert.equal(hook.result.isReadingHistory(), true);
  container.calls.length = 0;
  container.scrollHeight = 6000;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, []);
});

test("\"scroll to latest\" mid-run follows the reply, though it grew while the scroll ran", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  // The reader scrolled up: the follow lets go.
  container.userScrollTo(1000);
  hook.flush();
  container.calls.length = 0;

  hook.result.scrollToLatest();
  // The reply grows while the jump runs: it ends at the bottom the jump aimed for,
  // short of the new one, and the attached follow reaches the new bottom.
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  container.scrollHeight = 6200;
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 4200);
  container.emitScroll();
  hook.flush();
  container.calls.length = 0;

  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, [{ top: 6200, behavior: "auto" }]);
});

test("the navigation stays visible at the bottom and tracks scroll position and user anchors", (t) => {
  const anchors = [
    { messageIndex: 0, top: 16 },
    { messageIndex: 1, top: 1000 },
    { messageIndex: 2, top: 2000 },
  ];
  const { hook, container, render } = setup(t, {
    containerOptions: { scrollHeight: 3000, clientHeight: 800 },
    anchors,
  });
  render({ loading: false, messageCount: 20 });
  assert.deepEqual(hook.result.navState, {
    visible: true,
    atTop: false,
    atBottom: true,
    canPreviousUser: true,
    canNextUser: false,
  });

  container.userScrollTo(0);
  hook.flush();
  assert.deepEqual(hook.result.navState, {
    visible: true,
    atTop: true,
    atBottom: false,
    canPreviousUser: false,
    canNextUser: true,
  });

  container.userScrollTo(600);
  hook.flush();
  assert.deepEqual(hook.result.navState, {
    visible: true,
    atTop: false,
    atBottom: false,
    canPreviousUser: true,
    canNextUser: true,
  });

  container.userScrollTo(2200);
  hook.flush();
  assert.deepEqual(hook.result.navState, {
    visible: true,
    atTop: false,
    atBottom: true,
    canPreviousUser: true,
    canNextUser: false,
  });
});

test("earlier history keeps previous navigation available at the loaded top", (t) => {
  const anchors = [{ messageIndex: 0, top: 16 }];
  const { hook, container, render } = setup(t, {
    containerOptions: { scrollHeight: 1100, clientHeight: 600 },
    anchors,
    hasEarlierMessages: true,
  });
  render({ loading: false, messageCount: 20 });
  container.userScrollTo(0);
  hook.flush();
  assert.equal(hook.result.navState.atTop, true);
  assert.equal(hook.result.navState.canPreviousUser, true);

  render({ hasEarlierMessages: false });
  assert.equal(hook.result.navState.atTop, true);
  assert.equal(hook.result.navState.canPreviousUser, false);
});

test("the navigation hides when the transcript does not scroll", (t) => {
  const { hook, render } = setup(t, { containerOptions: { scrollHeight: 800, clientHeight: 800 } });
  render({ loading: false, messageCount: 20 });
  assert.deepEqual(hook.result.navState, {
    visible: false,
    atTop: true,
    atBottom: true,
    canPreviousUser: false,
    canNextUser: false,
  });
});

test("detaching the live follow clears the prompt anchor without scrolling", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.calls.length = 0;
  hook.result.lastUserMsgRef.current = { getBoundingClientRect: () => ({ top: -1000 }) };

  agentRunningRef.current = true;
  hook.result.anchorPrompt();
  render({ messageCount: 21, agentRunning: true });
  assert.equal(hook.result.promptAnchorActive, true);
  container.calls.length = 0;

  hook.result.followLiveOutput();
  hook.result.detachLiveFollow();
  hook.flush();
  assert.equal(hook.result.promptAnchorActive, false);
  assert.deepEqual(container.calls, []);
  runFrames();
  assert.deepEqual(container.calls, []);

  container.scrollHeight = 6000;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, []);
});

test("jump-to-top clears the prompt spacer before a shrink clamp lands at the tail", (t) => {
  let clears = 0;
  let clamped = false;
  const { hook, container, render, runFrames, agentRunningRef } = setup(t, {
    containerOptions: { scrollHeight: 1100, clientHeight: 600 },
    clearPromptAnchorSpacer: () => {
      clears += 1;
      if (clamped) return;
      clamped = true;
      container.scrollHeight = 1000;
      container.scrollTop = 400;
    },
  });
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  assert.equal(container.scrollTop, 500);
  container.calls.length = 0;

  hook.result.scrollToTop();
  assert.equal(clears, 1);
  assert.deepEqual(container.calls, []);

  // The spacer's removal shrinks the transcript and clamps scrollTop from 500 to 400:
  // geometrically the tail, but still upward movement, so live follow stays detached.
  container.userScrollTo(400);
  hook.flush();
  assert.deepEqual(container.calls, []);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 0);
});

test("scrollToMessage clears the prompt spacer before measuring and a shrink clamp keeps follow detached", (t) => {
  let clears = 0;
  let spacerCleared = false;
  let clamped = false;
  const { hook, container, render, runFrames, agentRunningRef } = setup(t, {
    containerOptions: { scrollHeight: 1100, clientHeight: 600 },
    clearPromptAnchorSpacer: () => {
      clears += 1;
      spacerCleared = true;
      if (clamped) return;
      clamped = true;
      container.scrollHeight = 1000;
      container.scrollTop = 400;
    },
  });
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  const element = {
    getBoundingClientRect: () => {
      assert.equal(spacerCleared, true);
      return { top: -384 };
    },
  };
  hook.result.scrollToMessage(element, 16, "smooth");
  assert.equal(clears, 1);
  assert.deepEqual(container.calls, []);

  container.userScrollTo(400);
  hook.flush();
  assert.deepEqual(container.calls, []);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 0);
});

test("jumping to the top detaches the live follow while a run is active", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  hook.result.followLiveOutput();
  hook.result.scrollToTop();
  assert.deepEqual(container.calls, []);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 0);
  assert.deepEqual(container.calls, []);

  container.calls.length = 0;
  container.scrollHeight = 6000;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, []);

  container.userScrollTo(0);
  hook.flush();
  assert.equal(hook.result.navState.atTop, true);
});

test("navigation jumps run a short fixed animation instead of the browser's smooth scroll", (t) => {
  const { hook, container, render, runFrames, pendingFrames } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.userScrollTo(1000);
  hook.flush();

  hook.result.scrollToTop();
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  assert.ok(container.scrollTop > 0 && container.scrollTop < 1000, "halfway, on the way up");
  assert.equal(pendingFrames(), 1);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 0);
  assert.equal(pendingFrames(), 0);
  assert.deepEqual(container.calls.filter((call) => call.behavior === "smooth"), []);
});

test("a smooth message jump animates to the message anchor", (t) => {
  const { hook, container, render, runFrames } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.userScrollTo(4000);
  hook.flush();

  const element = { getBoundingClientRect: () => ({ top: -2000 }) };
  hook.result.scrollToMessage(element, 16, "smooth");
  assert.equal(container.scrollTop, 4000);
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  assert.ok(container.scrollTop > 1984 && container.scrollTop < 4000);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 1984);
});

test("streamed output during a jump cancels it and follows the new tail", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.userScrollTo(1000);
  hook.flush();
  container.calls.length = 0;

  hook.result.scrollToLatest();
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  container.scrollHeight = 6200;
  hook.result.followLiveOutput();
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  assert.deepEqual(container.calls, [{ top: 6200, behavior: "auto" }]);
  assert.equal(container.scrollTop, 5400);
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 5400, "the cancelled jump no longer moves the transcript");
});

test("prepended history anchored at the tail does not pull a jump to the top back down", (t) => {
  const { hook, container, render, runFrames, fireResize, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  // The reader clicked jump-to-top at the tail, detaching live follow at once.
  hook.result.detachLiveFollow();
  // Older history rendered above the viewport and the browser anchored the view
  // at the new tail; the layout effect starts the jump from there.
  container.scrollHeight = 6000;
  container.scrollTop = 5200;
  hook.result.scrollToTop();
  // The scroll event for that anchoring move arrives as the animation starts.
  container.emitScroll();
  assert.deepEqual(container.calls, []);

  // The message count changed, so the scroll effect re-observes the container,
  // and ResizeObserver delivers its initial report even though nothing resized.
  render({ messageCount: 30 });
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 0);
  fireResize();
  hook.flush();
  assert.equal(container.scrollTop, 0);
  assert.deepEqual(container.calls, []);
});

test("a manual scroll cancels a running jump", (t) => {
  const { hook, container, render, runFrames, pendingFrames } = setup(t);
  render({ loading: false, messageCount: 20 });
  hook.result.scrollToTop();
  runFrames(FAST_SCROLL_DURATION_MS / 2);
  assert.ok(container.scrollTop > 0);

  container.userScrollTo(3000);
  hook.flush();
  runFrames(FAST_SCROLL_DURATION_MS);
  assert.equal(container.scrollTop, 3000);
  assert.equal(pendingFrames(), 0);
});

test("a status shelf shrinking the viewport keeps a tail reader pinned and following", (t) => {
  const { hook, container, render, runFrames, fireResize, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.calls.length = 0;

  // The extension status shelf appears: the transcript loses 36px, scrollTop stays put.
  container.clientHeight = 764;
  fireResize();
  hook.flush();
  assert.deepEqual(container.calls, [{ top: 5000, behavior: "auto" }]);
  assert.equal(container.scrollTop, 4236);
  assert.equal(hook.result.navState.atBottom, true);

  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;
  container.scrollHeight = 5600;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, [{ top: 5600, behavior: "auto" }]);
});

test("a restored anchor that sat at the tail follows again when the viewport shrinks", (t) => {
  const { hook, container, render, runFrames, fireResize } = setup(t, { deferInitialScroll: true });
  render({ loading: false, messageCount: 20 });
  container.calls.length = 0;
  container.scrollTop = 0;
  // Restore to the bottom row: its top is the viewport offset plus the scroll height.
  hook.result.scrollToMessage({ getBoundingClientRect: () => ({ top: 4216 }) });
  hook.flush();
  assert.equal(container.scrollTop, 4200);
  render({ deferInitialScroll: false }); // the restore cleared, as ChatWindow's pendingScrollRestore does

  container.calls.length = 0;
  container.clientHeight = 764;
  fireResize();
  hook.flush();
  assert.deepEqual(container.calls, [{ top: 5000, behavior: "auto" }]);
  assert.equal(container.scrollTop, 4236);

  container.calls.length = 0;
  container.scrollHeight = 5400;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, [{ top: 5400, behavior: "auto" }]);
});

test("a reader away from the tail keeps their place when the viewport shrinks", (t) => {
  const { hook, container, render, fireResize } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.userScrollTo(1000);
  hook.flush();
  container.calls.length = 0;

  container.clientHeight = 764;
  fireResize();
  hook.flush();
  assert.deepEqual(container.calls, []);
  assert.equal(container.scrollTop, 1000);
  assert.equal(hook.result.navState.atBottom, false);
});

test("a taller viewport clamping a tail reader to the new tail keeps the follow attached", (t) => {
  const { hook, container, render, runFrames, fireResize, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  // The status shelf hides: the browser clamps scrollTop from 4200 to 4100 and fires scroll.
  container.clientHeight = 900;
  container.scrollTop = 4100;
  container.emitScroll();
  hook.flush();
  fireResize();
  hook.flush();
  assert.deepEqual(container.calls, []);

  container.calls.length = 0;
  container.scrollHeight = 5600;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, [{ top: 5600, behavior: "auto" }]);
});

test("the prompt anchor keeps the viewport change for its spacer", (t) => {
  const { hook, container, render, fireResize, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  hook.result.lastUserMsgRef.current = { getBoundingClientRect: () => ({ top: -1000 }) };
  agentRunningRef.current = true;
  hook.result.anchorPrompt();
  render({ messageCount: 21, agentRunning: true });
  container.calls.length = 0;

  container.clientHeight = 764;
  fireResize();
  hook.flush();
  assert.deepEqual(container.calls, []);
});

test("reduced motion jumps at once", (t) => {
  globalThis.window = { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) };
  t.after(() => { delete globalThis.window; });
  const { hook, container, render, pendingFrames } = setup(t);
  render({ loading: false, messageCount: 20 });
  container.userScrollTo(1000);
  hook.flush();

  hook.result.scrollToLatest();
  assert.equal(container.scrollTop, 4200);
  assert.equal(pendingFrames(), 0);
});

test("a page key scrolls a page less the kept lines, and stops the live follow", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  const page = 800 - 60;

  hook.result.scrollByPage("up");
  assert.equal(container.scrollTop, 4200 - page);
  container.userScrollTo(container.scrollTop); // The scroll event the browser sends.
  container.scrollHeight += 300;
  hook.result.followLiveOutput();
  runFrames();
  assert.equal(container.scrollTop, 4200 - page, "output that streams in must not pull the reader back");

  // A held key: each press goes on from the last one.
  hook.result.scrollByPage("up");
  hook.result.scrollByPage("up");
  assert.equal(container.scrollTop, 4200 - 3 * page);

  for (let press = 0; press < 4; press++) hook.result.scrollByPage("down");
  container.userScrollTo(container.scrollTop);
  assert.equal(container.scrollTop, 4500);
  container.scrollHeight += 300;
  hook.result.followLiveOutput();
  runFrames();
  assert.equal(container.scrollTop, 4800, "back at the tail, the follow goes on");
});
