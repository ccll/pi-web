import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  formatBytes,
  formatCompactNumber,
  formatDuration,
  fusionFailureMessage,
  getBackgroundTasksBadge,
  isBackgroundTasksSlashCommand,
  sortTaskViewsForUi,
  sortTasksForUi,
  taskDisplayName,
  taskRuntimeMs,
} = await jiti.import("./background-tasks-types.ts");

function task(id, status, startTime, endTime) {
  return { id, status, startTime, ...(endTime === undefined ? {} : { endTime }) };
}

test("sorts running first, then failed, killed and completed, newest first in each rank", () => {
  const tasks = [
    task("done-old", "completed", 100, 500),
    task("failed-old", "failed", 200, 400),
    task("running-old", "running", 100),
    task("done-new", "completed", 300, 800),
    task("killed", "killed", 400, 900),
    task("failed-new", "failed", 500, 1000),
    task("running-new", "running", 700),
  ];
  assert.deepEqual(
    sortTasksForUi(tasks).map((item) => item.id),
    ["running-new", "running-old", "failed-new", "failed-old", "killed", "done-new", "done-old"],
  );
  assert.deepEqual(
    sortTaskViewsForUi(tasks.map((item) => ({ task: item, kind: "shell", seen: false, canRerun: true, canReadResult: false, truncatedFields: [] })))
      .map((view) => view.task.id),
    ["running-new", "running-old", "failed-new", "failed-old", "killed", "done-new", "done-old"],
  );
});

test("display names follow the extension TUI's name, description, command fallback", () => {
  assert.equal(taskDisplayName({ id: "t1", name: '  "  build   app "  ', command: "echo hi" }), "build app");
  assert.equal(taskDisplayName({ id: "t1", description: "Run tests", command: "echo hi" }), "Run tests");
  assert.equal(taskDisplayName({ id: "t1", command: "npm run build -- --watch" }), "npm run build");
  assert.equal(taskDisplayName({ id: "t1", command: "pnpm test" }), "pnpm test");
  assert.equal(taskDisplayName({ id: "t1", command: "one two three four five six seven" }), "one two three four five");
  assert.equal(taskDisplayName({ id: "t1", command: "echo hi" }), "echo hi");
  assert.equal(taskDisplayName({ id: "t1", command: "" }), "t1");
  assert.equal(taskDisplayName({}), "Background task");
});

test("formats durations, byte sizes and compact numbers", () => {
  assert.equal(formatDuration(0), "0ms");
  assert.equal(formatDuration(999), "999ms");
  assert.equal(formatDuration(1000), "1s");
  assert.equal(formatDuration(65_000), "1m5s");
  assert.equal(formatDuration(3_600_000), "1h");
  assert.equal(formatDuration(3_720_000), "1h2m");
  assert.equal(formatDuration(-5), "0ms");
  assert.equal(formatBytes(0), "0B");
  assert.equal(formatBytes(512), "512B");
  assert.equal(formatBytes(1536), "1.5KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.0MB");
  assert.equal(formatCompactNumber(999), "999");
  assert.equal(formatCompactNumber(1500), "1.5k");
  assert.equal(formatCompactNumber(15_000), "15k");
  assert.equal(formatCompactNumber(2_500_000), "2.5M");
  assert.equal(taskRuntimeMs({ startTime: 1000, endTime: 3500 }, 9999), 2500);
  assert.equal(taskRuntimeMs({ startTime: 1000 }, 4000), 3000);
});

test("the badge counts running tasks while any run, otherwise all tasks, like Agents", () => {
  assert.equal(getBackgroundTasksBadge({ running: 0, total: 0 }), null);
  assert.deepEqual(getBackgroundTasksBadge({ running: 2, total: 5 }), { count: 2, running: true });
  assert.deepEqual(getBackgroundTasksBadge({ running: 0, total: 5 }), { count: 5, running: false });
});

test("intercepts only exact /tasks or /bg-tasks with an extension background-task command", () => {
  const commands = [
    { name: "tasks", description: "Open the Claude-like background task manager UI", source: "extension" },
    { name: "bg-tasks", description: "Open the background task manager UI", source: "extension" },
    { name: "other", description: "Background task unrelated", source: "extension" },
  ];
  assert.equal(isBackgroundTasksSlashCommand("/tasks", commands), true);
  assert.equal(isBackgroundTasksSlashCommand("  /bg-tasks  ", commands), true);
  assert.equal(isBackgroundTasksSlashCommand("/tasks t1", commands), false);
  assert.equal(isBackgroundTasksSlashCommand("/bg-tasks --all", commands), false);
  assert.equal(isBackgroundTasksSlashCommand("/other", commands), false);
  assert.equal(isBackgroundTasksSlashCommand("/tasks", [{ name: "tasks", description: "Open the UI", source: "extension" }]), false);
  assert.equal(isBackgroundTasksSlashCommand("/tasks", [{ name: "tasks", description: "Background task manager", source: "prompt" }]), false);
  assert.equal(isBackgroundTasksSlashCommand("/tasks", [{ name: "tasks", description: "Background task manager" }]), false);
  assert.equal(isBackgroundTasksSlashCommand("tasks", commands), false);
  assert.equal(isBackgroundTasksSlashCommand("  ", commands), false);
});

test("describes a fusion failure for the result section", () => {
  assert.equal(
    fusionFailureMessage({ failure: { message: { inline_message: "merge failed" } } }),
    "merge failed",
  );
  assert.equal(fusionFailureMessage({ failure: { code: "budget_exhausted" } }), "budget_exhausted");
  assert.equal(fusionFailureMessage({ summary_unavailable_reason: "no_durable_summary" }), "no_durable_summary");
  assert.equal(fusionFailureMessage(undefined), undefined);
});
