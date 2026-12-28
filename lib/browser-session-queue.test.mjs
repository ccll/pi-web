import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const { BrowserSessionQueue } = await createJiti(import.meta.url).import("./browser-session-queue.ts");

test("different sessions run concurrently while one session stays ordered", async () => {
  const queue = new BrowserSessionQueue();
  const events = [];
  let releaseFirst;
  const gate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const first = queue.run("session-a", async () => {
    events.push("a1-start");
    await gate;
    events.push("a1-end");
  });
  const other = queue.run("session-b", async () => {
    events.push("b-start");
    events.push("b-end");
  });
  const next = queue.run("session-a", async () => {
    events.push("a2-start");
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(events, ["a1-start", "b-start", "b-end"], "session-b runs while session-a is busy");
  releaseFirst();
  await Promise.all([first, other, next]);
  assert.deepEqual(events, ["a1-start", "b-start", "b-end", "a1-end", "a2-start"]);
});

test("a failed command does not block the next command of that session", async () => {
  const queue = new BrowserSessionQueue();
  const events = [];
  const failed = queue.run("session-a", async () => {
    events.push("first");
    throw new Error("boom");
  });
  await assert.rejects(failed, /boom/);
  await queue.run("session-a", async () => {
    events.push("second");
  });
  assert.deepEqual(events, ["first", "second"]);
});
