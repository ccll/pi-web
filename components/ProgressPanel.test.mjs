import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ProgressPanelView, ProgressTaskList } = await jiti.import("./ProgressPanel.tsx");
const { progressCopy, progressText } = await jiti.import("@/lib/progress-copy.ts");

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
      React.createElement(ProgressPanelView, { progress, collapsed: false, onToggle: () => {}, ...props }),
    ),
  );
}

test("renders the expanded panel grouped into in-progress, upcoming and completed sections", () => {
  const html = renderView();
  assert.match(html, /data-progress-panel/);
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /data-progress-collapsed/);
  assert.match(html, />2 of 5</);
  assert.match(html, /width:40%/);
  assert.match(html, />Draw the panel<\/span>/);
  assert.match(html, /Ship the panel/);
  const active = html.indexOf('data-progress-group="in_progress"');
  const pending = html.indexOf('data-progress-group="pending"');
  const completed = html.indexOf('data-progress-group="completed"');
  assert.ok(active > 0 && pending > active && completed > pending, "sections follow active, upcoming, completed");
  assert.match(html, /data-progress-group="completed"[^>]*>[\s\S]*?Read the chat/);
  assert.match(html, /data-progress-group="pending"[^>]*>[\s\S]*?Add the tool/);
  assert.match(html, /aria-label="In progress"/);
  assert.match(html, /aria-label="Up next"/);
  assert.match(html, /aria-label="Completed"/);
  assert.equal(html.match(/class="progress-spinner"/g)?.length, 1);
  assert.equal(html.match(/data-progress-status="completed"/g)?.length, 2);
  assert.equal(html.match(/data-progress-status="pending"/g)?.length, 2);
});

test("a collapsed panel keeps the header and hides the task list", () => {
  const html = renderView(PLAN, { collapsed: true });
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /data-progress-collapsed="true"/);
  assert.match(html, />2 of 5</);
  assert.doesNotMatch(html, /data-progress-group/);
  assert.doesNotMatch(html, /progress-panel-body/);
  assert.doesNotMatch(html, /Add the tool/);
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
  assert.match(html, /width:100%/);
  assert.match(html, /aria-label="Completed"/);
  assert.doesNotMatch(html, /aria-label="In progress"/);
  assert.doesNotMatch(html, /aria-label="Up next"/);
});

test("an empty plan renders nothing", () => {
  assert.equal(renderView({ version: 1, tasks: [] }), "");
});

test("the card list draws the same grouped rows for an update_progress call", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ProgressTaskList, { progress: PLAN, className: "progress-card-list" }),
    ),
  );
  assert.match(html, /progress-task-sections progress-card-list/);
  assert.match(html, /Ship the panel/);
  assert.match(html, /data-progress-group="in_progress"/);
  assert.match(html, /data-progress-group="pending"/);
  assert.match(html, /data-progress-group="completed"/);
});

test("every locale copy table has the same keys and interpolates the count", () => {
  const base = progressCopy("en");
  for (const locale of ["en", "zh-CN", "zh-TW", "ko", "ru"]) {
    const table = progressCopy(locale);
    assert.deepEqual(Object.keys(table).sort(), Object.keys(base).sort(), locale);
    assert.equal(progressText(table)("count", { done: 2, total: 5 }).includes("2"), true, locale);
    assert.equal(progressText(table)("title").length > 0, true, locale);
  }
  assert.equal(progressText(progressCopy("zh-CN"))("count", { done: 2, total: 5 }), "2/5");
  assert.equal(progressText(progressCopy("en"))("count", { done: 2, total: 5 }), "2 of 5");
});
