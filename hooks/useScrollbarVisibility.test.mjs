import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// The hook runs against a stand-in for React's hooks (one component, effects
// after each render) and mocked timers, so a pointer can leave, a wheel can
// scroll, and the hide delay can pass without a browser.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { HIDE_DELAY_MS, useScrollbarVisibility } = await jiti.import("./useScrollbarVisibility.ts");

function scrollBox() {
  const classes = new Set();
  const listeners = new Map();
  return {
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
  };
}

test.beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
});

test.afterEach(() => {
  mock.timers.reset();
});

test("a scroll keeps the thumb while the pointer stays inside the box", () => {
  const element = scrollBox();
  const ref = { current: element };
  const view = renderHook(() => useScrollbarVisibility(ref));
  assert.equal(element.classList.contains("scrollbar-visible"), false);

  element.emit("pointerenter");
  assert.equal(element.classList.contains("scrollbar-visible"), true);
  element.emit("scroll");
  mock.timers.tick(HIDE_DELAY_MS * 3);
  assert.equal(element.classList.contains("scrollbar-visible"), true, "moving to the scrollbar still finds the thumb");

  element.emit("pointerleave");
  mock.timers.tick(HIDE_DELAY_MS);
  assert.equal(element.classList.contains("scrollbar-visible"), false);
  view.unmount();
});

test("a scroll without the pointer inside shows the thumb briefly", () => {
  const element = scrollBox();
  const view = renderHook(() => useScrollbarVisibility({ current: element }));

  element.emit("scroll");
  assert.equal(element.classList.contains("scrollbar-visible"), true);
  mock.timers.tick(HIDE_DELAY_MS);
  assert.equal(element.classList.contains("scrollbar-visible"), false);
  view.unmount();
});

test("entering before a hide timer finishes keeps the thumb", () => {
  const element = scrollBox();
  const view = renderHook(() => useScrollbarVisibility({ current: element }));

  element.emit("scroll");
  mock.timers.tick(HIDE_DELAY_MS - 1);
  element.emit("pointerenter");
  mock.timers.tick(HIDE_DELAY_MS);
  assert.equal(element.classList.contains("scrollbar-visible"), true);
  view.unmount();
  assert.equal(element.classList.contains("scrollbar-visible"), false);
});
