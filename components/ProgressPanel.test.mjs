import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ProgressPanelView, ProgressTaskList, nextProgressPanelModeState } = await jiti.import("./ProgressPanel.tsx");
const { progressCopy, progressText } = await jiti.import("@/lib/progress-copy.ts");
const css = await readFile(new URL("../app/progress-panel.css", import.meta.url), "utf8");

const PLAN = {
  version: 1,
  summary: "Ship the panel",
  tasks: [
    { title: "Read the chat", status: "completed" },
    { title: "Draw the panel", status: "in_progress" },
    { title: "Add the tool", status: "pending" },
    { title: "Verify it", status: "pending" },
    { title: "Write docs", status: "completed" },
  ],
};

function renderView(progress = PLAN, props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressPanelView, { progress, mode: "expanded", onToggle: () => {}, onMinimize: () => {}, onRestore: () => {}, ...props }),
    ),
  );
}

test("renders the expanded panel in plan order with every task status", () => {
  const html = renderView();
  assert.match(html, /data-progress-panel/);
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /data-progress-collapsed/);
  assert.match(html, />2 of 5</);
  assert.match(html, /width:40%/);
  assert.match(html, />Ship the panel</);
  assert.match(html, /progress-panel-title">Draw the panel</);
  assert.equal(html.match(/class="progress-panel-title"/g)?.length, 1);
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.match(html, /<div class="progress-panel-header"><button[^>]*class="progress-panel-toggle"[\s\S]*?<\/button><button[^>]*class="progress-panel-minimize"/);
  assert.match(html, /class="progress-panel-toggle"[^>]*aria-expanded="true"/);
  assert.match(html, /class="progress-panel-minimize"[^>]*aria-label="Minimize"/);
  assert.match(html, /<button[^>]*class="progress-panel-minimize"[^>]*>[\s\S]*?class="progress-panel-ring is-active"/);
  assert.doesNotMatch(html, /progress-panel-chevron/);
  assert.doesNotMatch(html, /progress-panel-minimize-icon/);
  assert.deepEqual(
    html.match(/data-progress-status="([^"]+)"/g),
    [
      'data-progress-status="completed"',
      'data-progress-status="in_progress"',
      'data-progress-status="pending"',
      'data-progress-status="pending"',
      'data-progress-status="completed"',
    ],
  );
  assert.deepEqual(
    [...html.matchAll(/class="progress-task-title">([^<]+)<\/span>/g)].map((match) => match[1]),
    ["Read the chat", "Draw the panel", "Add the tool", "Verify it", "Write docs"],
  );
  assert.equal(html.match(/class="progress-spinner"/g)?.length, 1);
  const spinner = html.match(/<svg class="progress-spinner"[\s\S]*?<\/svg>/)?.[0] ?? "";
  assert.equal((spinner.match(/<circle/g) ?? []).length, 8, "the spinner is an eight-dot ring");
  assert.doesNotMatch(html, /progress-panel-ring-pulse/);
  assert.match(html, /class="progress-panel-ring is-active"/);
  assert.equal(html.match(/data-progress-status="completed"/g)?.length, 2);
  assert.equal(html.match(/data-progress-status="pending"/g)?.length, 2);
  assert.doesNotMatch(html, /progress-section-title|data-progress-group/);

  const parallel = renderView({
    version: 1,
    tasks: [
      { title: "Read the chat", status: "completed" },
      { title: "Draw the panel", status: "in_progress" },
      { title: "Add the tool", status: "pending" },
      { title: "Write docs", status: "in_progress" },
    ],
  });
  assert.equal(parallel.match(/class="progress-spinner"/g)?.length, 2);
  assert.equal(parallel.match(/data-progress-status="in_progress"/g)?.length, 2);
  assert.match(parallel, />1 of 4</);
  assert.match(parallel, /progress-panel-title">Draw the panel, Write docs</);
});

test("a collapsed panel keeps the header and hides the task list", () => {
  const html = renderView(PLAN, { mode: "collapsed" });
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /data-progress-collapsed="true"/);
  assert.match(html, />2 of 5</);
  assert.match(html, /progress-panel-title">Draw the panel</);
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.doesNotMatch(html, /progress-panel-body/);
  assert.doesNotMatch(html, /progress-task-list/);
  assert.doesNotMatch(html, /Add the tool/);
  assert.match(html, /class="progress-panel-toggle"[^>]*aria-expanded="false"/);
  assert.match(html, /class="progress-panel-minimize"/);
});

test("an all-completed plan shows the complete state and all-done label", () => {
  const done = {
    version: 1,
    tasks: [
      { title: "One", status: "completed" },
      { title: "Two", status: "completed" },
    ],
  };
  const html = renderView(done);
  assert.match(html, /data-progress-complete="true"/);
  assert.match(html, /is-complete/);
  assert.match(html, />All done</);
  assert.match(html, /progress-panel-title">All done</);
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.match(html, /width:100%/);
  assert.equal(html.match(/data-progress-status="completed"/g)?.length, 2);
  assert.doesNotMatch(html, /data-progress-status="in_progress"/);
  assert.doesNotMatch(html, /data-progress-status="pending"/);
  assert.doesNotMatch(html, /progress-spinner/);
  assert.doesNotMatch(html, /progress-panel-ring is-active/);
  // Completed adds no outer glow/shadow or success-coloured halo border.
  assert.doesNotMatch(css, /box-shadow/);
  assert.doesNotMatch(css, /\.progress-panel\.is-complete \{\s*border-color:/);
});

test("a minimized panel renders only the circular progress ring control", () => {
  const html = renderView(PLAN, { mode: "minimized" });
  assert.match(html, /data-progress-minimized="true"/);
  assert.match(html, /data-progress-mode="minimized"/);
  assert.match(html, /class="progress-panel is-minimized"/);
  assert.match(html, /progress-panel-ring/);
  assert.doesNotMatch(html, /progress-panel-header/);
  assert.doesNotMatch(html, /progress-panel-toggle/);
  assert.doesNotMatch(html, /progress-panel-minimize/);
  assert.doesNotMatch(html, /progress-panel-body/);
  assert.doesNotMatch(html, /progress-task-list/);
  assert.doesNotMatch(html, /progress-panel-count/);
});

test("the header toggle flips expanded and collapsed while minimize restores its previous mode", () => {
  const expanded = { mode: "expanded", restore: "expanded" };
  const collapsed = nextProgressPanelModeState(expanded, "toggle");
  assert.deepEqual(collapsed, { mode: "collapsed", restore: "collapsed" });
  assert.deepEqual(nextProgressPanelModeState(collapsed, "toggle"), expanded);

  // Minimizing from expanded restores expanded, even if a stale restore target was stored.
  const minimizedFromExpanded = nextProgressPanelModeState({ mode: "expanded", restore: "collapsed" }, "minimize");
  assert.deepEqual(minimizedFromExpanded, { mode: "minimized", restore: "expanded" });
  assert.deepEqual(nextProgressPanelModeState(minimizedFromExpanded, "restore"), expanded);

  // Minimizing from the title bar restores the title bar, not the full panel.
  const minimizedFromCollapsed = nextProgressPanelModeState(collapsed, "minimize");
  assert.deepEqual(minimizedFromCollapsed, { mode: "minimized", restore: "collapsed" });
  assert.deepEqual(nextProgressPanelModeState(minimizedFromCollapsed, "restore"), collapsed);

  // Repeated minimize or toggle while minimized leaves the circle alone; restore on a visible panel is a no-op.
  assert.deepEqual(nextProgressPanelModeState(minimizedFromExpanded, "minimize"), minimizedFromExpanded);
  assert.deepEqual(nextProgressPanelModeState(minimizedFromExpanded, "toggle"), minimizedFromExpanded);
  assert.deepEqual(nextProgressPanelModeState(expanded, "restore"), expanded);
});

test("the minimized circle and header minimize button share one centre", () => {
  assert.match(css, /\.progress-panel \{[^}]*border: 1px solid var\(--border\);/);
  assert.match(css, /\.progress-panel-header \{[^}]*position: relative;[^}]*height: 28px;/);
  assert.match(css, /\.progress-panel-minimize \{[^}]*position: absolute;[^}]*top: 5px;[^}]*right: 5px;[^}]*width: 18px;[^}]*height: 18px;/);
  // Header ring button: 1px border + 5px offset -> 18x18 at 6px from the outer top/right,
  // ring 14px centred 15px from the edges. Minimized: 30px circle flush to the panel's
  // top/right edges (centre 15px from those edges, outer circle tangent to the top/right
  // edges) holding the same 14px ring at the same position.
  assert.match(css, /\.progress-panel\.is-minimized \{[^}]*width: 30px;[^}]*height: 30px;/);
  assert.match(css, /\.progress-panel\.is-minimized \{[^}]*border-radius: 999px;/);
  assert.doesNotMatch(css, /\.progress-panel\.is-minimized \{[^}]*transform:/);
  assert.match(css, /\.progress-panel\.is-minimized \.progress-panel-ring \{\s*width: 14px;\s*height: 14px;/);
  assert.match(css, /\.progress-panel\.is-minimized \.progress-panel-ring svg \{\s*width: 14px;\s*height: 14px;/);
});

test("an empty plan renders nothing", () => {
  assert.equal(renderView({ version: 1, tasks: [] }), "");
});

test("the card list draws the same plan-ordered rows for an update_progress call", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressTaskList, { progress: PLAN, className: "progress-card-list" }),
    ),
  );
  assert.match(html, /progress-tasks progress-card-list/);
  assert.match(html, /Ship the panel/);
  assert.deepEqual(
    html.match(/data-progress-status="([^"]+)"/g),
    [
      'data-progress-status="completed"',
      'data-progress-status="in_progress"',
      'data-progress-status="pending"',
      'data-progress-status="pending"',
      'data-progress-status="completed"',
    ],
  );
});

test("every locale copy table has the same keys and interpolates the count", () => {
  const base = progressCopy("en");
  for (const locale of ["en", "zh-CN", "zh-TW", "ko", "ru"]) {
    const table = progressCopy(locale);
    assert.deepEqual(Object.keys(table).sort(), Object.keys(base).sort(), locale);
    assert.equal(progressText(table)("count", { done: 2, total: 5 }).includes("2"), true, locale);
    assert.equal(progressText(table)("title").length > 0, true, locale);
    assert.equal(progressText(table)("minimize").length > 0, true, locale);
  }
  assert.equal(progressText(progressCopy("zh-CN"))("count", { done: 2, total: 5 }), "2/5");
  assert.equal(progressText(progressCopy("en"))("count", { done: 2, total: 5 }), "2 of 5");
});
