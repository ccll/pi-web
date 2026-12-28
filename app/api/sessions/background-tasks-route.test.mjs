import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
});
const { GET, POST } = await jiti.import("./[id]/background-tasks/route.ts");
const { BackgroundTasksHostError } = await jiti.import("@/lib/background-tasks-host.ts");

const counts = {
  running: 1,
  completed: 0,
  failed: 0,
  killed: 0,
  unseenCompleted: 0,
  unseenFailed: 0,
  unseenKilled: 0,
  total: 1,
};

function taskView(id = "t1") {
  return {
    task: {
      id,
      command: "sleep 1",
      status: "running",
      outputPath: "/tmp/t1.log",
      cwd: "/repo",
      startTime: 1000,
      bytesWritten: 0,
      isAgent: false,
      surviveReload: false,
    },
    kind: "shell",
    seen: false,
    canRerun: true,
    canReadResult: false,
    truncatedFields: [],
  };
}

function installLiveSession(t, id, host) {
  const previous = globalThis.__piSessions;
  globalThis.__piSessions = new Map([[id, { isAlive: () => true, backgroundTasksHost: host }]]);
  t.after(() => {
    globalThis.__piSessions = previous;
  });
}

function fakeHost(overrides = {}) {
  const calls = [];
  const host = {
    list(cursor, limit) {
      calls.push(["list", cursor, limit]);
      return Promise.resolve({
        activationId: "act-1",
        sessionId: "session-1",
        revision: 1,
        observedAt: 1,
        counts,
        tasks: [taskView()],
        nextCursor: null,
      });
    },
    detail(taskId) {
      calls.push(["detail", taskId]);
      return Promise.resolve({ task: taskView(taskId) });
    },
    logs(taskId, maxBytes, tail) {
      calls.push(["logs", taskId, maxBytes, tail]);
      return Promise.resolve({
        task: taskView(taskId).task,
        path: "/tmp/t1.log",
        text: "output\n",
        tail: tail ?? true,
        maxBytes: maxBytes ?? 32768,
        bytesRead: 7,
        totalBytes: 7,
        windowStart: 0,
        windowEnd: 7,
        truncated: false,
        bytesWritten: 7,
      });
    },
    stop(taskId) {
      calls.push(["stop", taskId]);
      return Promise.resolve({ task: taskView(taskId).task, alreadyTerminal: false });
    },
    stopAll(taskIds) {
      calls.push(["stop_all", taskIds]);
      return Promise.resolve({
        results: taskIds.map((taskId) => ({ taskId, outcome: "stopped" })),
        stopped: taskIds.length,
        alreadyTerminal: 0,
        notFound: 0,
        failed: 0,
      });
    },
    rerun(taskId) {
      calls.push(["rerun", taskId]);
      return Promise.resolve({ sourceTaskId: taskId, task: taskView("t2").task });
    },
    result(taskId) {
      calls.push(["result", taskId]);
      return Promise.resolve({
        taskId,
        kind: "delegate",
        state: "committed",
        delivery: "inline",
        answerBytes: 2,
        answerSha256: "sha",
        artifactPath: "/tmp/result",
        text: "ok",
      });
    },
    markSeen(taskIds) {
      calls.push(["mark_seen", taskIds]);
      return Promise.resolve({
        results: taskIds.map((taskId) => ({ taskId, outcome: "marked" })),
        revision: 2,
        counts,
      });
    },
    ...overrides,
  };
  return { host, calls };
}

async function get(id, query = "") {
  return GET(new Request(`http://localhost/api/sessions/${id}/background-tasks${query}`), {
    params: Promise.resolve({ id }),
  });
}

async function post(id, body) {
  return POST(new Request(`http://localhost/api/sessions/${id}/background-tasks`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), { params: Promise.resolve({ id }) });
}

test("a missing live session or host answers available false", async (t) => {
  const previous = globalThis.__piSessions;
  globalThis.__piSessions = new Map();
  t.after(() => { globalThis.__piSessions = previous; });

  for (const response of [await get("missing"), await post("missing", { action: "stop_all", taskIds: ["t1"] })]) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { available: false });
  }

  globalThis.__piSessions.set("no-host", { isAlive: () => true });
  const response = await get("no-host");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { available: false });
});

test("GET list, detail, logs and result clamp bounds and return host results directly", async (t) => {
  const { host, calls } = fakeHost();
  installLiveSession(t, "s1", host);

  let response = await get("s1", "?cursor=c1&limit=999");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).tasks[0].task.id, "t1");
  assert.deepEqual(calls.at(-1), ["list", "c1", 50]);

  response = await get("s1", "?limit=0");
  await response.json();
  assert.deepEqual(calls.at(-1), ["list", undefined, 1]);

  response = await get("s1", "?limit=nope");
  await response.json();
  assert.deepEqual(calls.at(-1), ["list", undefined, undefined]);

  response = await get("s1", "?view=detail&taskId=t1");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).task.task.id, "t1");
  assert.deepEqual(calls.at(-1), ["detail", "t1"]);

  response = await get("s1", "?view=logs&taskId=t1&maxBytes=999999&tail=false");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "output\n");
  assert.deepEqual(calls.at(-1), ["logs", "t1", 65536, false]);

  response = await get("s1", "?view=logs&taskId=t1&maxBytes=0");
  await response.json();
  assert.deepEqual(calls.at(-1), ["logs", "t1", 1, undefined]);

  response = await get("s1", "?view=result&taskId=t1");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).text, "ok");
  assert.deepEqual(calls.at(-1), ["result", "t1"]);
});

test("GET and POST reject malformed views, bodies and ids", async (t) => {
  const { host } = fakeHost();
  installLiveSession(t, "s1", host);

  for (const [query, status] of [
    ["?view=other", 400],
    ["?view=detail", 400],
    ["?view=logs", 400],
    ["?view=result", 400],
  ]) {
    const response = await get("s1", query);
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, "INVALID_REQUEST");
  }

  assert.equal((await post("s1", "{not json")).status, 400);
  assert.equal((await post("s1", [])).status, 400);
  assert.equal((await post("s1", {})).status, 400);
  assert.equal((await post("s1", { action: "nope" })).status, 400);
  assert.equal((await post("s1", { action: "stop" })).status, 400);
  assert.equal((await post("s1", { action: "stop", taskId: "" })).status, 400);
  assert.equal((await post("s1", { action: "stop_all", taskIds: [] })).status, 400);
  assert.equal((await post("s1", { action: "stop_all", taskIds: ["t1", 2] })).status, 400);
  assert.equal((await post("s1", { action: "mark_seen", taskIds: "t1" })).status, 400);
});

test("POST stop, stop_all, rerun and mark_seen call the host", async (t) => {
  const { host, calls } = fakeHost();
  installLiveSession(t, "s1", host);

  let response = await post("s1", { action: "stop", taskId: "t1" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).alreadyTerminal, false);
  assert.deepEqual(calls.at(-1), ["stop", "t1"]);

  response = await post("s1", { action: "stop_all", taskIds: ["t1", "t2"] });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).stopped, 2);
  assert.deepEqual(calls.at(-1), ["stop_all", ["t1", "t2"]]);

  response = await post("s1", { action: "rerun", taskId: "t1" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).task.id, "t2");
  assert.deepEqual(calls.at(-1), ["rerun", "t1"]);

  response = await post("s1", { action: "mark_seen", taskIds: ["t1"] });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).counts.total, 1);
  assert.deepEqual(calls.at(-1), ["mark_seen", ["t1"]]);
});

test("host errors map to sensible HTTP statuses and keep their code", async (t) => {
  const cases = [
    ["INVALID_REQUEST", 400],
    ["NOT_RERUNNABLE", 400],
    ["NO_RESULT", 400],
    ["LOG_UNAVAILABLE", 400],
    ["RESULT_INVALID", 400],
    ["NOT_FOUND", 404],
    ["UNAVAILABLE", 503],
    ["CLOSED", 503],
    ["BUSY", 503],
    ["LEASE_INVALID", 503],
    ["TIMEOUT", 503],
    ["OPERATION_FAILED", 500],
  ];
  for (const [code, status] of cases) {
    const { host } = fakeHost({
      list() {
        return Promise.reject(new BackgroundTasksHostError(code, `failed ${code}`));
      },
    });
    installLiveSession(t, `s-${code}`, host);
    const response = await get(`s-${code}`);
    assert.equal(response.status, status, code);
    assert.deepEqual(await response.json(), { error: `failed ${code}`, code });
  }

  const { host } = fakeHost({
    detail() {
      return Promise.reject(new Error("boom"));
    },
  });
  installLiveSession(t, "s-generic", host);
  const response = await get("s-generic", "?view=detail&taskId=t1");
  assert.equal(response.status, 500);
  assert.equal((await response.json()).code, "INTERNAL_ERROR");
});
