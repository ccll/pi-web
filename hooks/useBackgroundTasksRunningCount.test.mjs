import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { useBackgroundTasksRunningCount, BACKGROUND_TASKS_RUNNING_POLL_MS } = await jiti.import(
  "./useBackgroundTasksRunningCount.ts",
);

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});
const settle = async () => {
  for (let index = 0; index < 10; index += 1) await new Promise((resolve) => setImmediate(resolve));
};
const setVisibility = (state) => {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
};

async function setup(t, props = { sessionId: "s1", poll: true }) {
  const saved = { document: globalThis.document, window: globalThis.window, fetch: globalThis.fetch };
  globalThis.document = page;
  page.visibilityState = "visible";
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  globalThis.window = Object.assign(new EventTarget(), {
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  });

  const requests = [];
  const server = { running: 2, unavailable: false, answer: "ok" };
  globalThis.fetch = async (requestUrl, init = {}) => {
    requests.push(String(requestUrl));
    if (server.answer === "never") {
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
      });
    }
    if (server.unavailable) return json({ available: false });
    if (server.answer === "offline") throw new TypeError("Failed to fetch");
    if (server.answer === "error") return json({ error: "boom", code: "INTERNAL_ERROR" }, 500);
    if (server.answer === "unavailable") return json({ error: "not there", code: "UNAVAILABLE" }, 503);
    if (server.answer === "malformed") return json({});
    return json({ counts: { running: server.running } });
  };

  const hook = renderHook(
    (value) => useBackgroundTasksRunningCount(value.sessionId, value.poll),
    props,
  );
  t.after(() => {
    hook.unmount();
    mock.timers.reset();
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.fetch = saved.fetch;
  });
  return {
    hook,
    server,
    requests,
    settle,
    flush: () => hook.flush(),
    tick: async (ms = BACKGROUND_TASKS_RUNNING_POLL_MS) => {
      mock.timers.tick(ms);
      await settle();
      hook.flush();
    },
    hide: async () => {
      setVisibility("hidden");
      await settle();
      hook.flush();
    },
    show: async () => {
      setVisibility("visible");
      await settle();
      hook.flush();
      await settle();
      hook.flush();
    },
  };
}

test("polls the selected session's counts and updates the running number", async (t) => {
  const state = await setup(t);
  await state.settle();
  state.flush();

  assert.deepEqual(state.requests, ["/api/sessions/s1/background-tasks?view=list&limit=1"]);
  assert.equal(state.hook.result.running, 2);

  state.server.running = 3;
  await state.tick();
  assert.equal(state.hook.result.running, 3);
  assert.equal(state.requests.length, 2);
});

test("polling pauses while the panel reports its own count and when the page hides", async (t) => {
  const state = await setup(t, { sessionId: "s1", poll: false });
  assert.equal(state.requests.length, 0);
  assert.equal(state.hook.result.running, 0);

  state.hook.result.reportRunning(4);
  state.flush();
  assert.equal(state.hook.result.running, 4);

  state.hook.rerender({ sessionId: "s1", poll: true });
  await state.settle();
  state.flush();
  assert.equal(state.requests.length, 1);
  assert.equal(state.hook.result.running, 2);

  state.hook.rerender({ sessionId: "s1", poll: false });
  await state.tick();
  assert.equal(state.requests.length, 1, "the open panel owns the only poll");

  state.hook.rerender({ sessionId: "s1", poll: true });
  await state.settle();
  state.flush();
  assert.equal(state.requests.length, 2);

  await state.hide();
  await state.tick();
  assert.equal(state.requests.length, 2, "a hidden page does not poll");
  state.server.running = 1;
  await state.show();
  assert.equal(state.requests.length, 3);
  assert.equal(state.hook.result.running, 1);
});

test("a session change clears the old count and a hidden panel count never leaks across sessions", async (t) => {
  const state = await setup(t);
  await state.settle();
  state.flush();
  assert.equal(state.hook.result.running, 2);

  state.hook.rerender({ sessionId: "s2", poll: true });
  state.flush();
  assert.equal(state.hook.result.running, 0, "the previous session's number disappears at once");
  await state.settle();
  state.flush();
  assert.equal(state.hook.result.running, 2);
  assert.equal(state.requests.at(-1), "/api/sessions/s2/background-tasks?view=list&limit=1");
});

test("network errors keep the last count, and unavailable hides the badge and stops polling", async (t) => {
  const state = await setup(t);
  await state.settle();
  state.flush();
  assert.equal(state.hook.result.running, 2);

  state.server.answer = "offline";
  await state.tick();
  assert.equal(state.hook.result.running, 2, "a transient failure does not flash the badge away");
  state.server.answer = "ok";
  state.server.running = 0;
  await state.tick();
  assert.equal(state.hook.result.running, 0);

  state.server.running = 3;
  await state.tick();
  assert.equal(state.hook.result.running, 3);
  state.server.answer = "unavailable";
  await state.tick();
  assert.equal(state.hook.result.running, 0);
  const stoppedAt = state.requests.length;
  await state.tick();
  await state.tick();
  assert.equal(state.requests.length, stoppedAt, "an unavailable host is not polled again");

  state.server.answer = "ok";
  state.hook.rerender({ sessionId: "s2", poll: true });
  await state.settle();
  state.flush();
  assert.equal(state.hook.result.running, 3);
  assert.ok(state.requests.length > stoppedAt);
});
