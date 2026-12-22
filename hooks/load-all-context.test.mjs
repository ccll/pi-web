import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createJiti } from "jiti";

// Loading all earlier history for a jump to the top: the pages walk newest to
// oldest, apply together oldest-first, and leave the window untouched on a
// failed or aborted read.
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

function setup() {
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sources = [];
  const entries = Array.from({ length: 8 }, (_, index) => {
    const id = `e${index + 1}`;
    return [id, index % 2 === 0 ? user(String(index + 1)) : assistant(String(index + 1))];
  });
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
      const tail = Number(url.searchParams.get("tail"));
      contextRequests.push({ before, tail, leafId: url.searchParams.get("leafId") });
      if (server.holdOnBefore === before) {
        await new Promise((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      if (server.failOnBefore === before) {
        return new Response("failed", { status: 500 });
      }
      // Two entries per page, whatever tail asks for, to exercise several pages.
      const end = entries.findIndex(([id]) => id === before);
      const start = Math.max(0, end - 2);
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

test("loadAllContext walks every page with tail 1000 and prepends oldest-first in one update", async () => {
  const env = setup();
  let mounted;
  try {
    mounted = await env.mount();
    assert.deepEqual(env.texts(mounted.hook), ["7", "8"]);
    assert.equal(mounted.hook.result.historyCursor, "e7");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);

    const result = await mounted.hook.result.loadAllContext("A", null, "e7");
    await mounted.flush();
    assert.deepEqual(result, { oldestEntryId: "e1", hasMore: false });
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e7", "e5", "e3"]);
    assert.ok(env.server.contextRequests.every((request) => request.tail === 1000));
    assert.deepEqual(env.texts(mounted.hook), ["1", "2", "3", "4", "5", "6", "7", "8"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"]);
    assert.equal(mounted.hook.result.historyCursor, "e1");
    assert.equal(mounted.hook.result.hasEarlierMessages, false);
    assert.equal(mounted.hook.result.earlierTurnCount, 0);
    assert.equal(mounted.hook.result.data.context.oldestEntryId, "e1");
    assert.equal(mounted.hook.result.data.context.hasMore, false);
    assert.equal(mounted.hook.result.data.context.turnsBefore, 0);
    assert.deepEqual(mounted.hook.result.data.context.entryIds, ["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"]);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadAllContext applies nothing when a later page fails", async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => { console.error = originalError; });
  const env = setup();
  let mounted;
  try {
    mounted = await env.mount();
    env.server.failOnBefore = "e5";
    const result = await mounted.hook.result.loadAllContext("A", null, "e7");
    await mounted.flush();
    assert.equal(result, undefined);
    assert.deepEqual(env.texts(mounted.hook), ["7", "8"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e7", "e8"]);
    assert.equal(mounted.hook.result.historyCursor, "e7");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);
    assert.equal(mounted.hook.result.earlierTurnCount, 6);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e7", "e8"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});

test("loadAllContext applies nothing when aborted after a page landed", async () => {
  const env = setup();
  let mounted;
  try {
    mounted = await env.mount();
    env.server.holdOnBefore = "e5";
    const controller = new AbortController();
    const loading = mounted.hook.result.loadAllContext("A", null, "e7", { signal: controller.signal });
    for (let index = 0; index < 10 && env.server.contextRequests.length < 2; index++) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(env.server.contextRequests.map((request) => request.before), ["e7", "e5"]);
    controller.abort();
    assert.equal(await loading, undefined);
    await mounted.flush();
    assert.deepEqual(env.texts(mounted.hook), ["7", "8"]);
    assert.deepEqual(mounted.hook.result.entryIds, ["e7", "e8"]);
    assert.equal(mounted.hook.result.historyCursor, "e7");
    assert.equal(mounted.hook.result.hasEarlierMessages, true);
    assert.equal(mounted.hook.result.earlierTurnCount, 6);
    assert.deepEqual(getSessionViewSnapshot("A")?.loadedEntryIds, ["e7", "e8"]);
  } finally {
    mounted?.hook.unmount();
    env.cleanup();
  }
});
