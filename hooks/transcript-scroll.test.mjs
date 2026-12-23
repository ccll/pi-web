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
  const frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = (id) => { frames[id - 1] = null; };
  t.after(() => { delete globalThis.requestAnimationFrame; delete globalThis.cancelAnimationFrame; });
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
  const runFrames = () => { for (const frame of frames.splice(0)) frame?.(); };
  return { hook, container, render, runFrames, agentRunningRef, anchors };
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

  container.userScrollTo(1000);
  hook.flush();
  assert.equal(hook.result.navState.visible, true);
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
  assert.deepEqual(container.calls, [{ top: 5000, behavior: "smooth" }]);
  // The smooth scroll's steps arrive as scroll events, while the reply grows by more than
  // the reattach tolerance: it ends where the bottom was, short of the new one.
  container.scrollHeight = 6200;
  for (const top of [2500, 3700, 4200]) container.userScrollTo(top);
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
  const { hook, container, render, agentRunningRef } = setup(t, {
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
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);

  // The spacer's removal shrinks the transcript and clamps scrollTop from 500 to 400:
  // geometrically the tail, but still upward movement, so live follow stays detached.
  container.userScrollTo(400);
  hook.flush();
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);
});

test("scrollToMessage clears the prompt spacer before measuring and a shrink clamp keeps follow detached", (t) => {
  let clears = 0;
  let spacerCleared = false;
  let clamped = false;
  const { hook, container, render, agentRunningRef } = setup(t, {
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
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);

  container.userScrollTo(400);
  hook.flush();
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);
});

test("jumping to the top detaches the live follow while a run is active", (t) => {
  const { hook, container, render, runFrames, agentRunningRef } = setup(t);
  render({ loading: false, messageCount: 20 });
  agentRunningRef.current = true;
  render({ agentRunning: true });
  container.calls.length = 0;

  hook.result.followLiveOutput();
  hook.result.scrollToTop();
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);
  runFrames();
  assert.deepEqual(container.calls, [{ top: 0, behavior: "smooth" }]);

  container.calls.length = 0;
  container.scrollHeight = 6000;
  hook.result.followLiveOutput();
  runFrames();
  assert.deepEqual(container.calls, []);

  container.userScrollTo(0);
  hook.flush();
  assert.equal(hook.result.navState.atTop, true);
});
