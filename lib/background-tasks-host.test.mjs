import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { BackgroundTasksHost, BackgroundTasksHostError } = await jiti.import("./background-tasks-host.ts");
const {
  BACKGROUND_TASKS_HOST_REQUEST_CHANNEL,
  BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL,
  BACKGROUND_TASKS_HOST_REQUEST_SCHEMA,
  BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA,
} = await jiti.import("./background-tasks-types.ts");

function fakeBus() {
  const handlers = new Map();
  return {
    on(channel, handler) {
      handlers.set(channel, handler);
      return () => handlers.delete(channel);
    },
    emit(channel, data) {
      handlers.get(channel)?.(data);
    },
    has(channel) {
      return handlers.has(channel);
    },
  };
}

function snapshot(overrides = {}) {
  return {
    id: "t1",
    name: "Build",
    command: "npm run build",
    status: "running",
    outputPath: "/tmp/t1.log",
    cwd: "/proj",
    startTime: 1000,
    bytesWritten: 5,
    isAgent: false,
    surviveReload: false,
    ...overrides,
  };
}

function taskView(overrides = {}, taskOverrides = {}) {
  return {
    task: snapshot(taskOverrides),
    kind: "shell",
    seen: false,
    canRerun: true,
    canReadResult: false,
    truncatedFields: [],
    ...overrides,
  };
}

const counts = {
  running: 1,
  completed: 2,
  failed: 0,
  killed: 0,
  unseenCompleted: 1,
  unseenFailed: 0,
  unseenKilled: 0,
  total: 3,
};

function createFakeService(bus, options = {}) {
  const state = {
    activationCounter: 1,
    activationId: "act-1",
    leaseCounter: 0,
    leases: new Map(),
    clientLeases: new Map(),
    requests: [],
    delayMs: options.delayMs ?? 0,
    ignoreOperations: false,
    nextLeaseError: null,
    alwaysLeaseError: null,
  };

  const emitLater = (frame) => {
    if (state.delayMs > 0) {
      setTimeout(() => bus.emit(BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL, frame), state.delayMs);
    } else {
      queueMicrotask(() => bus.emit(BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL, frame));
    }
  };
  const ok = (requestId, operation, result) => emitLater({
    schema_version: BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA,
    request_id: requestId,
    operation,
    ok: true,
    result,
  });
  const fail = (requestId, operation, code, message = `${code} failed`) => emitLater({
    schema_version: BACKGROUND_TASKS_HOST_RESPONSE_SCHEMA,
    request_id: requestId,
    operation,
    ok: false,
    error: { code, message },
  });

  const facts = () => ({
    activationId: state.activationId,
    sessionId: "session-1",
    revision: state.requests.length,
    observedAt: 1700000000000,
    counts,
  });

  const handle = (data) => {
    state.requests.push(data);
    if (!data || typeof data !== "object") return;
    const { request_id: requestId, operation, payload } = data;
    if (state.ignoreOperations && operation !== "subscribe") return;

    if (operation === "subscribe") {
      let leaseId = state.clientLeases.get(payload.clientId);
      if (!leaseId || !state.leases.has(leaseId)) {
        state.leaseCounter += 1;
        leaseId = `lease-${state.leaseCounter}`;
        state.clientLeases.set(payload.clientId, leaseId);
        state.leases.set(leaseId, { leaseId, activationId: state.activationId, highWater: 0 });
      }
      ok(requestId, operation, { leaseId, ...facts() });
      return;
    }

    if (state.alwaysLeaseError) {
      fail(requestId, operation, state.alwaysLeaseError.code, state.alwaysLeaseError.message);
      return;
    }
    if (state.nextLeaseError) {
      const { code, message } = state.nextLeaseError;
      state.nextLeaseError = null;
      fail(requestId, operation, code, message);
      return;
    }
    if (payload.activationId !== state.activationId) {
      fail(requestId, operation, "ACTIVATION_MISMATCH");
      return;
    }
    const lease = state.leases.get(payload.leaseId);
    if (!lease) {
      fail(requestId, operation, "LEASE_INVALID");
      return;
    }
    if (!Number.isSafeInteger(payload.sequence) || payload.sequence <= lease.highWater) {
      fail(requestId, operation, "CONFLICT");
      return;
    }
    lease.highWater = payload.sequence;

    switch (operation) {
      case "list":
        ok(requestId, operation, {
          ...facts(),
          tasks: [taskView({}, { id: "t1" }), taskView({}, { id: "t2", status: "completed" })],
          nextCursor: "next-cursor",
        });
        return;
      case "detail":
        ok(requestId, operation, { task: taskView({}, { id: payload.taskId }) });
        return;
      case "logs":
        ok(requestId, operation, {
          task: snapshot({ id: payload.taskId }),
          path: "/tmp/t1.log",
          text: "hello\n",
          tail: payload.tail ?? true,
          maxBytes: payload.maxBytes ?? 32768,
          bytesRead: 6,
          totalBytes: 6,
          windowStart: 0,
          windowEnd: 6,
          truncated: false,
          bytesWritten: 6,
        });
        return;
      case "stop":
        ok(requestId, operation, {
          task: snapshot({ id: payload.taskId, status: "completed", exitCode: 0 }),
          alreadyTerminal: false,
        });
        return;
      case "stop_all":
        ok(requestId, operation, {
          results: payload.taskIds.map((taskId) => ({ taskId, outcome: "stopped", status: "killed" })),
          stopped: payload.taskIds.length,
          alreadyTerminal: 0,
          notFound: 0,
          failed: 0,
        });
        return;
      case "rerun":
        ok(requestId, operation, {
          sourceTaskId: payload.taskId,
          task: snapshot({ id: "t2", status: "running" }),
        });
        return;
      case "result":
        ok(requestId, operation, {
          taskId: payload.taskId,
          kind: "delegate",
          state: "committed",
          delivery: "inline",
          answerBytes: 4,
          answerSha256: "sha",
          artifactPath: "/tmp/result.json",
          text: "done",
        });
        return;
      case "mark_seen":
        ok(requestId, operation, {
          results: payload.taskIds.map((taskId) => ({ taskId, outcome: "marked" })),
          revision: 9,
          counts: { ...counts, unseenCompleted: 0 },
        });
        return;
      default:
        fail(requestId, operation, "UNKNOWN_OPERATION");
    }
  };

  const unsubscribe = bus.on(BACKGROUND_TASKS_HOST_REQUEST_CHANNEL, handle);
  return {
    state,
    close() {
      unsubscribe();
    },
    bumpActivation() {
      state.activationCounter += 1;
      state.activationId = `act-${state.activationCounter}`;
      state.leases.clear();
      state.clientLeases.clear();
    },
    invalidateLeases() {
      state.leases.clear();
      state.clientLeases.clear();
    },
    failNextLease(code, message) {
      state.nextLeaseError = { code, message };
    },
    failNextLeaseWithRotation(code, message) {
      state.nextLeaseError = { code, message };
      state.activationCounter += 1;
      state.activationId = `act-${state.activationCounter}`;
      state.leases.clear();
      state.clientLeases.clear();
    },
    failEveryLease(code, message = `${code} failed`) {
      state.alwaysLeaseError = { code, message };
    },
    clearAlwaysFail() {
      state.alwaysLeaseError = null;
    },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("subscribes with a lease and sends strictly increasing sequences for every operation", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus);
  const host = new BackgroundTasksHost(bus, { clientId: "panel-client" });
  try {
    const list = await host.list("cursor-1", 10);
    assert.equal(list.tasks.length, 2);
    assert.equal(list.nextCursor, "next-cursor");

    const detail = await host.detail("t1");
    assert.equal(detail.task.task.id, "t1");
    assert.equal(detail.task.kind, "shell");

    const logs = await host.logs("t1", 1024, false);
    assert.equal(logs.text, "hello\n");
    assert.equal(logs.maxBytes, 1024);
    assert.equal(logs.tail, false);

    const stop = await host.stop("t1");
    assert.equal(stop.task.status, "completed");
    assert.equal(stop.alreadyTerminal, false);

    const stopAll = await host.stopAll(["t1", "t2"]);
    assert.equal(stopAll.stopped, 2);
    assert.deepEqual(stopAll.results.map((entry) => entry.taskId), ["t1", "t2"]);

    const rerun = await host.rerun("t1");
    assert.equal(rerun.sourceTaskId, "t1");
    assert.equal(rerun.task.id, "t2");

    const result = await host.result("t1");
    assert.equal(result.state, "committed");
    assert.equal(result.text, "done");

    const marked = await host.markSeen(["t1"]);
    assert.equal(marked.counts.unseenCompleted, 0);

    const requests = service.state.requests;
    assert.equal(requests.length, 9);
    assert.deepEqual(requests[0], {
      schema_version: BACKGROUND_TASKS_HOST_REQUEST_SCHEMA,
      request_id: requests[0].request_id,
      operation: "subscribe",
      payload: { clientId: "panel-client" },
    });
    const leased = requests.slice(1);
    assert.deepEqual(leased.map((frame) => frame.operation), [
      "list",
      "detail",
      "logs",
      "stop",
      "stop_all",
      "rerun",
      "result",
      "mark_seen",
    ]);
    assert.deepEqual(leased.map((frame) => frame.payload.sequence), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (const frame of leased) {
      assert.equal(frame.payload.leaseId, "lease-1");
      assert.equal(frame.payload.activationId, "act-1");
      assert.equal(frame.schema_version, BACKGROUND_TASKS_HOST_REQUEST_SCHEMA);
      assert.equal(new Set(requests.map((item) => item.request_id)).size, requests.length);
    }
    assert.equal(leased[0].payload.cursor, "cursor-1");
    assert.equal(leased[0].payload.limit, 10);
    assert.equal("cursor" in leased[1].payload, false);
    assert.equal("limit" in leased[1].payload, false);
    assert.equal(leased[2].payload.maxBytes, 1024);
    assert.equal(leased[2].payload.tail, false);
    assert.deepEqual(leased[4].payload.taskIds, ["t1", "t2"]);
    assert.deepEqual(leased[7].payload.taskIds, ["t1"]);
  } finally {
    host.dispose();
    service.close();
  }
});

test("resubscribes with the same client id and retries once after ACTIVATION_MISMATCH", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus);
  const host = new BackgroundTasksHost(bus, { clientId: "same-client" });
  try {
    await host.list();
    service.bumpActivation();
    const detail = await host.detail("t1");
    assert.equal(detail.task.task.id, "t1");

    const requests = service.state.requests;
    const subscribes = requests.filter((frame) => frame.operation === "subscribe");
    assert.equal(subscribes.length, 2);
    assert.equal(subscribes[0].payload.clientId, "same-client");
    assert.equal(subscribes[1].payload.clientId, "same-client");

    const details = requests.filter((frame) => frame.operation === "detail");
    assert.equal(details.length, 2);
    assert.equal(details[0].payload.activationId, "act-1");
    assert.equal(details[0].payload.sequence, 2);
    assert.equal(details[1].payload.activationId, "act-2");
    assert.equal(details[1].payload.sequence, 1, "a fresh lease starts its sequence at 1");
  } finally {
    host.dispose();
    service.close();
  }
});

test("resubscribes after LEASE_INVALID and CLOSED, and gives up after the single retry", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus);
  const host = new BackgroundTasksHost(bus, { clientId: "retry-client" });
  try {
    await host.list();
    service.invalidateLeases();
    const detail = await host.detail("t1");
    assert.equal(detail.task.task.id, "t1");

    service.failNextLeaseWithRotation("CLOSED", "activation closed during request");
    const logs = await host.logs("t1");
    assert.equal(logs.text, "hello\n");

    const subscribesBefore = service.state.requests.filter((frame) => frame.operation === "subscribe").length;
    const detailsBefore = service.state.requests.filter((frame) => frame.operation === "detail").length;
    service.failEveryLease("LEASE_INVALID", "still invalid");
    await assert.rejects(
      host.detail("t1"),
      (error) => error instanceof BackgroundTasksHostError && error.code === "LEASE_INVALID",
    );
    const subscribesAfter = service.state.requests.filter((frame) => frame.operation === "subscribe").length;
    const detailsAfter = service.state.requests.filter((frame) => frame.operation === "detail").length;
    assert.equal(detailsAfter - detailsBefore, 2, "the operation is retried once, then stops");
    assert.ok(subscribesAfter > subscribesBefore, "the retry subscribes with a fresh lease");
  } finally {
    host.dispose();
    service.close();
  }
});

test("bounds and compacts host error messages", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus);
  const host = new BackgroundTasksHost(bus, { clientId: "error-client" });
  try {
    service.failEveryLease("INVALID_REQUEST", `  too   many\nspaces ${"x".repeat(700)}`);
    await assert.rejects(
      host.detail("t1"),
      (error) => {
        assert.ok(error instanceof BackgroundTasksHostError);
        assert.equal(error.code, "INVALID_REQUEST");
        assert.ok(error.message.length <= 512);
        assert.doesNotMatch(error.message, /\s{2,}/);
        return true;
      },
    );
  } finally {
    host.dispose();
    service.close();
  }
});

test("a missing extension fails subscribe fast with UNAVAILABLE", async () => {
  const bus = fakeBus();
  const host = new BackgroundTasksHost(bus, { subscribeTimeoutMs: 20, operationTimeoutMs: 100 });
  try {
    await assert.rejects(
      host.list(),
      (error) => error instanceof BackgroundTasksHostError
        && error.code === "UNAVAILABLE"
        && /timed out/.test(error.message),
    );
  } finally {
    host.dispose();
  }
});

test("an unanswered operation times out with TIMEOUT", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus);
  service.state.ignoreOperations = true;
  const host = new BackgroundTasksHost(bus, { clientId: "timeout-client", subscribeTimeoutMs: 100, operationTimeoutMs: 20 });
  try {
    await assert.rejects(
      host.list(),
      (error) => error instanceof BackgroundTasksHostError
        && error.code === "TIMEOUT"
        && /timed out/.test(error.message),
    );
  } finally {
    host.dispose();
    service.close();
  }
});

test("dispose removes the listener, rejects pending requests and never throws", async () => {
  const bus = fakeBus();
  const service = createFakeService(bus, { delayMs: 80 });
  const host = new BackgroundTasksHost(bus, { clientId: "dispose-client" });
  try {
    const pending = host.list();
    await sleep(10);
    assert.equal(service.state.requests.length, 1);
    assert.doesNotThrow(() => host.dispose());
    await assert.rejects(
      pending,
      (error) => error instanceof BackgroundTasksHostError && error.code === "DISPOSED",
    );
    assert.doesNotThrow(() => host.dispose());
    assert.equal(bus.has(BACKGROUND_TASKS_HOST_RESPONSE_CHANNEL), false);
    const count = service.state.requests.length;
    await assert.rejects(
      host.list(),
      (error) => error instanceof BackgroundTasksHostError && error.code === "DISPOSED",
    );
    await sleep(10);
    assert.equal(service.state.requests.length, count, "no request is emitted after dispose");
  } finally {
    service.close();
  }
});
