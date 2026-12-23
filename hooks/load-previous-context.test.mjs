import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// Loading older history for a jump to the previous user message: pages walk
// newest to oldest at the default page size until one holds a user message,
// apply together oldest-first, and leave the window untouched on failure.
const shimPath = fileURLToPath(new URL("./__fixtures__/react-hook-shim.mjs", import.meta.url));
const jiti = createJiti(import.meta.url, { tsconfigPaths: true, alias: { react: shimPath } });
const { renderHook } = await import(pathToFileURL(shimPath).href);
const { useAgentSession } = await jiti.import("./useAgentSession.ts");
const { deleteSessionViewSnapshot, getSessionViewSnapshot } = await jiti.import("@/lib/session-view-cache");

globalThis.EventSource ??= class {
  readyState = 0;
  close() { this.readyState = 2; }
};
globalThis.document ??= Object.assign(new EventTarget(), { visibilityState: "visible" });
globalThis.window ??= new EventTarget();
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const settle = async () => { for (let index = 0; index < 10; index++) await new Promise((resolve) => setImmediate(resolve)); };
const user = (text) => ({ role: "user", content: text, timestamp: 1 });
const assistant = (text) => ({ role: "assistant", content: [{ type: "text", text }], timestamp: 1 });
const entry = (id, message) => [id, message];

function setup(entries, { pageSize = 2 } = {}) {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sources = [];
  const contextRequests = [];
  const server = {
    entries,
    contextRequests,
    failOnBefore: null,
    holdOnBefore: null,
  };

  const context = (slice, hasMore, turnsBefore) => ({
    messages: slice.map(([, message]) => message),
    entryIds: slice.map(([id]) => id),
    oldestEntryId: slice[0]?.[0] ?? null,
    hasMore,
    turnsBefore,
    thinkingLevel: "off",
    model: null,
  });

  globalThis.EventSource = class {
    readyState = 0;
    onmessage = null;
    onerror = null;
    constructor(url) { this.url = url; sources.push(this); }
    close() { this.readyState = 2; }
  };

  globalThis.fetch = async (requestUrl, init) => {
    const url = new URL(requestUrl, "http://pi.test");
    if (url.pathname.startsWith("/api/models")) return json({ models: {}, modelList: [] });
    if (url.pathname === "/api/sessions/A") {
      const start = Math.max(0, entries.length - 2);
      const ids = entries.map(([id]) => id).join(",");
      return json({
        sessionId: "A",
        filePath: "/A.jsonl",
        leafId: entries.at(-1)[0],
        tree: [],
        treeFormat: "summary",
        snapshotRevision: `r:${ids}`,
        context: context(entries.slice(start), start > 0, start),
      });
    }
    if (url.pathname === "/api/sessions/A/context") {
      const before = url.searchParams.get("before");
      contextRequests.push({ before, tail: url.searchParams.get("tail"), leafId: url.searchParams.get("leafId") });
      if (server.holdOnBefore === before) {
        await new Promise((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      if (server.failOnBefore === before) {
        return new Response("failed", { status: 500 });
      }
      const end = entries.findIndex(([id]) => id === before);
      const start = Math.max(0, end - pageSize);
      return json({ context: context(entries.slice(start, end), start > 0, start) });
    }
    if (url.pathname === "/api/sessions/A/state") {
      return json({ running: false, state: { isStreaming: false, isPromptRunning: false } });
    }
    return json({ success: true, data: null });
  };

  const mount = async () => {
    const hook = renderHook(useAgentSession, {
      session: { id: "A", cwd: "/project", path: "/A.jsonl", name: "A" },
      newSessionCwd: null,
      newSessionDraftKey: null,
      t: (key) => key,
    });
    const flush = async () => { await settle(); hook.flush(); };
    await flush();
    return { hook, flush };
  };

  const texts = (hook) => hook.result.messages.map((m) => (typeof m.content === "string" ? m.content : m.content[0]?.text));
  const cleanup = () => {
    for (const source of sources) source.close();
    mock.timers.reset();
    deleteSessionViewSnapshot("A");
  };

  return { server, mount, texts, cleanup };
}

test("loadPreviousContext stops at the first older page with a user message and leaves tail unset", async () => {
  const env = setup([
    entry("e1", assistant("1")),
    entry("e2", assistant("2")),
    entry("e3", assistant("3")),
    entry("e4", assistant("4")),
    entry("e5", assistant("5")),
    entry("e6", assistant("6")),
    entry("e7", assistant("7")),
    entry("e8", user("8")),
    entry("e9", user("9")),
    entry("e10", assistant("10")),
  ]);
  let mounted;
  try {
    mounted = await env.mount();
    assert.deepEqual(env.texts(mounted.hook), ["9", "10"]);
    assert.equal(mounted.hook.result.historyCursor, "e9");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);

    const result = await mounted.hook.result.loadPreviousContext("A", null, "e9");
    await mounted.flush();
    assert.deepEqual(result, { oldestEntryId: "e7", hasMore: true, previousMessageIndex: 1 });
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e9"]);
    assert.ok(env.server.contextRequests.every((request) => request.tail === null));
    assert.deepEqual(env.texts(mounted.hook), ["7", "8", "9", "10"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e7", "e8", "e9", "e10"]);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e7", "e8", "e9", "e10"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadPreviousContext walks assistant-only pages until it finds a user message", async () => {
  const env = setup([
    entry("e1", user("1")),
    entry("e2", assistant("2")),
    entry("e3", assistant("3")),
    entry("e4", assistant("4")),
    entry("e5", assistant("5")),
    entry("e6", assistant("6")),
    entry("e7", assistant("7")),
    entry("e8", assistant("8")),
    entry("e9", assistant("9")),
    entry("e10", assistant("10")),
  ]);
  let mounted;
  try {
    mounted = await env.mount();
    assert.deepEqual(env.texts(mounted.hook), ["9", "10"]);

    const result = await mounted.hook.result.loadPreviousContext("A", null, "e9");
    await mounted.flush();
    assert.deepEqual(result, { oldestEntryId: "e1", hasMore: false, previousMessageIndex: 0 });
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e9", "e7", "e5", "e3"]);
    assert.ok(env.server.contextRequests.every((request) => request.tail === null));
    assert.deepEqual(env.texts(mounted.hook), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    assert.deepEqual(mounted.hook.result.entryIds, [
      "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10",
    ]);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, [
      "e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10",
    ]);
    assert.equal(mounted.hook.result.historyCursor, "e1");
    assert.equal(mounted.hook.result.hasEarlierMessages, false);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadPreviousContext applies nothing when a later page fails", async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => { console.error = originalError; });
  const env = setup([
    entry("e1", user("1")),
    entry("e2", assistant("2")),
    entry("e3", assistant("3")),
    entry("e4", assistant("4")),
    entry("e5", assistant("5")),
    entry("e6", assistant("6")),
    entry("e7", assistant("7")),
    entry("e8", assistant("8")),
    entry("e9", assistant("9")),
    entry("e10", assistant("10")),
  ]);
  let mounted;
  try {
    mounted = await env.mount();
    env.server.failOnBefore = "e5";
    const result = await mounted.hook.result.loadPreviousContext("A", null, "e9");
    await mounted.flush();
    assert.equal(result, undefined);
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e9", "e7", "e5"]);
    assert.deepEqual(env.texts(mounted.hook), ["9", "10"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e9", "e10"]);
    assert.equal(mounted.hook.result.historyCursor, "e9");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e9", "e10"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadPreviousContext applies nothing when aborted after a page landed", async () => {
  const env = setup([
    entry("e1", user("1")),
    entry("e2", assistant("2")),
    entry("e3", assistant("3")),
    entry("e4", assistant("4")),
    entry("e5", assistant("5")),
    entry("e6", assistant("6")),
    entry("e7", assistant("7")),
    entry("e8", assistant("8")),
    entry("e9", assistant("9")),
    entry("e10", assistant("10")),
  ]);
  let mounted;
  try {
    mounted = await env.mount();
    env.server.holdOnBefore = "e5";
    const controller = new AbortController();
    const loading = mounted.hook.result.loadPreviousContext("A", null, "e9", { signal: controller.signal });
    for (let index = 0; index < 10 && env.server.contextRequests.length < 3; index++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e9", "e7", "e5"]);
    controller.abort();
    assert.equal(await loading, undefined);
    await mounted.flush();
    assert.deepEqual(env.texts(mounted.hook), ["9", "10"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e9", "e10"]);
    assert.equal(mounted.hook.result.historyCursor, "e9");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e9", "e10"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadPreviousContext reports no previous message when the loaded pages hold no user message", async () => {
  const env = setup([
    entry("e1", assistant("1")),
    entry("e2", assistant("2")),
    entry("e3", assistant("3")),
    entry("e4", assistant("4")),
    entry("e5", assistant("5")),
    entry("e6", assistant("6")),
  ]);
  let mounted;
  try {
    mounted = await env.mount();
    const result = await mounted.hook.result.loadPreviousContext("A", null, "e5");
    await mounted.flush();
    assert.deepEqual(result, { oldestEntryId: "e1", hasMore: false, previousMessageIndex: -1 });
    assert.deepEqual(env.texts(mounted.hook), ["1", "2", "3", "4", "5", "6"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});
