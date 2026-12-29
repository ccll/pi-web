import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ProgressPanel, ProgressPanelView, ProgressTaskList, nextProgressPanelModeState } = await jiti.import("./ProgressPanel.tsx");
const { progressCopy, progressText } = await jiti.import("@/lib/progress-copy.ts");
const css = await readFile(new URL("../app/progress-panel.css", import.meta.url), "utf8");
const globalsCss = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
const panelSource = await readFile(new URL("./ProgressPanel.tsx", import.meta.url), "utf8");

const PLAN = {
  version: 2,
  mainTask: { title: "Ship the panel", status: "in_progress" },
  tasks: [
    { title: "Read the chat", status: "completed" },
    { title: "Draw the panel", status: "in_progress" },
    { title: "Add the tool", status: "pending" },
    { title: "Verify it", status: "pending" },
    { title: "Write docs", status: "completed" },
  ],
  history: [
    { title: "Earlier block", status: "completed", completed: 2, total: 2 },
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

function headerTitle(html) {
  return html.match(/class="progress-panel-title">([^<]*)</)?.[1] ?? "";
}

function subtaskTitles(html) {
  return [...html.matchAll(/class="progress-task-title">([^<]+)<\/span>/g)].map((match) => match[1]);
}

function historyTitles(html) {
  return [...html.matchAll(/class="progress-history-title">([^<]+)<\/span>/g)].map((match) => match[1]);
}

function ringClassName(html) {
  return html.match(/<span class="(progress-panel-ring[^"]*)"/)?.[1] ?? "";
}

function ringHtml(html) {
  return html.match(/<span class="progress-panel-ring[^"]*"[^>]*>[\s\S]*?<\/span>/)?.[0] ?? "";
}

function circleTag(html, className) {
  return html.match(new RegExp(`<circle class="${className}"[^>]*>`))?.[0] ?? "";
}

function attr(tag, name) {
  return tag.match(new RegExp(`${name}="([^"]*)"`))?.[1] ?? "";
}

function dashPair(tag) {
  return attr(tag, "stroke-dasharray").split(/\s+/).map(Number);
}

function meterActiveStyle(html) {
  const tag = html.match(/<div class="progress-panel-meter-active"[^>]*>/)?.[0] ?? "";
  const style = attr(tag, "style");
  return {
    tag,
    left: Number(style.match(/left:([^;]+)%/)?.[1]),
    width: Number(style.match(/width:([^;]+)%/)?.[1]),
  };
}

function assertClose(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: expected ${expected}, got ${actual}`);
}

test("renders the expanded panel in plan order with every task status", () => {
  const html = renderView();
  assert.match(html, /data-progress-panel/);
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /data-progress-collapsed/);
  assert.match(html, />2 of 5</);
  assert.match(html, /width:40%/);
  assert.match(html, /class="progress-panel-meter-active" style="left:40%;width:20%"/);
  // The header names the current main task, never the active subtask.
  assert.equal(headerTitle(html), "Ship the panel");
  assert.equal(html.match(/class="progress-panel-title"/g)?.length, 1);
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.match(html, /<div class="progress-panel-header"><button[^>]*class="progress-panel-toggle"[\s\S]*?<\/button><button[^>]*class="progress-panel-minimize"/);
  assert.match(html, /class="progress-panel-toggle"[^>]*aria-expanded="true"/);
  assert.match(html, /class="progress-panel-minimize"[^>]*aria-label="Minimize"/);
  assert.match(html, /<button[^>]*class="progress-panel-minimize"[^>]*>[\s\S]*?class="progress-panel-ring is-active is-active-slice"/);
  assert.doesNotMatch(html, /progress-panel-chevron/);
  assert.doesNotMatch(html, /progress-panel-minimize-icon/);
  // The current main task opens with a solid hollow circle (pending subtasks use the spinner's static frame, no completion check) and holds its subtasks.
  assert.match(html, /class="progress-main-task" data-progress-main-task="true" data-progress-main-status="in_progress" data-progress-main-expanded="true">\s*<div class="progress-main-row"><span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle class="progress-task-dot-ring" cx="6" cy="6" r="5"><\/circle><\/svg><span class="progress-main-title">Ship the panel<\/span><\/div>\s*<ul class="progress-task-list">/);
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
  assert.deepEqual(subtaskTitles(html), ["Read the chat", "Draw the panel", "Add the tool", "Verify it", "Write docs"]);
  // Only the active subtask spins; the main task row carries the solid hollow circle instead.
  assert.equal(html.match(/class="progress-spinner"/g)?.length, 1);
  const subtaskSpinner = html.match(/<li class="progress-task" data-progress-status="in_progress">\s*<span class="progress-spinner"[\s\S]*?<\/span>/)?.[0] ?? "";
  assert.equal((subtaskSpinner.match(/<circle/g) ?? []).length, 8, "the spinner is an eight-dot ring");
  assert.doesNotMatch(html, /progress-panel-ring-pulse/);
  assert.match(html, /class="progress-panel-ring is-active is-active-slice"/);
  assert.doesNotMatch(html, /progress-panel-ring is-active-ring/);
  assert.equal(html.match(/data-progress-status="completed"/g)?.length, 2);
  assert.equal(html.match(/data-progress-status="pending"/g)?.length, 2);
  assert.doesNotMatch(html, /progress-section-title|data-progress-group/);
  // Archived main tasks come first in history order, each a green circular check and title (no arrow).
  assert.deepEqual(historyTitles(html), ["Earlier block"]);
  assert.match(html, /data-progress-history-status="completed"/);
  assert.doesNotMatch(html, /progress-main-chevron|data-progress-chevron/);
  assert.equal(html.match(/class="progress-task-dot"/g)?.length, 1);
  assert.equal(html.match(/class="progress-task-dot-mobile"/g)?.length, 1);
  assert.equal(html.match(/class="progress-spinner-static"/g)?.length, 2);
  assert.ok(html.indexOf('class="progress-history-list"') < html.indexOf('class="progress-main-task"'));
  const historySection = html.slice(html.indexOf('class="progress-history-list"'), html.indexOf('class="progress-main-task"'));
  const historyIcon = historySection.match(/<svg class="progress-task-icon is-completed"[^>]*>[\s\S]*?<\/svg>/)?.[0] ?? "";
  assert.match(historyIcon, /class="progress-task-icon-fill"/);
  assert.match(historyIcon, /class="progress-task-icon-check"/);
  assert.doesNotMatch(historySection, /progress-main-chevron|progress-task-dot|data-progress-status=|progress-spinner/);

  const parallel = renderView({
    ...PLAN,
    tasks: [
      { title: "Read the chat", status: "completed" },
      { title: "Draw the panel", status: "in_progress" },
      { title: "Add the tool", status: "pending" },
      { title: "Write docs", status: "in_progress" },
    ],
    history: [],
  });
  assert.equal(parallel.match(/class="progress-spinner"/g)?.length, 2);
  assert.equal(parallel.match(/data-progress-status="in_progress"/g)?.length, 2);
  assert.match(parallel, />1 of 4</);
  assert.equal(headerTitle(parallel), "Ship the panel");
  assert.deepEqual(subtaskTitles(parallel), ["Read the chat", "Draw the panel", "Add the tool", "Write docs"]);
});

test("the header names the current main task in every visible mode", () => {
  const plan = {
    version: 2,
    mainTask: { title: "Refactor the parser", status: "in_progress" },
    tasks: [
      { title: "Rename helpers", status: "in_progress" },
      { title: "Update callers", status: "pending" },
    ],
    history: [{ title: "Earlier block", status: "completed", completed: 1, total: 1 }],
  };
  for (const mode of ["expanded", "collapsed"]) {
    const html = renderView(plan, { mode });
    assert.equal(headerTitle(html), "Refactor the parser", mode);
    assert.doesNotMatch(html.match(/class="progress-panel-toggle"[\s\S]*?<\/button>/)?.[0] ?? "", /Rename helpers/, mode);
  }
  const expanded = renderView(plan);
  assert.deepEqual(subtaskTitles(expanded), ["Rename helpers", "Update callers"]);
  assert.match(expanded, />0 of 2</);

  // Completing the block keeps the main task title; the count area carries the done label.
  const done = {
    ...plan,
    mainTask: { title: "Refactor the parser", status: "completed" },
    tasks: plan.tasks.map((task) => ({ ...task, status: "completed" })),
  };
  const doneHtml = renderView(done);
  assert.equal(headerTitle(doneHtml), "Refactor the parser");
  assert.match(doneHtml, /class="progress-panel-count">All done</);
});

test("the list nests the current main task's subtasks and keeps archived main tasks as single rows", () => {
  const plan = {
    version: 2,
    mainTask: { title: "Third block", status: "in_progress" },
    tasks: [
      { title: "Step A", status: "completed" },
      { title: "Step B", status: "in_progress" },
    ],
    history: [
      { title: "First block", status: "completed", completed: 3, total: 3 },
      { title: "Second block", status: "completed", completed: 1, total: 2 },
    ],
  };
  const html = renderView(plan);
  assert.equal(headerTitle(html), "Third block");
  // History list first, then the current main task block with its subtask list.
  const historyStart = html.indexOf('class="progress-history-list"');
  const mainStart = html.indexOf('class="progress-main-task"');
  const listStart = html.indexOf('class="progress-task-list"');
  assert.ok(historyStart >= 0 && mainStart > historyStart && listStart > mainStart);
  const mainBlock = html.slice(mainStart);
  assert.match(mainBlock, /<div class="progress-main-row"><span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle class="progress-task-dot-ring" cx="6" cy="6" r="5"><\/circle><\/svg><span class="progress-main-title">Third block<\/span><\/div>/);
  assert.match(
    mainBlock,
    /class="progress-main-title">Third block<\/span><\/div>\s*<ul class="progress-task-list">\s*[\s\S]*?Step A[\s\S]*?Step B[\s\S]*?<\/ul><\/div>/,
  );
  // Only the current main task's subtasks render as status rows.
  assert.deepEqual(subtaskTitles(html), ["Step A", "Step B"]);
  assert.deepEqual(
    html.match(/data-progress-status="([^"]+)"/g),
    ['data-progress-status="completed"', 'data-progress-status="in_progress"'],
  );
  // Archived main tasks are one green-check row each in history order (oldest first), with no subtask rows.
  assert.deepEqual(historyTitles(html), ["First block", "Second block"]);
  assert.equal(html.match(/data-progress-history-status="completed"/g)?.length, 2);
  assert.doesNotMatch(html, /progress-main-chevron|data-progress-chevron/);
  const history = html.slice(historyStart, mainStart);
  assert.equal((history.match(/class="progress-task-icon is-completed"/g) ?? []).length, 2);
  assert.equal((history.match(/class="progress-task-icon-fill"/g) ?? []).length, 2);
  assert.doesNotMatch(history, /progress-main-chevron|progress-task-dot|data-progress-status=|Step [A-Z]|progress-spinner/);

  // An update_progress tool call card shows only the current main task and its subtasks.
  const card = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressTaskList, {
        progress: { mainTask: plan.mainTask, tasks: plan.tasks },
        className: "progress-card-list",
      }),
    ),
  );
  assert.match(card, /<div class="progress-main-row"><span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile"[^>]*>[\s\S]*?<\/svg><span class="progress-main-title">Third block</);
  assert.doesNotMatch(card, /progress-main-chevron|data-progress-chevron/);
  assert.deepEqual(subtaskTitles(card), ["Step A", "Step B"]);
  assert.doesNotMatch(card, /progress-history-list|Second block|First block/);
});

test("the main task timeline runs in history order with green history checks and an expanded current row", () => {
  const plan = {
    version: 2,
    mainTask: { title: "Current block", status: "in_progress" },
    tasks: [
      { title: "Active step", status: "in_progress" },
      { title: "Done step", status: "completed" },
    ],
    history: [
      { title: "Block 1", status: "completed", completed: 2, total: 2 },
      { title: "Block 2", status: "completed", completed: 1, total: 3 },
      { title: "Block 3", status: "completed", completed: 3, total: 3 },
    ],
  };
  const html = renderView(plan);
  assert.equal(headerTitle(html), "Current block");
  // The current main task is still running, so its title is not faded.
  assert.doesNotMatch(html, /data-progress-main-complete/);
  assert.match(css, /\.progress-main-task\[data-progress-main-complete="true"\] \.progress-main-title \{[^}]*color: color-mix\(in srgb, var\(--text-dim\) 80%, transparent\);/);

  // History runs oldest -> newest and the current main task comes last.
  const sequence = [
    ...[...html.matchAll(/class="(?:progress-history-title|progress-main-title)">([^<]+)<\/span>/g)].map((match) => match[1]),
  ];
  assert.deepEqual(sequence, ["Block 1", "Block 2", "Block 3", "Current block"]);
  const historyStart = html.indexOf('class="progress-history-list"');
  const mainStart = html.indexOf('class="progress-main-task"');
  assert.ok(historyStart >= 0 && mainStart > historyStart);

  // History rows carry the green circular check; only the current main row has the solid hollow circle.
  const history = html.slice(historyStart, mainStart);
  assert.equal((history.match(/progress-main-chevron|data-progress-chevron/g) ?? []).length, 0);
  assert.equal((history.match(/progress-task-dot/g) ?? []).length, 0);
  assert.equal((history.match(/class="progress-task-icon is-completed"/g) ?? []).length, 3);
  assert.equal((history.match(/class="progress-task-icon-fill"/g) ?? []).length, 3);
  assert.doesNotMatch(history, /is-expanded|progress-spinner|data-progress-status=/);
  const mainRow = html.match(/<div class="progress-main-row">[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(mainRow, /<span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle class="progress-task-dot-ring" cx="6" cy="6" r="5"><\/circle><\/svg>/);
  assert.doesNotMatch(mainRow, /progress-task-icon|is-completed|progress-spinner|progress-main-chevron/);
  // Pending subtasks use a 12px 1:1 CSS-pixel viewBox with integer dot centres
  // and r=1.25, so all eight dots share one raster footprint and stay legible
  // with about the spinner's weight, uniform brightness (opacity 1, dimmed by
  // color), motionless, while the running spinner keeps its opacity gradient
  // and the main row keeps its solid hollow ring.
  const pendingHtml = renderView({
    version: 2,
    mainTask: { title: "Current block", status: "in_progress" },
    tasks: [{ title: "Pending step", status: "pending" }],
    history: [],
  });
  const pendingStatic = pendingHtml.match(/<span class="progress-spinner-static"[^>]*>[\s\S]*?<\/span>/)?.[0] ?? "";
  assert.match(pendingStatic, /^<span class="progress-spinner-static" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 12 12">/);
  const staticCircles = [...pendingStatic.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="currentColor" opacity="([^"]+)"/g)]
    .map((match) => ({ cx: Number(match[1]), cy: Number(match[2]), r: Number(match[3]), opacity: match[4] }));
  assert.equal(staticCircles.length, 8, "the pending icon is an eight-dot ring");
  assert.deepEqual(staticCircles.map(({ opacity }) => opacity), Array(8).fill("1"), "pending static dots have equal brightness");
  assert.deepEqual(
    staticCircles.map(({ cx, cy }) => [cx, cy]),
    [[6, 2], [9, 3], [10, 6], [9, 9], [6, 10], [3, 9], [2, 6], [3, 3]],
    "pending dots sit at integer 1:1 pixel positions",
  );
  assert.ok(staticCircles.every(({ cx, cy }) => Number.isInteger(cx) && Number.isInteger(cy)), "every pending dot shares the same pixel phase");
  assert.deepEqual(staticCircles.map(({ r }) => r), Array(8).fill(1.25), "pending static dots use the fuller 1.25 radius");
  const staticExtent = Math.max(...staticCircles.map((dot) => Math.hypot(dot.cx - 6, dot.cy - 6) + dot.r));
  assert.ok(Math.abs(staticExtent - (Math.hypot(3, 3) + 1.25)) < 0.01, `static extent ${staticExtent}`);
  const staticDiameter = staticExtent * 2;
  assert.ok(Math.abs(staticDiameter - 10.99) < 0.05, `static diameter ${staticDiameter}`);
  assert.match(css, /\.progress-spinner-static \{[^}]*color: color-mix\(in srgb, var\(--text-dim\) 50%, transparent\);/);
  const runningSvg = html.match(/<span class="progress-spinner"[^>]*>[\s\S]*?<\/span>/)?.[0] ?? "";
  const runningCircles = [...runningSvg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)" fill="currentColor" opacity="([^"]+)"/g)]
    .map((match) => ({ cx: Number(match[1]), cy: Number(match[2]), r: Number(match[3]), opacity: match[4] }));
  assert.equal(runningCircles.length, 8);
  assert.deepEqual(runningCircles.map(({ r }) => r), Array(8).fill(1.6), "running spinner keeps its dot size");
  assert.deepEqual(runningCircles.map(({ opacity }) => opacity), ["0.22", "0.33", "0.44", "0.55", "0.66", "0.77", "0.88", "0.99"], "running spinner keeps its opacity gradient");
  const pendingMainDot = pendingHtml.match(/<span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile"[^>]*>[\s\S]*?<\/svg>/)?.[0] ?? "";
  assert.match(pendingMainDot, /<circle class="progress-task-dot-ring" cx="6" cy="6" r="5"><\/circle>/);
  assert.doesNotMatch(pendingMainDot, /stroke-dasharray|stroke-dashoffset|pathLength/);
  // Only the active subtask spins; completed subtasks keep the green circular check (3 history + 1 subtask).
  assert.equal(html.match(/class="progress-spinner"/g)?.length, 1);
  assert.equal(html.match(/class="progress-task-icon is-completed"/g)?.length, 4);
  const completedIcon = html.match(/<svg class="progress-task-icon is-completed"[^>]*>[\s\S]*?<\/svg>/)?.[0] ?? "";
  assert.match(completedIcon, /<circle cx="8" cy="8" r="7" class="progress-task-icon-fill"><\/circle>/);
  assert.match(completedIcon, /class="progress-task-icon-check"/);

  // Subtasks are indented under the main task with no vertical guide line; the
  // 18px indent lines the subtask icon's left edge up with the parent title text
  // (5px row padding + 12px status icon box + 6px gap on the main row).
  const indentRule = css.match(/\.progress-main-task > \.progress-task-list \{[^}]*\}/)?.[0] ?? "";
  assert.match(indentRule, /margin-left: 18px;/);
  assert.match(indentRule, /padding-left: 0;/);
  assert.doesNotMatch(indentRule, /border-left/);
  const mainRowRule = css.match(/\.progress-main-row \{[^}]*\}/)?.[0] ?? "";
  assert.match(mainRowRule, /gap: 6px;[\s\S]*padding: 2px 5px;/);
  assert.match(mainRow, /<span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle class="progress-task-dot-ring" cx="6" cy="6" r="5"><\/circle><\/svg>/);
  assert.doesNotMatch(mainRow, /stroke-dasharray/);
  const dotRule = css.match(/\.progress-task-dot \{[^}]*\}/)?.[0] ?? "";
  assert.match(dotRule, /width: 11\.5px;[\s\S]*height: 11\.5px;[\s\S]*margin-top: 1\.25px;[\s\S]*margin-left: 0\.25px;/);
  assert.match(dotRule, /border: 2px solid color-mix\(in srgb, var\(--text-dim\) 65%, transparent\);/);
  assert.match(dotRule, /border-radius: 50%;/);
  assert.doesNotMatch(dotRule, /dashed/);
  const mainDotRule = css.match(/\.progress-main-row \.progress-task-dot \{[^}]*\}/)?.[0] ?? "";
  assert.match(mainDotRule, /margin-right: 0\.25px;/);
  assert.doesNotMatch(mainDotRule, /border-style:/);
  const mobileDotRule = css.match(/\.progress-task-dot-mobile \{[^}]*\}/)?.[0] ?? "";
  assert.match(mobileDotRule, /display: none;[\s\S]*width: 12px;[\s\S]*height: 12px;[\s\S]*margin-top: 1px;/);
  assert.match(mobileDotRule, /color: color-mix\(in srgb, var\(--text-dim\) 65%, transparent\);/);
  assert.match(css, /\.progress-task-icon \{[^}]*color: var\(--success\);/);
  assert.match(css, /\.progress-task-icon-fill \{[^}]*fill: color-mix\(in srgb, var\(--success\) 16%, transparent\);/);
  assert.doesNotMatch(css, /\.progress-main-task > \.progress-task-list \{[^}]*border-left/);

  // The running spinner and pending static frame are back at the original 12px
  // SVG size: 11.5px outer diameter matching the completed check, filling the
  // 12px column with no negative margins, and margin-top 1px centring y at 7px.
  const spinnerSvg = html.match(/<span class="progress-spinner"[^>]*>[\s\S]*?<\/span>/)?.[0] ?? "";
  assert.match(spinnerSvg, /^<span class="progress-spinner" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 16 16">/);
  const spinnerDots = [...spinnerSvg.matchAll(/<circle cx="([^"]+)" cy="([^"]+)" r="([^"]+)"/g)]
    .map((match) => ({ cx: Number(match[1]), cy: Number(match[2]), r: Number(match[3]) }));
  assert.equal(spinnerDots.length, 8);
  const spinnerExtent = Math.max(...spinnerDots.map((dot) => Math.hypot(dot.cx - 8, dot.cy - 8) + dot.r));
  const spinnerDiameter = spinnerExtent * 2 * (12 / 16);
  const completedOuterDiameter = (7 + 1.3 / 2) * 2 * (12 / 16);
  assert.ok(Math.abs(spinnerExtent - 7.6667) < 0.01, `spinner extent ${spinnerExtent}`);
  assert.ok(Math.abs(spinnerDiameter - 11.5) < 0.05, `spinner ${spinnerDiameter} vs 11.5`);
  assert.ok(Math.abs(spinnerDiameter - completedOuterDiameter) < 0.05, `spinner ${spinnerDiameter} vs check ${completedOuterDiameter}`);
  const spinnerGeometryRule = css.match(/\.progress-spinner,\s*\.progress-spinner-static \{([^}]*)\}/)?.[1] ?? "";
  assert.match(spinnerGeometryRule, /display: block;[\s\S]*width: 12px;[\s\S]*height: 12px;[\s\S]*margin-top: 1px;[\s\S]*transform-origin: 50% 50%;/);
  assert.doesNotMatch(spinnerGeometryRule, /margin-(left|right):/);
  assert.doesNotMatch(spinnerGeometryRule, /color:/);
  const spinnerInnerSvgRule = css.match(/\.progress-spinner svg,\s*\.progress-spinner-static svg \{([^}]*)\}/)?.[1] ?? "";
  assert.match(spinnerInnerSvgRule, /display: block;[\s\S]*width: 12px;[\s\S]*height: 12px;/);
  const spinnerRule = css.match(/\.progress-spinner \{[^}]*\}/)?.[0] ?? "";
  assert.match(spinnerRule, /color: var\(--progress-active\);[\s\S]*animation: progress-panel-spin 0\.9s linear infinite;/);
  assert.doesNotMatch(spinnerRule, /--accent/);
  assert.match(globalsCss, /:root \{[^}]*--progress-active: #245bce;/);
  assert.match(globalsCss, /html\.dark \{[^}]*--progress-active: #60a5fa;/);
  const spinnerStaticRule = css.match(/(?:^|\n)\.progress-spinner-static \{[^}]*color: color-mix[^}]*\}/)?.[0] ?? "";
  assert.match(spinnerStaticRule, /color: color-mix\(in srgb, var\(--text-dim\) 50%, transparent\);/);
  assert.doesNotMatch(spinnerStaticRule, /animation:/);
  const taskIconRule = css.match(/\.progress-task-icon \{[^}]*\}/)?.[0] ?? "";
  assert.match(taskIconRule, /margin-top: 1px;/);
  const dotRingRule = css.match(/\.progress-task-dot-ring \{[^}]*\}/)?.[0] ?? "";
  assert.match(dotRingRule, /fill: none;[\s\S]*stroke: currentColor;[\s\S]*stroke-width: 1\.5;/);
  assert.match(css, /@media \(max-width: 640px\) \{\s*\.progress-panel \{[^}]*\}\s*\.progress-task-dot \{\s*display: none;\s*\}\s*\.progress-task-dot-mobile \{\s*display: block;\s*\}\s*\}/);
  assert.doesNotMatch(css, /\.progress-main-chevron/);
  assert.doesNotMatch(panelSource, /ProgressMainChevron/);
  // Main-row hollow circle: desktop's 2px border grows inward from the 11.5px
  // outer diameter (border-box, 7.5px inner hole); mobile keeps the original
  // 1.5px SVG stroke with r=5 (same 11.5px outer diameter, 8.5px inner hole).
  const dotCircleRadius = Number(mainRow.match(/<circle class="progress-task-dot-ring" cx="6" cy="6" r="([^"]+)"/)?.[1] ?? "0");
  const dotRingStroke = Number(dotRingRule.match(/stroke-width: ([\d.]+);/)?.[1] ?? "0");
  const mainDotBorder = Number(dotRule.match(/border: ([\d.]+)px solid/)?.[1] ?? "0");
  const desktopOuterDiameter = Number(dotRule.match(/width: ([\d.]+)px/)?.[1] ?? "0");
  assert.equal(dotCircleRadius, 5);
  assert.equal(dotRingStroke, 1.5);
  assert.equal(mainDotBorder, 2);
  assert.equal(desktopOuterDiameter, 11.5);
  const mobileOuterDiameter = 2 * (dotCircleRadius + dotRingStroke / 2);
  const mobileInnerDiameter = 2 * dotCircleRadius - dotRingStroke;
  assert.ok(Math.abs(mobileOuterDiameter - 11.5) < 0.01, `main dot outer ${mobileOuterDiameter}`);
  assert.ok(Math.abs(mobileInnerDiameter - 8.5) < 0.01, `main dot inner ${mobileInnerDiameter}`);
  const desktopInnerDiameter = desktopOuterDiameter - 2 * mainDotBorder;
  assert.ok(Math.abs(desktopOuterDiameter - mobileOuterDiameter) < 0.01);
  assert.ok(Math.abs(desktopInnerDiameter - 7.5) < 0.01, `desktop inner ${desktopInnerDiameter}`);
  assert.ok(desktopInnerDiameter < mobileInnerDiameter, "desktop thickens inward while mobile keeps 1.5px");
  // Centres: completed icon svg (1 + 12/2 = 7), spinner/static (1 + 12/2 = 7),
  // mobile main dot (1 + 12/2 = 7), desktop dot span (1.25 + 11.5/2 = 7).
  // Horizontally 12px icons centre at 6 and the desktop dot's 0.25px left margin
  // matches them (0.25 + 11.5/2 = 6).
  assert.equal(1 + 12 / 2, 7);
  assert.equal(1.25 + 11.5 / 2, 7);
  assert.equal(12 / 2, 0.25 + 11.5 / 2);
  // Main task rows (history and current) share one spacing rule: equal 2px 5px
  // row padding, zero gaps, and no extra margin/padding or divider between the
  // last history row and the current main task row.
  assert.match(css, /\.progress-tasks \{[^}]*gap: 0;/);
  assert.match(css, /\.progress-history-list \{[^}]*gap: 0;[^}]*margin: 0;/);
  assert.doesNotMatch(css, /\.progress-history-list \+ \.progress-main-task/);
  assert.match(css, /\.progress-history-item \{[^}]*padding: 2px 5px;/);
  assert.match(css, /\.progress-main-row \{[^}]*padding: 2px 5px;/);
  assert.match(css, /\.progress-task-list \{[^}]*gap: 0;/);

  // Typography: bold main tasks, one-size-smaller subtasks, tighter rows, and
  // an active subtask that is neither bold nor boxed with a highlighted frame.
  const headerTitleRule = css.match(/\.progress-panel-title \{[^}]*\}/)?.[0] ?? "";
  assert.match(headerTitleRule, /font-size: 11\.5px;[\s\S]*font-weight: 400;/);
  const mainTitleRule = css.match(/\.progress-main-title \{[^}]*\}/)?.[0] ?? "";
  const historyTitleRule = css.match(/\.progress-history-title \{[^}]*\}/)?.[0] ?? "";
  const taskTitleRule = css.match(/\.progress-task-title \{[^}]*\}/)?.[0] ?? "";
  assert.match(mainTitleRule, /font-size: 11px;[\s\S]*font-weight: 400;/);
  assert.match(historyTitleRule, /font-weight: 400;/);
  assert.match(taskTitleRule, /font-size: 10\.5px;[\s\S]*line-height: 1\.3;/);
  const activeRule = css.match(/\.progress-task\[data-progress-status="in_progress"\] \{[^}]*\}/)?.[0] ?? "";
  assert.match(activeRule, /^[^{]*\{\s*color: var\(--text\);\s*\}$/);
  assert.doesNotMatch(activeRule, /font-weight|background|border|padding/);
  assert.doesNotMatch(css, /\.progress-task\[data-progress-status="in_progress"\] \.progress-task-title/);
  assert.match(css, /\.progress-tasks \{[^}]*gap: 0;/);
  assert.match(css, /\.progress-task-list \{[^}]*gap: 0;/);
  assert.match(css, /\.progress-task \{[^}]*padding: 2px 5px;/);
  assert.match(css, /\.progress-main-row \{[^}]*padding: 2px 5px;/);
  assert.match(css, /\.progress-history-item \{[^}]*padding: 2px 5px;/);
  assert.match(css, /\.progress-task-title \{[^}]*line-height: 1\.3;/);
});

test("completed and running task rows link to their interval start anchors", () => {
  const anchored = {
    version: 2,
    mainTask: { title: "Ship the panel", status: "in_progress" },
    tasks: [
      { title: "Read", status: "completed" },
      { title: "Draw", status: "in_progress" },
      { title: "Tool", status: "pending" },
      { title: "Docs", status: "completed" },
    ],
    history: [{ title: "Earlier", status: "completed", completed: 1, total: 1 }],
    anchors: {
      mainTask: "e-main",
      tasks: ["e-read", "e-draw", "e-pending", "e-docs"],
      history: ["e-hist"],
    },
  };
  const html = renderView(anchored, { onOpenAnchor: () => {} });
  const linked = [...html.matchAll(/<button type="button" class="progress-row-link" data-progress-anchor="([^"]+)"/g)]
    .map((match) => match[1]);
  assert.deepEqual(linked, ["e-hist", "e-main", "e-read", "e-draw", "e-docs"]);
  assert.match(html, /<button type="button" class="progress-row-link" data-progress-anchor="e-hist"><svg class="progress-task-icon is-completed"/);
  assert.match(html, /<button type="button" class="progress-row-link" data-progress-anchor="e-main"><span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile"/);
  assert.match(html, /<span class="progress-main-title">Ship the panel<\/span><\/button>/);
  assert.match(html, /<button type="button" class="progress-row-link" data-progress-anchor="e-read"><svg class="progress-task-icon is-completed"[\s\S]*?<\/svg><span class="progress-task-title">Read<\/span><\/button>/);
  assert.match(html, /<button type="button" class="progress-row-link" data-progress-anchor="e-draw"><span class="progress-spinner"[\s\S]*?<\/span><span class="progress-task-title">Draw<\/span><\/button>/);
  const pendingRow = html.match(/<li class="progress-task" data-progress-status="pending">[\s\S]*?<\/li>/)?.[0] ?? "";
  assert.match(pendingRow, /<span class="progress-task-title">Tool<\/span>/);
  assert.doesNotMatch(pendingRow, /progress-row-link|data-progress-anchor/);

  // The panel shell forwards the callback to the controlled view as well.
  const panel = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressPanel, { progress: anchored, onOpenAnchor: () => {} }),
    ),
  );
  assert.equal((panel.match(/class="progress-row-link"/g) ?? []).length, 5);

  // Without a callback (or without anchors) rows keep their plain markup.
  const plain = renderView(anchored);
  assert.doesNotMatch(plain, /progress-row-link|data-progress-anchor/);
  assert.match(plain, /<li class="progress-history-item" data-progress-history-status="completed"><svg class="progress-task-icon is-completed"/);
  assert.match(plain, /<div class="progress-main-row"><span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile"/);
  const card = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressTaskList, {
        progress: { ...anchored, history: [] },
        className: "progress-card-list",
      }),
    ),
  );
  assert.doesNotMatch(card, /progress-row-link|data-progress-anchor/);

  const linkRule = css.match(/\.progress-row-link \{[^}]*\}/)?.[0] ?? "";
  assert.match(linkRule, /display: flex;/);
  assert.match(linkRule, /align-items: flex-start;/);
  assert.match(linkRule, /gap: 6px;/);
  assert.match(linkRule, /min-width: 0;/);
  assert.match(linkRule, /padding: 0;/);
  assert.match(linkRule, /border: none;/);
  assert.match(linkRule, /background: transparent;/);
  assert.match(linkRule, /color: inherit;/);
  assert.match(linkRule, /font: inherit;/);
  assert.match(linkRule, /cursor: pointer;/);
  assert.match(css, /\.progress-row-link:hover span \{[^}]*text-decoration: underline;/);
  assert.match(css, /\.progress-row-link:focus-visible \{[^}]*outline: 2px solid var\(--accent\);/);
});

test("the panel body scrolls when the plan outgrows its height", () => {
  const plan = {
    version: 2,
    mainTask: { title: "Long session", status: "in_progress" },
    tasks: Array.from({ length: 40 }, (_, index) => ({
      title: `Step ${index + 1}`,
      status: index === 0 ? "in_progress" : "pending",
    })),
    history: Array.from({ length: 30 }, (_, index) => ({
      title: `Block ${index + 1}`,
      status: "completed",
      completed: 2,
      total: 2,
    })),
  };
  const html = renderView(plan);
  assert.match(html, /class="progress-panel-body"><div class="progress-tasks">/);
  assert.equal(subtaskTitles(html).length, 40);
  assert.equal(historyTitles(html).length, 30);
  assert.equal(html.match(/class="progress-panel-body"/g)?.length, 1);
  // The single body between header and panel bottom scrolls inside the capped panel.
  assert.match(css, /\.progress-panel \{[^}]*max-height: min\(420px, calc\(var\(--chat-scroll-height, 100dvh\) \/ 2\)\);[^}]*overflow: hidden;/);
  assert.match(css, /\.progress-panel-body \{\s*flex: 1 1 auto;\s*min-height: 0;\s*overflow-y: auto;\s*overscroll-behavior: contain;/);
  // Standard scrollbar properties override the global themed webkit thumb in
  // Chromium, so both progress scrollers keep the shared scrollbar look.
  const bodyRule = css.match(/\.progress-panel-body \{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(bodyRule, /scrollbar-width|scrollbar-color/);
  const cardListRule = css.match(/\.progress-card-list \{[^}]*\}/)?.[0] ?? "";
  assert.doesNotMatch(cardListRule, /scrollbar-width|scrollbar-color/);
  assert.match(css, /@media \(max-width: 640px\) \{\s*\.progress-panel \{\s*width: min\(280px, 75vw\);\s*max-height: min\(340px, calc\(var\(--chat-scroll-height, 100dvh\) \/ 2\)\);/);
  // A task-state change (or reopening the expanded body) scrolls the body to
  // the newest task area at the bottom.
  assert.match(panelSource, /const bodyRef = useRef<HTMLDivElement \| null>\(null\);/);
  assert.match(panelSource, /<div id=\{bodyId\} ref=\{bodyRef\} className="progress-panel-body">/);
  assert.match(panelSource, /body\.scrollTop = body\.scrollHeight;/);
  assert.match(panelSource, /\}, \[scrollKey, mode\]\);/);
  assert.match(css, /\.progress-card-list \{\s*gap: 6px;\s*max-height: 260px;\s*overflow-y: auto;/);
});

test("a collapsed panel keeps the header and hides the task list", () => {
  const html = renderView(PLAN, { mode: "collapsed" });
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /data-progress-collapsed="true"/);
  assert.match(html, />2 of 5</);
  assert.equal(headerTitle(html), "Ship the panel");
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.doesNotMatch(html, /progress-panel-body/);
  assert.doesNotMatch(html, /progress-task-list/);
  assert.doesNotMatch(html, /Add the tool/);
  assert.match(html, /class="progress-panel-toggle"[^>]*aria-expanded="false"/);
  assert.match(html, /class="progress-panel-minimize"/);
});

test("an all-completed plan shows the complete state and all-done label", () => {
  const done = {
    version: 2,
    mainTask: { title: "Wrap up the panel", status: "completed" },
    tasks: [
      { title: "One", status: "completed" },
      { title: "Two", status: "completed" },
    ],
    history: [],
  };
  const html = renderView(done);
  assert.match(html, /data-progress-complete="true"/);
  assert.match(html, /data-progress-main-complete="true"/);
  assert.match(html, /is-complete/);
  assert.match(html, />All done</);
  assert.equal(headerTitle(html), "Wrap up the panel");
  assert.match(html, /progress-panel-count">All done</);
  const mainDoneRule = css.match(/\.progress-main-task\[data-progress-main-complete="true"\] \.progress-main-title \{[^}]*\}/)?.[0] ?? "";
  assert.match(mainDoneRule, /color: color-mix\(in srgb, var\(--text-dim\) 80%, transparent\);/);
  // The completed main task swaps its hollow circle for the green circular check while
  // its subtasks stay rendered beneath it.
  const doneMainRow = html.match(/<div class="progress-main-row">[\s\S]*?<\/div>/)?.[0] ?? "";
  const doneMainIcon = doneMainRow.match(/<svg class="progress-task-icon is-completed"[^>]*>[\s\S]*?<\/svg>/)?.[0] ?? "";
  assert.match(doneMainIcon, /class="progress-task-icon-fill"/);
  assert.match(doneMainIcon, /class="progress-task-icon-check"/);
  assert.doesNotMatch(doneMainRow, /progress-task-dot|progress-main-chevron|data-progress-chevron/);
  assert.doesNotMatch(html, /progress-task-dot|progress-main-chevron|data-progress-chevron/);
  assert.deepEqual(subtaskTitles(html), ["One", "Two"]);
  assert.match(html, /class="progress-task-icon is-completed"/);
  // All subtasks completed also swaps the icon and fades the title even before mainTask.status catches up.
  const subtasksDone = renderView({
    version: 2,
    mainTask: { title: "Wrap up the panel", status: "in_progress" },
    tasks: [
      { title: "One", status: "completed" },
      { title: "Two", status: "completed" },
    ],
    history: [],
  });
  assert.match(subtasksDone, /data-progress-main-complete="true"/);
  const subtasksDoneMainRow = subtasksDone.match(/<div class="progress-main-row">[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(subtasksDoneMainRow, /class="progress-task-icon is-completed"/);
  assert.doesNotMatch(subtasksDoneMainRow, /progress-task-dot|progress-main-chevron/);
  assert.deepEqual(subtaskTitles(subtasksDone), ["One", "Two"]);
  assert.doesNotMatch(html, /progress-panel-subtitle/);
  assert.match(html, /width:100%/);
  assert.equal(html.match(/data-progress-status="completed"/g)?.length, 2);
  assert.doesNotMatch(html, /data-progress-status="in_progress"/);
  assert.doesNotMatch(html, /data-progress-status="pending"/);
  assert.doesNotMatch(html, /progress-spinner/);
  assert.doesNotMatch(html, /progress-panel-ring is-active/);
  assert.doesNotMatch(html, /progress-panel-ring-active/);
  assert.doesNotMatch(html, /progress-panel-meter-active/);
  assert.doesNotMatch(html, /progress-panel-ring-fill/);
  assert.match(html, /progress-panel-ring-check/);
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
  assert.match(html, /aria-label="Progress 2 of 5 · Expand"/);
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
  assert.match(css, /\.progress-panel-header \{[^}]*position: relative;[^}]*height: 36px;/);
  assert.match(css, /\.progress-panel-toggle \{[^}]*padding: 0 35px 0 9px;/);
  assert.match(css, /\.progress-panel-minimize \{[^}]*position: absolute;[^}]*top: -1px;[^}]*right: -1px;[^}]*width: 38px;[^}]*height: 38px;/);
  // Header ring hit target: the whole 38x38 top-right corner square flush to the
  // panel's outer top/right edges, centred 19px from both edges (ring 21px centred
  // there; 26px halo inset 6px). Minimized: 38px circle flush to the panel's
  // top/right edges (centre 19px from those edges, outer circle tangent to the
  // top/right edges) holding the same 21px ring at the same position.
  assert.match(css, /\.progress-panel-minimize::before \{[^}]*position: absolute;[^}]*inset: 6px;[^}]*border-radius: 5px;/);
  assert.match(css, /\.progress-panel-minimize:hover::before \{\s*background: var\(--bg-hover\);\s*\}/);
  assert.match(css, /\.progress-panel-minimize:focus-visible::before \{\s*outline: 2px solid var\(--accent\);\s*outline-offset: 1px;\s*\}/);
  // No extra corner highlight: the hit target is communicated by its size and
  // the progress ring alone.
  assert.doesNotMatch(css, /\.progress-panel::after\s*\{/);
  assert.match(css, /\.progress-panel-ring \{\s*position: relative;\s*display: inline-flex;\s*flex: 0 0 auto;\s*width: 21px;\s*height: 21px;/);
  assert.match(css, /\.progress-panel\.is-minimized \{[^}]*width: 38px;[^}]*height: 38px;/);
  assert.match(css, /\.progress-panel\.is-minimized \{[^}]*border-radius: 999px;/);
  assert.doesNotMatch(css, /\.progress-panel\.is-minimized \{[^}]*transform:/);
  assert.match(css, /\.progress-panel\.is-minimized \.progress-panel-ring \{\s*width: 21px;\s*height: 21px;/);
  assert.match(css, /\.progress-panel\.is-minimized \.progress-panel-ring svg \{\s*width: 21px;\s*height: 21px;/);
  for (const mode of ["expanded", "collapsed", "minimized"]) {
    assert.match(renderView(PLAN, { mode }), /<svg width="21" height="21" viewBox="0 0 24 24">/, mode);
  }
});

test("the ring shows completed progress plus a breathing share for the active task", () => {
  const fourTasks = {
    version: 2,
    mainTask: { title: "Build the panel", status: "in_progress" },
    tasks: [
      { title: "Read the chat", status: "completed" },
      { title: "Draw the panel", status: "completed" },
      { title: "Add the tool", status: "in_progress" },
      { title: "Verify it", status: "pending" },
    ],
    history: [],
  };
  const html = renderView(fourTasks);
  assert.equal(ringClassName(html), "progress-panel-ring is-active is-active-slice");
  const ring = ringHtml(html);
  const completedCircle = circleTag(ring, "progress-panel-ring-fill");
  const activeCircle = circleTag(ring, "progress-panel-ring-active");
  assert.notEqual(completedCircle, "");
  assert.notEqual(activeCircle, "");
  const completedDash = dashPair(completedCircle);
  const activeDash = dashPair(activeCircle);
  assertClose(completedDash[0] / completedDash[1], 0.5, "completed share");
  assertClose(activeDash[0] / activeDash[1], 0.25, "active share");
  assertClose(activeDash[1], completedDash[1], "both arcs use the same circumference");
  assertClose(Number(attr(activeCircle, "stroke-dashoffset")), -completedDash[0], "active arc starts at the completed edge");
  assert.match(html, /class="progress-panel-meter is-active"/);
  assert.match(html, /class="progress-panel-meter-fill" style="width:50%"/);
  assert.match(html, /class="progress-panel-meter-active" style="left:50%;width:25%"/);

  // After the active task completes, the active slice disappears and 3/4 is solid.
  const doneOne = {
    ...fourTasks,
    tasks: fourTasks.tasks.map((task, index) => (index === 2 ? { ...task, status: "completed" } : task)),
  };
  const afterHtml = renderView(doneOne);
  assert.equal(ringClassName(afterHtml), "progress-panel-ring");
  assert.doesNotMatch(afterHtml, /progress-panel-ring-active/);
  assert.match(afterHtml, /class="progress-panel-meter"/);
  assert.doesNotMatch(afterHtml, /progress-panel-meter-active/);
  // Growth transitions run only while active, so a completed task settles at once
  // instead of snapping back to the old completed edge when no next task starts.
  assert.match(css, /\.progress-panel-ring\.is-active \.progress-panel-ring-fill \{\s*transition: stroke-dasharray 240ms ease;/);
  assert.match(css, /\.progress-panel-meter\.is-active \.progress-panel-meter-fill \{\s*transition: width 240ms ease;/);
  // Completed shares are the same --success green as the circular checks; active
  // shares are blue in every theme (--progress-active: #245bce light, #60a5fa dark).
  assert.match(css, /\.progress-panel-ring-fill \{[^}]*stroke: var\(--success\);/);
  assert.match(css, /\.progress-panel-ring-active \{[^}]*stroke: var\(--progress-active\);/);
  assert.match(css, /\.progress-panel-ring\.is-complete \{\s*color: var\(--success\);/);
  assert.match(css, /\.progress-panel-meter-fill \{\s*height: 100%;\s*border-radius: inherit;\s*background: var\(--success\);/);
  assert.match(css, /\.progress-panel-meter-active \{[^}]*background: var\(--progress-active\);/);
  assert.match(globalsCss, /:root \{[^}]*--progress-active: #245bce;/);
  assert.match(globalsCss, /html\.dark \{[^}]*--progress-active: #60a5fa;/);
  const afterCompleted = dashPair(circleTag(ringHtml(afterHtml), "progress-panel-ring-fill"));
  assertClose(afterCompleted[0] / afterCompleted[1], 0.75, "completed share after the task completes");
  assert.match(afterHtml, /class="progress-panel-meter-fill" style="width:75%"/);

  // Several in-progress tasks combine into one active share.
  const parallel = {
    version: 2,
    mainTask: { title: "Build the panel", status: "in_progress" },
    tasks: [
      { title: "One", status: "completed" },
      { title: "Two", status: "in_progress" },
      { title: "Three", status: "in_progress" },
      { title: "Four", status: "pending" },
    ],
    history: [],
  };
  const parallelHtml = renderView(parallel);
  assert.equal(ringClassName(parallelHtml), "progress-panel-ring is-active is-active-slice");
  const parallelRing = ringHtml(parallelHtml);
  const parallelCompleted = dashPair(circleTag(parallelRing, "progress-panel-ring-fill"));
  const parallelActive = dashPair(circleTag(parallelRing, "progress-panel-ring-active"));
  assertClose(parallelCompleted[0] / parallelCompleted[1], 0.25, "completed share with parallel work");
  assertClose(parallelActive[0] / parallelActive[1], 0.5, "combined active share");
  assertClose(Number(attr(circleTag(parallelRing, "progress-panel-ring-active"), "stroke-dashoffset")), -parallelCompleted[0], "parallel active arc starts at the completed edge");
  assert.match(parallelHtml, /class="progress-panel-meter-fill" style="width:25%"/);
  assert.match(parallelHtml, /class="progress-panel-meter-active" style="left:25%;width:50%"/);
});

test("a tiny active share falls back to breathing the whole ring", () => {
  const makePlan = (total, activeIndex = 0) => ({
    version: 2,
    mainTask: { title: "Tiny plan", status: "in_progress" },
    tasks: Array.from({ length: total }, (_, index) => ({
      title: `Task ${index + 1}`,
      status: index === activeIndex ? "in_progress" : "pending",
    })),
    history: [],
  });

  // 1 of 10 is exactly the 0.1 threshold, so the active slice still breathes.
  const ten = renderView(makePlan(10));
  assert.equal(ringClassName(ten), "progress-panel-ring is-active is-active-slice");
  const tenRing = ringHtml(ten);
  assert.equal(circleTag(tenRing, "progress-panel-ring-fill"), "", "no completed arc at 0 share");
  const tenActive = dashPair(circleTag(tenRing, "progress-panel-ring-active"));
  assertClose(tenActive[0] / tenActive[1], 0.1, "threshold active share");
  assert.match(ten, /class="progress-panel-meter-active" style="left:0%;width:10%"/);

  const eleven = renderView(makePlan(11));
  assert.equal(ringClassName(eleven), "progress-panel-ring is-active is-active-ring");
  const elevenRing = ringHtml(eleven);
  assert.notEqual(circleTag(elevenRing, "progress-panel-ring-active"), "", "the active arc is still drawn");
  const elevenActive = dashPair(circleTag(elevenRing, "progress-panel-ring-active"));
  assertClose(elevenActive[0] / elevenActive[1], 1 / 11, "1/11 active share");
  assertClose(meterActiveStyle(eleven).width, (1 / 11) * 100, "1/11 meter active width");
  assertClose(meterActiveStyle(eleven).left, 0, "1/11 meter active left");
  assert.notEqual(meterActiveStyle(eleven).tag, "", "the meter still shows the active share");

  const twenty = renderView(makePlan(20));
  assert.equal(ringClassName(twenty), "progress-panel-ring is-active is-active-ring");
  const twentyRing = ringHtml(twenty);
  assert.notEqual(circleTag(twentyRing, "progress-panel-ring-active"), "", "the active arc is still drawn");
  const twentyActive = dashPair(circleTag(twentyRing, "progress-panel-ring-active"));
  assertClose(twentyActive[0] / twentyActive[1], 0.05, "5% active share");
  assertClose(meterActiveStyle(twenty).width, 5, "5% meter active width");
  assert.notEqual(meterActiveStyle(twenty).tag, "", "the meter still pulses for a tiny share");

  // CSS: the slice breathes on its own arc, the fallback breathes the whole ring,
  // the meter active segment always pulses, and reduced motion keeps both visible at 0.55.
  assert.match(css, /\.progress-panel-ring\.is-active-slice \.progress-panel-ring-active \{\s*animation: progress-panel-active-breathe 1\.6s ease-in-out infinite;/);
  assert.match(css, /@keyframes progress-panel-active-breathe \{\s*0%,\s*100% \{\s*opacity: 0\.35;\s*\}\s*50% \{\s*opacity: 1;\s*\}\s*\}/);
  assert.match(css, /\.progress-panel-ring\.is-active-ring \{\s*animation: progress-panel-ring-breathe 1\.6s ease-in-out infinite;/);
  assert.match(css, /\.progress-panel-ring-active \{[^}]*opacity: 0\.55;[^}]*transition: stroke-dasharray 240ms ease, stroke-dashoffset 240ms ease;/);
  assert.match(css, /\.progress-panel-meter \{[^}]*position: relative;/);
  assert.match(css, /\.progress-panel-meter-active \{[^}]*opacity: 0\.55;[^}]*transition: left 240ms ease, width 240ms ease;[^}]*animation: progress-panel-active-breathe 1\.6s ease-in-out infinite;/);
  const reducedMotion = css.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(reducedMotion, /\.progress-panel-ring\.is-active-ring,\s*\.progress-panel-ring\.is-active-slice \.progress-panel-ring-active,\s*\.progress-panel-meter-active,\s*\.progress-spinner \{\s*animation: none;/);
  assert.match(reducedMotion, /\.progress-panel-ring\.is-active \.progress-panel-ring-fill,\s*\.progress-panel-ring-active,\s*\.progress-panel-meter\.is-active \.progress-panel-meter-fill,\s*\.progress-panel-meter-active \{\s*transition: none;/);
  assert.match(reducedMotion, /\.progress-panel-ring-active,\s*\.progress-panel-meter-active \{\s*opacity: 0\.55;/);
});

test("a completed main task with unfinished subtasks keeps the plan incomplete", () => {
  const html = renderView({
    version: 2,
    mainTask: { title: "Wrap up the panel", status: "completed" },
    tasks: [
      { title: "One", status: "completed" },
      { title: "Two", status: "in_progress" },
      { title: "Three", status: "pending" },
    ],
    history: [],
  });
  assert.match(html, /class="progress-panel(?=\s|")/);
  assert.doesNotMatch(html, /data-progress-complete="true"/);
  assert.doesNotMatch(html, /data-progress-main-complete/);
  assert.doesNotMatch(html, /class="progress-panel-ring is-complete/);
  assert.doesNotMatch(html, /progress-panel-ring-check/);
  assert.match(html, />1 of 3</);
  assert.equal(headerTitle(html), "Wrap up the panel");
  assert.match(html, /class="progress-panel-ring is-active is-active-slice"/);
  assert.match(html, /class="progress-spinner"/);
  assert.match(html, /data-progress-status="pending"/);
  const mainRow = html.match(/<div class="progress-main-row">[\s\S]*?<\/div>/)?.[0] ?? "";
  assert.match(mainRow, /<span class="progress-task-dot" aria-hidden="true"><\/span><svg class="progress-task-dot-mobile"/);
  assert.doesNotMatch(html, /progress-main-chevron|data-progress-chevron/);
  assert.doesNotMatch(html, /All done/);
});

test("an empty plan renders nothing", () => {
  assert.equal(renderView({ version: 2, tasks: [], history: [] }), "");
  assert.equal(renderView({ version: 1, tasks: [] }), "");
});

test("main task status is derived from its subtasks, not a stored status field", () => {
  const staleComplete = renderView({
    version: 2,
    mainTask: { title: "Ship the panel", status: "completed" },
    tasks: [{ title: "Still running", status: "in_progress" }],
    history: [],
  });
  assert.match(staleComplete, /data-progress-main-status="in_progress"/);
  assert.doesNotMatch(staleComplete, /data-progress-main-complete="true"/);
  assert.doesNotMatch(staleComplete, /data-progress-complete="true"/);

  const staleOpen = renderView({
    version: 2,
    mainTask: { title: "Ship the panel", status: "in_progress" },
    tasks: [{ title: "Finished", status: "completed" }],
    history: [],
  });
  assert.match(staleOpen, /data-progress-main-status="completed"/);
  assert.match(staleOpen, /data-progress-main-complete="true"/);
  assert.match(staleOpen, /data-progress-complete="true"/);
});

test("the card list draws the same plan-ordered rows for an update_progress call", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressTaskList, {
        progress: { mainTask: PLAN.mainTask, tasks: PLAN.tasks, history: [] },
        className: "progress-card-list",
      }),
    ),
  );
  assert.match(html, /progress-tasks progress-card-list/);
  assert.match(html, /progress-main-title">Ship the panel</);
  assert.doesNotMatch(html, /progress-history-list/);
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
