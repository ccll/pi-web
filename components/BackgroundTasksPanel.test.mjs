import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { BackgroundTasksPanelView } = await jiti.import("./BackgroundTasksPanel.tsx");

const NOW = 1_700_000_010_000;

function snapshot(overrides = {}) {
  return {
    id: "task-1",
    name: "Build",
    command: "npm run build",
    status: "running",
    outputPath: "/tmp/task-1.log",
    cwd: "/repo",
    startTime: NOW - 5_000,
    bytesWritten: 2048,
    isAgent: false,
    surviveReload: false,
    ...overrides,
  };
}

function view(overrides = {}, taskOverrides = {}) {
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
  failed: 1,
  killed: 1,
  unseenCompleted: 1,
  unseenFailed: 0,
  unseenKilled: 0,
  total: 5,
};

function fixture(overrides = {}) {
  return {
    availability: "available",
    tasks: [
      view({}, { id: "task-run", status: "running", name: "Build", bytesWritten: 2048 }),
      view({ seen: false }, { id: "task-done", status: "completed", name: "Tests", startTime: NOW - 9_000, endTime: NOW - 7_000, bytesWritten: 512, exitCode: 0 }),
      view({ seen: true, kind: "delegate" }, { id: "task-fail", status: "failed", name: "Review", startTime: NOW - 20_000, endTime: NOW - 12_000, bytesWritten: 100, exitCode: 2, error: "boom" }),
      view({ seen: true }, { id: "task-kill", status: "killed", name: "Dev server", startTime: NOW - 30_000, endTime: NOW - 25_000, bytesWritten: 0 }),
    ],
    counts,
    nextCursor: "cursor-2",
    loadingOlder: false,
    listError: null,
    selectedTaskId: null,
    selected: null,
    detailError: null,
    logs: null,
    logsState: "idle",
    logsError: null,
    follow: true,
    result: null,
    resultState: "idle",
    resultError: null,
    actionMessage: null,
    actionError: null,
    actionBusy: false,
    confirm: null,
    onRefresh() {},
    onRetry() {},
    onLoadOlder() {},
    onOpenTask() {},
    onBack() {},
    onStop() {},
    onStopAll() {},
    onRerun() {},
    onCopyOutputPath() {},
    onLoadResult() {},
    onConfirm() {},
    onCancelConfirm() {},
    onResumeFollow() {},
    now: NOW,
    ...overrides,
  };
}

function render(props) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(BackgroundTasksPanelView, props),
    ),
  );
}

test("lists tasks sorted running, failed, killed, completed, with counts, unread dots, facts and header actions", () => {
  const html = render(fixture());
  assert.match(html, /<h2 class="bg-tasks-title">Background tasks<\/h2>/);
  assert.match(html, /><b>1<\/b> running/);
  assert.match(html, /><b>2<\/b> done/);
  assert.match(html, /><b>1<\/b> failed/);
  assert.match(html, /><b>1<\/b> stopped/);
  assert.match(html, /><b>1<\/b> unread/);
  assert.match(html, /class="bg-tasks-btn is-danger"[^>]*aria-label="Stop all"/);
  assert.match(html, /data-bgtasks-action="refresh"/);
  assert.match(html, /aria-label="Refresh"/);
  assert.match(html, /aria-label="Stop all"/);
  assert.match(html, /aria-label="Load older"/);
  assert.match(html, /<svg[^>]*>/);

  const order = [...html.matchAll(/data-task-id="([^"]+)"/g)].map(([, id]) => id);
  assert.deepEqual(order, ["task-run", "task-fail", "task-kill", "task-done"]);

  const rows = html.split('<li class="bg-tasks-row-item">').slice(1);
  const runningRow = rows.find((row) => row.includes('data-task-id="task-run"'));
  const doneRow = rows.find((row) => row.includes('data-task-id="task-done"'));
  const failedRow = rows.find((row) => row.includes('data-task-id="task-fail"'));
  assert.ok(runningRow && doneRow && failedRow);
  assert.doesNotMatch(runningRow, /is-unseen/);
  assert.match(doneRow, /bg-tasks-unread is-unseen/);
  assert.doesNotMatch(failedRow, /is-unseen/);
  assert.match(runningRow, /bg-tasks-kind">shell</);
  assert.match(runningRow, />Build</);
  assert.match(runningRow, />task-run</);
  assert.match(runningRow, />running</);
  assert.match(runningRow, />5s</);
  assert.match(runningRow, />2.0KB</);
  assert.match(doneRow, />done</);
  assert.match(doneRow, />exit 0</);
  assert.match(failedRow, /is-failed">failed</);
  assert.match(failedRow, />exit 2</);
  assert.match(html, /bg-tasks-kind">delegate</);

  assert.match(render(fixture({ nextCursor: null })), /^(?!.*aria-label="Load older").*$/s);
  assert.match(render(fixture({ loadingOlder: true })), /aria-label="Loading older…"/);
  const stopAllConfirm = render(fixture({ confirm: { kind: "stopAll", count: 3 } }));
  assert.match(stopAllConfirm, /role="alertdialog"/);
  assert.match(stopAllConfirm, /aria-modal="true"/);
  assert.match(stopAllConfirm, /Stop all 3 running background tasks\?/);
  assert.match(stopAllConfirm, />Cancel</);
  assert.match(stopAllConfirm, /class="bg-tasks-confirm-btn is-danger"[^>]*>Stop all</);
});

test("destructive actions use danger styling and require confirmation", () => {
  const list = render(fixture());
  assert.match(list, /class="bg-tasks-btn is-danger"[^>]*aria-label="Stop all"/);

  const stopConfirm = render(fixture({
    selectedTaskId: "task-running",
    selected: view({}, { id: "task-running", status: "running", name: "Build" }),
    confirm: { kind: "stop", taskId: "task-running", name: "Build" },
  }));
  assert.match(stopConfirm, /role="alertdialog"/);
  assert.match(stopConfirm, /data-bgtasks-confirm="stop"/);
  assert.match(stopConfirm, /Stop Build\?/);
  assert.match(stopConfirm, /class="bg-tasks-btn is-danger"[^>]*aria-label="Stop"/);
  assert.match(stopConfirm, /class="bg-tasks-confirm-btn is-danger"[^>]*>Stop</);

  const running = render(fixture({
    selectedTaskId: "task-running",
    selected: view({}, { id: "task-running", status: "running", name: "Build" }),
  }));
  assert.doesNotMatch(running, /stopAllArmed|Confirm stop all/);
});

test("shows the empty state and retryable error banners", () => {
  const empty = render(fixture({ tasks: [], counts: { running: 0, completed: 0, failed: 0, killed: 0, unseenCompleted: 0, unseenFailed: 0, unseenKilled: 0, total: 0 } }));
  assert.match(empty, /No background tasks in this session\./);
  assert.doesNotMatch(empty, /data-task-id/);

  const withError = render(fixture({ listError: "offline" }));
  assert.match(withError, /Could not load background tasks: offline/);
  assert.match(withError, /role="alert"/);
  assert.match(withError, /aria-label="Retry"/);
});

test("the unavailable state is calm and offers Retry without normal controls", () => {
  const html = render(fixture({ availability: "unavailable" }));
  assert.match(html, /Background tasks are not available in this session\./);
  assert.match(html, /role="status"/);
  assert.match(html, /aria-label="Retry"/);
  assert.match(html, /data-bgtasks-action="retry"/);
  assert.doesNotMatch(html, /aria-label="Refresh"/);
  assert.doesNotMatch(html, /aria-label="Stop all"/);
});

test("renders the detail identity, actions, facts and output tail", () => {
  const selected = view(
    { seen: true, canRerun: true, canReadResult: false },
    {
      id: "task-detail",
      name: "Long task",
      status: "completed",
      exitCode: 3,
      signal: "SIGTERM",
      pid: 4242,
      startTime: NOW - 10_000,
      endTime: NOW - 4_000,
      outputPath: "/tmp/long.log",
      cwd: "/work/project",
      description: "A longer description",
      command: "node ./long.js --flag",
      error: "failed somewhere",
      model: "provider/model",
      contextUsage: { tokens: 4200, contextWindow: 100_000, percent: 4.2 },
      tokenUsage: { input: 1000, output: 500, cacheRead: 200, cacheWrite: 100, totalTokens: 1800 },
      toolUsage: { total: 4, failed: 1, byName: { bash: 2 } },
    },
  );
  const html = render(fixture({
    selectedTaskId: "task-detail",
    selected,
    logsState: "ready",
    logs: {
      task: snapshot({ id: "task-detail", status: "completed", bytesWritten: 100 }),
      path: "/tmp/long.log",
      text: "hello from task",
      tail: true,
      maxBytes: 65536,
      bytesRead: 12,
      totalBytes: 100,
      windowStart: 0,
      windowEnd: 12,
      truncated: true,
      bytesWritten: 100,
    },
    actionMessage: "Stopped Long task.",
  }));

  assert.match(html, /aria-label="Back"/);
  assert.match(html, /data-bgtasks-action="back"/);
  assert.match(html, />Long task</);
  assert.match(html, />task-detail</);
  assert.match(html, /bg-tasks-kind">shell</);
  assert.match(html, />done</);
  assert.match(html, /aria-label="Copy output path"/);
  assert.match(html, /aria-label="Rerun"/);
  assert.doesNotMatch(html, /aria-label="Stop"/, "completed tasks do not show Stop");
  assert.doesNotMatch(html, /aria-label="Load result"/);
  assert.doesNotMatch(html, /data-bgtasks-running-dots/);

  assert.match(html, /Runtime/);
  assert.match(html, />6s</);
  assert.match(html, /Started/);
  assert.match(html, /Ended/);
  assert.match(html, /Exit/);
  assert.match(html, />3</);
  assert.match(html, /Signal/);
  assert.match(html, />SIGTERM</);
  assert.match(html, /PID/);
  assert.match(html, />4242</);
  assert.match(html, /\/tmp\/long\.log/);
  assert.match(html, /\/work\/project/);
  assert.match(html, /A longer description/);
  assert.match(html, /node \.\/long\.js --flag/);
  assert.match(html, /failed somewhere/);
  assert.match(html, /provider\/model/);
  assert.match(html, /4\.2% of 100k \(4\.2k tokens\)/);
  assert.match(html, /in 1\.0k · out 500 · cache 300 · total 1\.8k/);
  assert.match(html, /4 total \(1 failed\)/);

  assert.match(html, /Output tail/);
  assert.match(html, /<pre class="bg-tasks-output-pre"/);
  assert.match(html, /title="node \.\/long\.js --flag"/);
  assert.match(html, /hello from task/);
  assert.match(html, /bytes 0–12 of 100/);
  assert.match(html, /Stopped Long task\./);
});

test("running detail shows Stop, calm no-output and Follow when paused", () => {
  const selected = view({ canRerun: false, canReadResult: false }, { id: "task-running", status: "running" });
  const html = render(fixture({
    selectedTaskId: "task-running",
    selected,
    logsState: "unavailable",
    follow: false,
    actionBusy: true,
  }));
  assert.match(html, /aria-label="Stop"/);
  assert.match(html, /class="bg-tasks-btn is-danger"[^>]*aria-label="Stop"[^>]*disabled/);
  assert.match(html, /No output yet\./);
  assert.doesNotMatch(html, /bg-tasks-output-error/);
  assert.match(html, /aria-label="Follow"/);
  assert.doesNotMatch(html, /aria-label="Rerun"/);
  assert.match(html, /data-bgtasks-running-dots/);
  assert.match(html, /<span class="bg-tasks-running-dot is-1">\.<\/span>/);
  assert.match(html, /<span class="bg-tasks-running-dot is-2">\.<\/span>/);
  assert.match(html, /<span class="bg-tasks-running-dot is-3">\.<\/span>/);
});

test("terminal detail without an output file shows the calm not-found message", () => {
  const selected = view({}, { id: "task-terminal", status: "failed" });
  const html = render(fixture({
    selectedTaskId: "task-terminal",
    selected,
    logsState: "unavailable",
  }));
  assert.match(html, /Output file not found\./);
  assert.doesNotMatch(html, /bg-tasks-output-error/);
});

test("delegate and fusion results render running, inline, artifact, failed and cancelled states", () => {
  const selected = view(
    { canReadResult: true, canRerun: false, kind: "delegate" },
    { id: "task-result", status: "completed", name: "Delegate" },
  );
  const base = {
    selectedTaskId: "task-result",
    selected,
    logsState: "idle",
  };

  const running = render(fixture({
    ...base,
    resultState: "ready",
    result: { taskId: "task-result", kind: "delegate", state: "running", delivery: "none" },
  }));
  assert.match(running, /aria-label="Load result"/);
  assert.match(running, />Result</);
  assert.match(running, /The result is not ready while the task is running\./);

  const inline = render(fixture({
    ...base,
    resultState: "ready",
    result: {
      taskId: "task-result",
      kind: "delegate",
      state: "committed",
      delivery: "inline",
      answerBytes: 4,
      answerSha256: "sha",
      artifactPath: "/tmp/result.json",
      text: "verified answer",
    },
  }));
  assert.match(inline, /verified answer/);
  assert.match(inline, /bg-tasks-result-text/);

  const artifact = render(fixture({
    ...base,
    resultState: "ready",
    result: {
      taskId: "task-result",
      kind: "fusion",
      state: "committed",
      delivery: "artifact",
      answerBytes: 1000,
      answerSha256: "sha",
      artifactPath: "/tmp/merged.md",
    },
  }));
  assert.match(artifact, />Artifact</);
  assert.match(artifact, /\/tmp\/merged\.md/);

  const failed = render(fixture({
    ...base,
    resultState: "ready",
    result: {
      taskId: "task-result",
      kind: "delegate",
      state: "failed",
      delivery: "none",
      errorCode: "child_result_invalid",
      message: "child failed",
    },
  }));
  assert.match(failed, /No answer was produced\./);
  assert.match(failed, /Error code: child_result_invalid/);
  assert.match(failed, /child failed/);

  const fusionFailed = render(fixture({
    ...base,
    selected: view(
      { canReadResult: true, canRerun: false, kind: "fusion" },
      { id: "task-result", status: "failed", name: "Fusion" },
    ),
    resultState: "ready",
    result: {
      taskId: "task-result",
      kind: "fusion",
      state: "failed",
      delivery: "none",
      fusionFailure: {
        schema_version: "v1",
        summary_status: "verified",
        terminal_state: "failed",
        failure: { code: "budget_exhausted", message: { inline_message: "budget ran out" } },
      },
    },
  }));
  assert.match(fusionFailed, /budget ran out/);

  const cancelled = render(fixture({
    ...base,
    resultState: "ready",
    result: {
      taskId: "task-result",
      kind: "fusion",
      state: "cancelled",
      delivery: "none",
    },
  }));
  assert.match(cancelled, /The result was cancelled\./);
});

test("the panel stylesheet uses theme tokens and is imported by the layout", () => {
  const css = readFileSync(new URL("../app/background-tasks.css", import.meta.url), "utf8");
  assert.match(css, /\.bg-tasks-panel/);
  assert.match(css, /var\(--bg-panel\)/);
  assert.match(css, /var\(--border\)/);
  assert.match(css, /var\(--text-muted\)/);
  assert.match(css, /var\(--accent\)/);
  assert.match(css, /var\(--success\)/);
  assert.match(css, /var\(--danger\)/);
  assert.match(css, /var\(--warning\)/);
  assert.match(css, /var\(--font-mono\)/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(css, /\.bg-tasks-detail\s*\{[^}]*overflow:\s*hidden/s);
  assert.doesNotMatch(css, /\.bg-tasks-detail\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.bg-tasks-facts\s*\{[^}]*display:\s*grid/s);
  assert.match(css, /\.bg-tasks-output\s*\{[^}]*min-height:\s*0/s);
  assert.match(css, /\.bg-tasks-output-pre\s*\{[^}]*flex:\s*1 1 0%/s);
  assert.match(css, /@keyframes bg-tasks-dot-one\s*\{\s*0%, 24\.99% \{ opacity: 0; \}\s*25%, 100% \{ opacity: 1; \}\s*\}/s);
  assert.match(css, /@keyframes bg-tasks-dot-two\s*\{\s*0%, 49\.99% \{ opacity: 0; \}\s*50%, 100% \{ opacity: 1; \}\s*\}/s);
  assert.match(css, /@keyframes bg-tasks-dot-three\s*\{\s*0%, 74\.99% \{ opacity: 0; \}\s*75%, 100% \{ opacity: 1; \}\s*\}/s);
  assert.match(css, /\.bg-tasks-running-dot\.is-1\s*\{\s*animation: bg-tasks-dot-one 1\.4s steps\(1, end\) infinite;\s*\}/s);
  assert.match(css, /\.bg-tasks-btn\.is-danger/);
  assert.match(css, /\.bg-tasks-confirm-layer/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
  assert.doesNotMatch(css, /\brgba?\(/i);

  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /import "\.\/background-tasks\.css";/);
});

test("the tasks panel lives in the top-bar dropdown, not a right-panel tab", () => {
  const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
  // The bar's Tasks button toggles the top panel with its localized toolbar label.
  assert.match(shell, /data-top-panel-button="tasks"/);
  assert.match(shell, /onClick=\{\(\) => toggleTopPanel\("tasks", mobileButton && !isNarrowMobile\)\}/);
  assert.match(shell, /aria-pressed=\{activeTopPanel === "tasks"\}/);
  assert.match(shell, /backgroundTasksCopy\(locale\)\.toolbarLabel/);
  assert.match(shell, /<span className="top-bar-label">\{label\}<\/span>/);

  // The button sits right after Agents and before Branches/System in the toolbar group.
  const actionsStart = shell.indexOf("const renderChatToolbarActions = (mobile: boolean) => {");
  const actionsEnd = shell.indexOf("const renderSessionStatsButton", actionsStart);
  assert.ok(actionsStart !== -1 && actionsEnd > actionsStart);
  const actions = shell.slice(actionsStart, actionsEnd);
  const agentsAt = actions.indexOf("{!(mobile && isNarrowMobile) && renderAgentsButton(mobile)}");
  const tasksAt = actions.indexOf("{!(mobile && isNarrowMobile) && renderBackgroundTasksButton(mobile)}");
  const systemAt = actions.indexOf('data-top-panel-button="system"');
  assert.ok(agentsAt !== -1 && tasksAt > agentsAt && systemAt > tasksAt, "tasks button fits between Agents and System");

  // The shared top-panel wrapper bounds the tasks dropdown and scrolls it inside.
  const topPanelStart = shell.indexOf("Top panel dropdown");
  const topPanelEnd = shell.indexOf("{agentStripMembers", topPanelStart);
  assert.ok(topPanelStart !== -1 && topPanelEnd > topPanelStart);
  const topPanel = shell.slice(topPanelStart, topPanelEnd);
  assert.match(topPanel, /activeTopPanel === "tasks" && selectedSession/);
  assert.match(topPanel, /<div className="bg-tasks-popover"/);
  assert.match(
    topPanel,
    /<BackgroundTasksPanel\s+sessionId=\{selectedSession\.id\}\s+active=\{activeTopPanel === "tasks"\}\s+onCountsChange=\{reportBackgroundTasksCounts\}\s+\/>/s,
  );
  assert.match(topPanel, /height: `min\(620px, calc\(100dvh - \$\{topPanelPos\.top\}px\)\)`/);
  assert.match(topPanel, /overflowY: "hidden"/);

  // The old right-panel tab state, tab id and parked-tab entry are gone.
  assert.doesNotMatch(shell, /BACKGROUND_TASKS_TAB_ID/);
  assert.doesNotMatch(shell, /backgroundTasksOpen/);
  assert.doesNotMatch(shell, /kind: "tasks"/);

  // The status cell and `/tasks` / `/bg-tasks` open the top panel, not the right panel.
  const openStart = shell.indexOf("const handleOpenBackgroundTasks = useCallback");
  const openEnd = shell.indexOf("\n  // A terminal's + button", openStart);
  assert.ok(openStart !== -1 && openEnd > openStart);
  const open = shell.slice(openStart, openEnd);
  assert.match(open, /if \(!selectedSessionRef\.current\) return;/);
  assert.match(open, /setActiveTopPanel\("tasks"\)/);
  assert.doesNotMatch(open, /setRightPanelOpen|setBackgroundTasksOpen|setActiveFileTabId|activeFileTabIdRef|rightPanelOpenRef/);
});

test("a narrow phone keeps the Tasks button in the top bar beside Agents, not in the More menu", () => {
  const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
  const mobileStart = shell.indexOf('data-mobile-toolbar="true"');
  const moreStart = shell.indexOf('data-mobile-toolbar-more="true"', mobileStart);
  assert.ok(mobileStart !== -1 && moreStart > mobileStart);
  const mobileBar = shell.slice(mobileStart, moreStart);
  assert.match(
    mobileBar,
    /\{isNarrowMobile && renderAgentsButton\(true\)\}\s*\{isNarrowMobile && renderBackgroundTasksButton\(true\)\}\s*\{isNarrowMobile && \(/,
  );
  assert.match(shell, /left: `calc\(3 \* \$\{TOP_BAR_ICON_BUTTON_SIZE\}\)`/);
});

test("the top-bar Tasks button shows running while any run, else total, with the Agents badge shape and accent", () => {
  const shell = readFileSync(new URL("./AppShell.tsx", import.meta.url), "utf8");
  assert.match(shell, /useBackgroundTasksCounts\(selectedSession\?\.id \?\? null, !tasksPanelActive\)/);
  assert.match(shell, /getBackgroundTasksBadge\(\{ running: backgroundTasksRunning, total: backgroundTasksTotal \}\)/);

  const badgeStart = shell.indexOf("const renderToolbarBadge =");
  const badgeEnd = shell.indexOf("// The Agents switcher's button", badgeStart);
  assert.ok(badgeStart !== -1 && badgeEnd > badgeStart);
  const badge = shell.slice(badgeStart, badgeEnd);
  assert.match(badge, /minWidth: 15, height: 15, padding: "0 4px"/);
  assert.match(badge, /borderRadius: 7/);
  assert.match(badge, /fontSize: 10, lineHeight: 1, fontVariantNumeric: "tabular-nums"/);
  assert.match(badge, /background: badge\.running \? "color-mix\(in srgb, var\(--accent\) 22%, var\(--bg-panel\)\)" : "var\(--bg-selected\)"/);
  assert.match(badge, /color: "var\(--accent\)"/);
  assert.match(badge, /badge\.running && \(/);
  assert.match(shell, /renderToolbarBadge\(agentsBadge, mobile\)/);

  const buttonStart = shell.indexOf("const renderBackgroundTasksButton =");
  const buttonEnd = shell.indexOf("</button>", buttonStart);
  assert.ok(buttonStart !== -1 && buttonEnd > buttonStart);
  const button = shell.slice(buttonStart, buttonEnd);
  assert.match(button, /position: "relative"/);
  assert.match(
    button,
    /\{backgroundTasksBadge && renderToolbarBadge\(backgroundTasksBadge, mobileButton\)\}/,
  );
});
