import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");
const { I18nProvider } = await jiti.import("@/hooks/useI18n");
const { ContextPanelView } = await jiti.import("./ContextPanel.tsx");
const { contextCopy, contextText } = await jiti.import("@/lib/context-panel/copy");
const { timelineColumns, columnTooltip, compactionTag, compactionTooltip, fitAreas } = await jiti.import("./context-panel/TimelineCard.tsx");
const { filterBrowserItems } = await jiti.import("./context-panel/BrowserCard.tsx");
const { filterFiles, sortFiles } = await jiti.import("./context-panel/FilesCard.tsx");
const { filterCommands, sortCommands, topPrograms } = await jiti.import("./context-panel/CommandsCard.tsx");
const { eventLabel } = await jiti.import("./context-panel/EventsCard.tsx");
const { CAT_COLOR } = await jiti.import("./context-panel/shared.tsx");
const { ROW_COLOR } = await jiti.import("./context-panel/TokensCard.tsx");

/** One fixed PanelProps: two categories in the live window, two steps and one file/command. */
function fixture(overrides = {}) {
  const steps = overrides.steps ?? [
    {
      i: 0, ts: 1_700_000_000_000, turn: 0, prompt: 100, fresh: 40, cache: 60, output: 20, reasoning: null,
      cost: 0.0012, jump: null, spanMs: null, cats: [50, 0, 0, 0, 50, 0, 0, 0, 0], user: "hello", reply: null,
      tools: ["bash"], entered: "user ≈13 · bash call ≈10", flags: [],
    },
    {
      i: 1, ts: 1_700_000_001_500, turn: 0, prompt: 150, fresh: 20, cache: 130, output: 30, reasoning: null,
      cost: 0.0018, jump: 50, spanMs: 1_500, cats: [50, 0, 0, 0, 50, 0, 0, 30, 0], user: "hello", reply: "done",
      tools: [], entered: "bash result ≈30", flags: ["compaction"],
    },
    {
      i: 2, ts: 1_700_000_003_000, turn: 1, prompt: 120, fresh: 40, cache: 80, output: 10, reasoning: 5,
      cost: 0.001, jump: -30, spanMs: 1_500, cats: [50, 0, 0, 0, 70, 0, 0, 0, 0], user: "next", reply: "ok",
      tools: ["read"], entered: "user ≈4 · read call ≈9", flags: ["model"],
    },
  ];
  return {
    v: 2,
    at: 1_700_000_010_000,
    session: { id: "s1", name: "Fixture session", cwd: "/tmp/project" },
    model: { id: "m1", provider: "p", contextWindow: 100_000, maxOutput: 8_000 },
    thinking: "high",
    usage: { tokens: 4_500, percent: 4.5 },
    compaction: { enabled: true, reserve: 20_000 },
    current: {
      buckets: [
        { key: "system", tokens: 200 },
        { key: "user", tokens: 120 },
        { key: "toolResults", tokens: 80 },
      ],
      total: 400,
    },
    tokens: {
      prompt: 370,
      fresh: 100,
      cacheRead: 270,
      cacheWrite: 0,
      output: 60,
      reasoning: 5,
      total: 430,
      cost: 0.004,
      cacheHit: 0.73,
      promptShares: [
        { key: "system", share: 0.5 },
        { key: "user", share: 0.5 },
      ],
      outputShares: [
        { key: "reasoning", share: 0.1 },
        { key: "answer", share: 0.6 },
        { key: "toolCalls", share: 0.3 },
      ],
    },
    stats: {
      turns: 2, steps: 3, inputs: 2, toolCalls: 2, toolErrors: 1, compactions: 1, modelSwitches: 1,
      cost: 0.004, activeMs: 4_500, elapsedMs: 3_000,
    },
    timing: { modelMs: 3_000, toolMs: 1_000, otherMs: 500, modelCalls: 2, toolRuns: 1 },
    steps,
    droppedSteps: 0,
    events: [
      { step: 1, kind: "compaction", ts: 1_700_000_001_000, value: "compaction", tokensBefore: 9_000, delta: 1_200 },
      { step: 2, kind: "model", ts: 1_700_000_002_500, value: "p/m2", tokensBefore: null, delta: null },
    ],
    files: [
      {
        path: "/tmp/project/a.txt", reads: 1, writes: 1, searches: 0, added: 3, removed: 1, lastStep: 1,
        ops: [{ kind: "read", step: 0, ok: true, note: "" }, { kind: "edit", step: 1, ok: false, note: "+3/−1" }],
      },
    ],
    commands: [
      { command: "ls -la", program: "ls", step: 0, ok: true, exitCode: 0, ms: 12, note: "ok" },
      { command: "false", program: "false", step: 1, ok: false, exitCode: 2, ms: 30, note: "exit 2" },
    ],
    browser: {
      selected: null,
      label: "Live",
      items: [
        { key: "0", cat: "system", label: "preamble", meta: "800 chars", tokens: 200, body: "system body", step: 0 },
        { key: "1", cat: "user", label: "hello", meta: null, tokens: 50, body: "hello body", step: 0 },
        { key: "2", cat: "toolResults", label: "bash result", meta: "done", tokens: 80, body: "result body", step: 1 },
      ],
      total: 3,
      truncated: false,
      diffs: [],
      approximate: false,
    },
    ...overrides,
  };
}

function renderView(props, selected = null) {
  return renderToStaticMarkup(
    React.createElement(
      I18nProvider,
      null,
      React.createElement(ContextPanelView, {
        props,
        selected,
        onSelectStep() {},
        onRefresh() {},
      }),
    ),
  );
}

function attrs(markup, name) {
  return [...markup.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g"))]
    .map(([, body]) => Object.fromEntries([...body.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));
}

test("the head names the model, window, thinking level and session, and has no language toggle", () => {
  const html = renderView(fixture());
  const [head] = attrs(html, "header");
  assert.equal(head["data-ci"], "head");
  assert.match(html, /<h1 class="ci-title">Context insight<\/h1>/);
  assert.match(html, /<b>p\/m1<\/b>/);
  assert.match(html, /window 100k/);
  assert.match(html, /thinking high/);
  assert.match(html, /Fixture session/);
  assert.match(html, /data-ci="refresh"[^>]*title="Refresh"/);
  assert.doesNotMatch(html, /data-ci="lang"/);
  assert.match(html, /<p class="ci-foot">Composition is a chars\/4 estimate/);
});

test("the waiting and error states use the panel's copy", () => {
  const waiting = renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(ContextPanelView, { props: null, selected: null, onSelectStep() {}, onRefresh() {} })),
  );
  assert.match(waiting, /Waiting for session data…/);
  assert.doesNotMatch(waiting, /data-ci="stats"/);
  const failed = renderToStaticMarkup(
    React.createElement(I18nProvider, null, React.createElement(ContextPanelView, { props: null, selected: null, error: "boom", onSelectStep() {}, onRefresh() {} })),
  );
  assert.match(failed, /Could not load the panel: boom/);
});

test("all nine cards render with their data-ci hooks and measured/estimated figures", () => {
  const html = renderView(fixture());
  for (const hook of ["stats", "tokens", "timing", "current", "timeline", "browser", "events", "files", "commands"]) {
    assert.ok(html.includes(`data-ci="${hook}"`), `missing card ${hook}`);
  }
  for (const hook of ["stat", "jump", "tokens-total", "tokens-row", "timing-seg", "timing-row", "occ-pct", "occ-abs", "current-bar", "current-seg", "reserve", "out-reserve", "legend-row", "grain", "mode", "overview", "brief", "brief-legend", "browser-label", "browser-est", "browser-actual", "browser-pick", "browser-prev", "browser-prev-turn", "browser-next", "browser-live", "browser-view", "browser-filter", "browser-sort", "browser-bar", "dna", "browser-group", "browser-group-head", "browser-item", "browser-item-head", "event-chip", "event", "file-chip", "file-filter", "file-sort", "file-row", "command-all", "command-failed", "command-slow", "command-kpi", "command-filter", "command-sort", "command-row"]) {
    assert.ok(html.includes(`data-ci="${hook}"`), `missing hook ${hook}`);
  }

  // Stats tiles and measured duration/money.
  const stats = attrs(html, "div").filter((el) => el["data-ci"] === "stat");
  assert.deepEqual(stats.map((el) => el["data-stat"]), ["turns", "steps", "inputs", "toolCalls", "toolErrors", "cost"]);
  assert.match(html, /<b>\$0\.0040<\/b>/);
  assert.match(html, /4\.5s/);

  // Token totals and the billed legend keep ≈ on estimates and the measured total bare.
  assert.match(html, /data-ci="tokens-total">430</);
  assert.match(html, /data-ci="tokens-row" data-cat="system"[\s\S]{0,240}?≈185[\s\S]{0,120}?43\.0%<\/span>/);
  assert.match(html, /data-ci="tokens-row" data-cat="toolCalls"[\s\S]{0,240}?≈18[\s\S]{0,120}?4\.2%<\/span>/);
  assert.match(html, /cache hit 73\.0%/);

  // Current context: measured occupancy and category legend.
  assert.match(html, /data-ci="occ-pct">4\.5%</);
  assert.match(html, /data-ci="occ-abs">4\.5k \/ 100k</);
  assert.match(html, /data-ci="current-bar" data-total="400" data-window="100000" data-reserve="20000"/);
  assert.match(html, /data-ci="reserve"/);
  assert.match(html, /data-ci="out-reserve"/);
  assert.match(html, /data-ci="legend-row" data-cat="user"/);

  // Browser: live label, search/sort/DNA controls and grouped items.
  assert.match(html, /data-ci="browser-label">Live window</);
  // Estimated is the whole window snapshot estimate (current.total), not the sum of listed rows.
  assert.match(html, /data-ci="browser-est">Estimated ≈400</);
  assert.match(html, /data-ci="browser-actual">Actual 4\.5k</);
  assert.match(html, /data-ci="browser-filter"[^>]*placeholder="Search…"/);
  assert.match(html, /data-ci="browser-sort"/);
  assert.match(html, /data-ci="dna"[^>]*aria-pressed="false"/);
  assert.match(html, /data-ci="browser-group" data-cat="system"/);
  assert.match(html, /data-ci="browser-item" data-key="0" data-cat="system"/);

  // Events, files and commands.
  assert.match(html, /data-ci="event-chip" data-kind="compaction"[^>]*>Compact 1</);
  assert.match(html, /data-ci="event" data-kind="compaction" data-step="1"/);
  assert.match(html, /data-ci="file-chip" data-kind="read"/);
  assert.match(html, /data-ci="file-row" data-path="\/tmp\/project\/a\.txt"/);
  assert.match(html, /data-ci="command-failed"[^>]*aria-pressed="false">failed 1</);
  assert.match(html, /data-ci="command-row" data-program="ls"/);
  assert.match(html, /false×1/);
});

test("a pinned step shows its detail with measured prompt and ≈ estimate", () => {
  const base = fixture();
  const props = {
    ...base,
    browser: {
      ...base.browser,
      selected: 1,
      label: "Step 2",
      diffs: [{ cat: "toolResults", delta: 30, added: 0, removed: 0 }],
    },
  };
  const html = renderView(props, 1);
  assert.match(html, /data-ci="chart" data-overview="true"/);
  assert.match(html, /data-ci="fit-pin"/);
  assert.match(html, /data-ci="fit-readout">Step 2 · 150</);
  assert.match(html, /data-ci="brief" data-step="1"/);
  assert.match(html, /data-ci="detail" data-step="1"/);
  assert.match(html, /data-ci="detail-step">Step 2 · /);
  assert.match(html, /<span>prompt<\/span><b>150 actual<\/b>/);
  assert.match(html, /<span>estimated<\/span><b>≈/);
  assert.match(html, /data-ci="browser-label">Step 2</);
  // Pinned: the estimated cats sum of the step (130) against its measured prompt (150).
  assert.match(html, /data-ci="browser-est">Estimated ≈130</);
  assert.match(html, /data-ci="browser-actual">Actual 150</);
  assert.match(html, /data-ci="browser-next"/);
});

test("browser filters, sort orders and DNA mode stay pure and predictable", () => {
  const { items } = fixture().browser;
  const bySize = filterBrowserItems(items, { catFocus: null, filter: "", sort: "size" });
  assert.deepEqual(bySize.map((item) => item.tokens), [200, 80, 50]);
  const byOrder = filterBrowserItems(items, { catFocus: null, filter: "", sort: "order" });
  assert.deepEqual(byOrder.map((item) => item.key), ["0", "1", "2"]);
  const byName = filterBrowserItems(items, { catFocus: null, filter: "", sort: "name" });
  assert.deepEqual(byName.map((item) => item.label), ["bash result", "hello", "preamble"]);
  const focused = filterBrowserItems(items, { catFocus: "user", filter: "", sort: "size" });
  assert.deepEqual(focused.map((item) => item.cat), ["user"]);
  const searched = filterBrowserItems(items, { catFocus: null, filter: "result body", sort: "order" });
  assert.deepEqual(searched.map((item) => item.key), ["2"]);
});

test("timeline columns fold steps and turns and carry deltas", () => {
  const steps = fixture().steps;
  const perStep = timelineColumns(steps, "step");
  assert.deepEqual(perStep.map((column) => column.label), [1, 2, 3]);
  assert.deepEqual(perStep.map((column) => column.deltaPrompt), [null, 50, -30]);
  assert.equal(perStep[1].up, 30);
  assert.equal(perStep[1].down, 0);
  assert.equal(perStep[2].down, 30);
  assert.deepEqual(perStep[1].flags, ["compaction"]);

  const perTurn = timelineColumns(steps, "turn");
  assert.equal(perTurn.length, 2);
  assert.deepEqual(perTurn.map((column) => column.key), [0, 1]);
  assert.equal(perTurn[0].prompt, 150, "a turn column uses its newest step");
  assert.equal(perTurn[0].step.i, 1);
  assert.equal(perTurn[1].deltaPrompt, -30);

  const text = contextText(contextCopy("en"));
  assert.match(columnTooltip(perStep[0], text), /^Step 1 · /);
  assert.match(columnTooltip(perStep[1], text), /vs previous \+50/);

  // A request whose provider usage was all zeros draws at its estimated window instead of a
  // zero-height gap, and carries no bogus "vs previous" jump.
  const withZero = [...steps, { ...steps[2], i: 3, prompt: 0, cats: [50, 0, 0, 0, 70, 0, 0, 0, 0] }];
  const zeroCols = timelineColumns(withZero, "step");
  assert.equal(zeroCols[3].prompt, 0);
  assert.equal(zeroCols[3].value, 120);
  assert.equal(zeroCols[3].deltaPrompt, null);
  assert.match(columnTooltip(zeroCols[3], text), /prompt ≈120 \(estimated\)/);
});

test("compaction events draw a labelled marker and a drop line in the timeline", () => {
  const html = renderView(fixture());
  assert.match(html, /data-ci="compaction-line" data-step="1"/);
  assert.match(html, /data-ci="compaction-flag" data-step="1" title="Compact · before ≈9k · \+1\.2k">⤓ Compact \+1\.2k</);
  // Overview draws the compaction marker and line without the scrolling bar glyph span.
  assert.equal(html.includes('data-ci="flag"'), false);

  const pinned = renderView(fixture(), 1);
  assert.match(pinned, /data-ci="compaction-detail"[^>]*>⤓ Compact · before ≈9k · \+1\.2k</);

  const text = contextText(contextCopy("en"));
  assert.equal(compactionTag(fixture().events[0], text), "Compact +1.2k");
  assert.equal(compactionTooltip(fixture().events[0], text), "Compact · before ≈9k · +1.2k");
});

test("the timeline opens in overview with the whole-range fit chart selected", () => {
  const html = renderView(fixture());
  const overviewButton = attrs(html, "button").find((el) => el["data-ci"] === "overview");
  assert.equal(overviewButton?.["aria-pressed"], "true");
  assert.match(html, /data-ci="chart" data-overview="true"/);
  assert.match(html, /<svg class="ci-fit-svg"/);
  assert.match(html, /data-ci="compaction-flag" data-step="1"/);
  // Overview replaces the scrolling bars, step marks and glyph flags.
  for (const hook of ["bar", "seg", "flag", "mark"]) {
    assert.equal(html.includes(`data-ci="${hook}"`), false, `overview should not render ${hook}`);
  }
});

test("the timeline overview fits the whole range as stacked vector areas", () => {
  const columns = timelineColumns(fixture().steps, "step");
  const total = fitAreas(columns, "total", 100, 112);
  assert.ok(total.length >= 2, "stacked bands for the categories present");
  assert.ok(total.every((area) => area.half === null));
  assert.ok(total.some((area) => area.cat === "user"));
  assert.ok(total.some((area) => area.cat === "toolResults"));
  for (const area of total) {
    const nums = area.points.split(/[ ,]+/).map(Number);
    assert.ok(nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 112), "points stay inside the viewBox");
  }
  const delta = fitAreas(columns, "delta", 100, 112);
  assert.ok(delta.some((area) => area.half === "up"), "positive changes above the midline");
  assert.ok(delta.some((area) => area.half === "down"), "negative changes below the midline");
  // Overview replaces the scrolling bars; the old separate ribbon strip is gone.
  const html = renderView(fixture());
  assert.equal(html.includes('data-ci="ribbon"'), false);
});

test("file and command filters narrow by kind, query and failures", () => {
  const files = fixture().files;
  assert.equal(filterFiles(files, "all", "").length, 1);
  assert.equal(filterFiles(files, "read", "").length, 1);
  assert.equal(filterFiles(files, "searched", "").length, 0);
  assert.equal(filterFiles(files, "written", "a.txt").length, 1);
  assert.equal(filterFiles(files, "written", "nope").length, 0);

  const commands = fixture().commands;
  assert.equal(filterCommands(commands, false, "").length, 2);
  assert.deepEqual(filterCommands(commands, true, "").map((run) => run.program), ["false"]);
  assert.deepEqual(filterCommands(commands, false, "ls -la").map((run) => run.program), ["ls"]);
  assert.deepEqual(topPrograms([...commands, { ...commands[0], step: 3 }]), [["ls", 2], ["false", 1]]);

  const sortedFiles = [
    { path: "/x/zeta.txt", reads: 0, writes: 2, searches: 0, added: 1, removed: 0, lastStep: 1, ops: [] },
    { path: "/y/alpha.txt", reads: 1, writes: 0, searches: 1, added: 5, removed: 2, lastStep: 3, ops: [] },
  ];
  assert.deepEqual(sortFiles(sortedFiles, "active").map((file) => file.path), ["/y/alpha.txt", "/x/zeta.txt"]);
  assert.deepEqual(sortFiles(sortedFiles, "lines").map((file) => file.path), ["/y/alpha.txt", "/x/zeta.txt"]);
  assert.deepEqual(sortFiles(sortedFiles, "latest").map((file) => file.path), ["/y/alpha.txt", "/x/zeta.txt"]);
  assert.deepEqual(sortFiles(sortedFiles, "path").map((file) => file.path), ["/x/zeta.txt", "/y/alpha.txt"]);
  assert.deepEqual(sortFiles(sortedFiles, "name").map((file) => file.path), ["/y/alpha.txt", "/x/zeta.txt"]);

  const sortedRuns = [
    { ...commands[0], command: "slow one", program: "slow", step: 0, ms: 1500 },
    { ...commands[1], command: "quick one", program: "quick", step: 2, ms: 10 },
  ];
  assert.deepEqual(sortCommands(sortedRuns, "latest").map((run) => run.program), ["quick", "slow"]);
  assert.deepEqual(sortCommands(sortedRuns, "slowest").map((run) => run.program), ["slow", "quick"]);
});

test("event labels combine kind, value, size and delta with estimates marked ≈", () => {
  const text = contextText(contextCopy("en"));
  assert.equal(eventLabel(fixture().events[0], text), "Compact · compaction · before ≈9k · +1.2k");
  assert.equal(eventLabel(fixture().events[1], text), "Model · p/m2");
  const zh = contextText(contextCopy("zh-CN"));
  assert.equal(eventLabel(fixture().events[1], zh), "模型切换 · p/m2");
});

test("category colours follow the dsh-context palette", () => {
  assert.deepEqual(CAT_COLOR, {
    system: "#615fff",
    skills: "#ff6900",
    tools: "#fe9a00",
    injected: "#ad46ff",
    user: "#00c950",
    assistant: "#2b7fff",
    toolCalls: "#8e51ff",
    toolResults: "#00bba7",
    images: "#90a1b9",
  });
  assert.equal(ROW_COLOR.toolCalls, "#00bba7", "Tool Calls teal, as dsh folds it");
  assert.equal(ROW_COLOR.assistant, "#f6339a", "Answers pink");
  assert.equal(ROW_COLOR.reasoning, "#8e51ff", "Reasoning violet");
  assert.equal(ROW_COLOR.system, CAT_COLOR.system);
});

test("every locale copy table has the same keys and an interpolating text helper", () => {
  const base = contextCopy("en");
  for (const locale of ["en", "zh-CN", "zh-TW", "ko", "ru"]) {
    const table = contextCopy(locale);
    assert.deepEqual(Object.keys(table).sort(), Object.keys(base).sort(), `copy keys for ${locale}`);
  }
  const zh = contextText(contextCopy("zh-CN"));
  assert.equal(zh("dropped", { n: 3 }), "更早的 3 步未在图上");
  assert.equal(zh("waiting"), "等待会话数据…");
  const ru = contextText(contextCopy("ru"));
  assert.equal(ru("openStep", { n: 2 }), "Шаг 2");
});
