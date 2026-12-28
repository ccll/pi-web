// Fork-only features: native progress panel, context insight panel, git history
// panel, per-session right-panel workspaces, and the sidebar browser panel.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { showSidebarFiles, showSidebarSessions } from "./sidebar.mjs";

const PROGRESS_ID = "e2e-progress-session";
const CONTEXT_ID = "e2e-context-session";
const GIT_ID = "e2e-git-history-session";

function entryMessage(id, parentId, role, content, extra = {}, timestamp) {
  return {
    type: "message",
    id,
    parentId,
    timestamp,
    message: { role, content, ...extra },
  };
}

function progressEntry(id, parentId, data, timestamp) {
  return { type: "custom", id, parentId, timestamp, customType: "pi-web:progress", data };
}

function writeSessionFile(sessionDir, id, cwd, entries, timestamp) {
  const header = { type: "session", version: 3, id, timestamp, cwd };
  writeFileSync(
    join(sessionDir, `2026-08-23T00-00-00-000Z_${id}.jsonl`),
    [header, ...entries].map((entry) => JSON.stringify(entry)).join("\n") + "\n",
  );
}

function runGit(repo, args, date) {
  return execFileSync("git", args, {
    cwd: repo,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}),
    },
  }).trim();
}

function createGitFixture(agentDir, sessionDir, timestamp) {
  const repo = join(agentDir, "git-project");
  mkdirSync(join(repo, "src"), { recursive: true });
  mkdirSync(join(repo, "docs"), { recursive: true });
  runGit(repo, ["init", "-b", "main"]);
  runGit(repo, ["config", "user.name", "E2E"]);
  runGit(repo, ["config", "user.email", "e2e@example.invalid"]);
  runGit(repo, ["config", "commit.gpgsign", "false"]);

  writeFileSync(join(repo, "README.md"), "# E2E Git Fixture\n");
  writeFileSync(join(repo, "src", "app.ts"), "export const value = 1;\n");
  runGit(repo, ["add", "-A"]);
  const initial = runGit(repo, ["commit", "-m", "Initial commit"], "2026-08-21T10:00:00Z");
  assert.match(initial, /Initial commit/);

  runGit(repo, ["checkout", "-b", "feature/side"]);
  writeFileSync(join(repo, "side.txt"), "side branch\n");
  runGit(repo, ["add", "-A"]);
  const side = runGit(repo, ["commit", "-m", "Side branch work"], "2026-08-21T11:00:00Z");
  assert.match(side, /Side branch work/);

  runGit(repo, ["checkout", "main"]);
  writeFileSync(join(repo, "src", "app.ts"), "export const value = 2;\nexport const added = true;\n");
  writeFileSync(join(repo, "docs", "notes.md"), "History notes\n");
  runGit(repo, ["add", "-A"]);
  const latest = runGit(repo, ["commit", "-m", "Add app and notes"], "2026-08-21T12:00:00Z");
  assert.match(latest, /Add app and notes/);
  runGit(repo, ["tag", "v1.0"]);
  const head = runGit(repo, ["rev-parse", "HEAD"]);

  writeSessionFile(sessionDir, GIT_ID, repo, [
    entryMessage("git-u0", null, "user", "Git history request", {}, timestamp),
    entryMessage("git-a0", "git-u0", "assistant", [{ type: "text", text: "Git history reply" }], {}, timestamp),
  ], timestamp);
  return { repo, head };
}

/** Seed the fork-only e2e sessions before the server starts its catalogue scan. */
export function createForkFixtures({ agentDir, sessionDir, timestamp }) {
  // Fork sessions live in the git fixture project so the main project group
  // keeps the session count its navigation checks assume.
  const git = createGitFixture(agentDir, sessionDir, timestamp);
  const forkCwd = git.repo;
  const progressTimestamp = (minutes) => new Date(Date.parse(timestamp) + minutes * 60_000).toISOString();
  const progressCall = (callId) => [
    { type: "toolCall", id: callId, name: "update_progress", arguments: {} },
  ];
  const toolResult = (id, parentId, callId, text, ts) => entryMessage(
    id,
    parentId,
    "toolResult",
    [{ type: "text", text }],
    { toolCallId: callId, toolName: "update_progress", isError: false },
    ts,
  );

  const progressEntries = [
    entryMessage("p-u0", null, "user", "Progress user request", {}, progressTimestamp(0)),
    entryMessage("p-call1", "p-u0", "assistant", progressCall("p-t1"), {}, progressTimestamp(1)),
    progressEntry("p-progress-1", "p-call1", {
      version: 2,
      mainTask: { title: "Main A", status: "in_progress" },
      tasks: [
        { title: "Task A", status: "in_progress" },
        { title: "Task B", status: "pending" },
      ],
      history: [{ title: "Archived block", status: "completed", completed: 1, total: 1 }],
      updatedAt: progressTimestamp(2),
    }, progressTimestamp(2)),
    toolResult("p-tr1", "p-progress-1", "p-t1", "Progress updated", progressTimestamp(2)),
    entryMessage("p-work1", "p-tr1", "assistant", [{ type: "text", text: "First work chunk" }], {}, progressTimestamp(3)),
    entryMessage("p-call2", "p-work1", "assistant", progressCall("p-t2"), {}, progressTimestamp(4)),
    progressEntry("p-progress-2", "p-call2", {
      version: 2,
      mainTask: { title: "Main A", status: "completed" },
      tasks: [
        { title: "Task A", status: "completed" },
        { title: "Task B", status: "completed" },
      ],
      history: [{ title: "Archived block", status: "completed", completed: 1, total: 1 }],
      updatedAt: progressTimestamp(5),
    }, progressTimestamp(5)),
    toolResult("p-tr2", "p-progress-2", "p-t2", "Progress updated", progressTimestamp(5)),
    entryMessage("p-work2", "p-tr2", "assistant", [{ type: "text", text: "Second work chunk" }], {}, progressTimestamp(6)),
    entryMessage("p-u1", "p-work2", "user", "Second request", {}, progressTimestamp(7)),
    entryMessage("p-call3", "p-u1", "assistant", progressCall("p-t3"), {}, progressTimestamp(8)),
    progressEntry("p-progress-3", "p-call3", {
      version: 2,
      mainTask: { title: "Main B", status: "in_progress" },
      tasks: [
        { title: "Task C", status: "in_progress" },
        { title: "Task D", status: "pending" },
      ],
      history: [
        { title: "Archived block", status: "completed", completed: 1, total: 1 },
        { title: "Main A", status: "completed", completed: 2, total: 2 },
      ],
      updatedAt: progressTimestamp(9),
    }, progressTimestamp(9)),
    toolResult("p-tr3", "p-progress-3", "p-t3", "Progress updated", progressTimestamp(9)),
    entryMessage("p-work3", "p-tr3", "assistant", [{ type: "text", text: "Third work chunk" }], {}, progressTimestamp(10)),
  ];
  for (let i = 0; i < 60; i++) {
    const previous = progressEntries.at(-1).id;
    progressEntries.push(entryMessage(
      `p-fill-${i}`,
      previous,
      i % 2 === 0 ? "user" : "assistant",
      `Progress filler ${String(i + 1).padStart(2, "0")}`,
      {},
      progressTimestamp(11 + i),
    ));
  }
  writeSessionFile(sessionDir, PROGRESS_ID, forkCwd, progressEntries, timestamp);

  const contextEntries = [
    entryMessage("ctx-sys", null, "system", "", {
      sections: { preamble: "You are a test assistant." },
      toolsAdded: [{
        name: "bash",
        description: "Run shell commands",
        parameters: { type: "object", properties: { command: { type: "string" } } },
      }],
      timestamp: Date.parse(timestamp),
    }, timestamp),
    entryMessage("ctx-u1", "ctx-sys", "user", "Inspect context panel", { timestamp: Date.parse(timestamp) + 1000 }, timestamp),
    entryMessage("ctx-a1", "ctx-u1", "assistant", [
      { type: "text", text: "Running a command." },
      { type: "toolCall", id: "ctx-t1", name: "bash", arguments: { command: "ls -la" } },
    ], {
      provider: "test",
      model: "E2E Model",
      timestamp: Date.parse(timestamp) + 2000,
      usage: { input: 100, output: 20, cacheRead: 200, cacheWrite: 0, cost: { total: 0.001 } },
    }, timestamp),
    entryMessage("ctx-tr1", "ctx-a1", "toolResult", [{ type: "text", text: "file.txt" }], {
      toolCallId: "ctx-t1",
      toolName: "bash",
      isError: false,
      timestamp: Date.parse(timestamp) + 3000,
    }, timestamp),
    entryMessage("ctx-u2", "ctx-tr1", "user", "Second look", { timestamp: Date.parse(timestamp) + 4000 }, timestamp),
    entryMessage("ctx-a2", "ctx-u2", "assistant", [{ type: "text", text: "Panel answer" }], {
      provider: "test",
      model: "E2E Model",
      timestamp: Date.parse(timestamp) + 5000,
      usage: { input: 150, output: 40, cacheRead: 300, cacheWrite: 0, cost: { total: 0.002 } },
    }, timestamp),
  ];
  writeSessionFile(sessionDir, CONTEXT_ID, forkCwd, contextEntries, timestamp);

  return {
    progressId: PROGRESS_ID,
    contextId: CONTEXT_ID,
    gitId: GIT_ID,
    gitRepo: git.repo,
    gitHead: git.head,
    sessionIds: [PROGRESS_ID, CONTEXT_ID, GIT_ID],
  };
}

function collectPageErrors(page, base) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (event) => {
    if (event.type() !== "error") return;
    // Closing a browser tab or switching sessions aborts the intentional CDP
    // stream/poll fetches and in-flight agent reads; Chromium reports those as
    // console resource errors and the client logs a caught failed fetch.
    if (/Failed to load resource: net::ERR_(ABORTED|NETWORK_CHANGED)/.test(event.text())) return;
    if (/^Failed to load (tools|project trust): TypeError: Failed to fetch/.test(event.text())) return;
    errors.push(event.text());
  });
  page.on("response", (response) => {
    if (response.url().startsWith(base) && response.status() >= 500) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  return errors;
}

async function ensureSidebar(page) {
  const showSidebar = page.getByRole("button", { name: "Show sidebar", exact: true });
  if (await showSidebar.isVisible()) await showSidebar.click();
}

function sessionRow(page, title) {
  return page.locator("#session-sidebar-panel-sessions .session-tree-session").filter({
    has: page.locator(".session-tree-title", {
      hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
    }),
  });
}

async function ensureSessionRow(page, title) {
  const row = sessionRow(page, title);
  for (let attempt = 0; attempt < 10 && await row.count() === 0; attempt++) {
    const more = page.locator("#session-sidebar-panel-sessions button").filter({ hasText: /^Show more/ });
    if (await more.count() === 0) break;
    await more.first().click();
  }
  await row.first().waitFor({ state: "visible" });
  return row;
}

async function selectSession(page, title, entryId) {
  await ensureSidebar(page);
  await showSidebarSessions(page);
  const row = await ensureSessionRow(page, title);
  await row.locator(".session-tree-main").click();
  await page.locator(`[data-entry-id="${entryId}"]`).first().waitFor({ state: "visible" });
}

function panelTabs(page) {
  return page.locator(".tabbar-scroll [role='tab']");
}

function transcriptContains(page, text) {
  return page.locator(".chat-transcript-scroll").getByText(text, { exact: true });
}

async function assertVisibleInTranscript(page, text) {
  const message = await transcriptContains(page, text).first();
  await message.waitFor({ state: "visible" });
  let visible = false;
  for (let attempt = 0; attempt < 60 && !visible; attempt++) {
    visible = await message.evaluate((element) => {
      const scroll = element.closest(".chat-transcript-scroll");
      if (!scroll) return false;
      const row = element.getBoundingClientRect();
      const box = scroll.getBoundingClientRect();
      return row.bottom > box.top && row.top < box.bottom;
    });
    if (!visible) await delay(100);
  }
  assert.ok(visible, `${text} should be scrolled into the transcript viewport`);
}

async function checkProgressPanel(page, { base, progressId, viewport }) {
  // Panel content and states.
  await page.goto(`${base}/?session=${progressId}`, { waitUntil: "domcontentloaded" });
  const root = page.locator("[data-progress-panel]");
  await root.waitFor({ state: "visible" });
  assert.equal(await root.getAttribute("data-progress-mode"), "expanded");
  assert.equal(await page.locator(".progress-panel-rail [data-progress-panel]").count(), viewport.width > 640 ? 1 : 0);
  await page.locator(".progress-panel-body").waitFor({ state: "visible" });
  assert.equal(await page.locator(".progress-panel-title").textContent(), "Main B");
  assert.equal(await page.locator(".progress-panel-count").textContent(), "0 of 2");
  assert.deepEqual(
    await page.locator(".progress-task-title").allTextContents(),
    ["Task C", "Task D"],
  );
  assert.deepEqual(
    await page.locator(".progress-task").evaluateAll((rows) => rows.map((row) => row.dataset.progressStatus)),
    ["in_progress", "pending"],
  );
  assert.deepEqual(
    await page.locator(".progress-history-title").allTextContents(),
    ["Archived block", "Main A"],
  );
  assert.equal(await page.locator("[data-progress-main-task]").getAttribute("data-progress-main-status"), "in_progress");
  assert.equal(await page.locator("[data-progress-main-task]").getAttribute("data-progress-main-complete"), null);
  assert.equal(await page.locator(".progress-task-icon.is-completed").count(), 2);
  assert.equal(await page.locator(".progress-task .progress-spinner").count(), 1);
  assert.equal(await page.locator(".progress-task .progress-spinner-static").count(), 1);
  assert.equal(
    viewport.width > 640
      ? await page.locator(".progress-main-task .progress-task-dot").count()
      : await page.locator(".progress-main-task .progress-task-dot-mobile").count(),
    1,
  );

  // Header toggles between expanded and collapsed; minimize restores the previous visible mode.
  await page.locator(".progress-panel-toggle").click();
  await page.locator("[data-progress-panel][data-progress-mode='collapsed']").waitFor();
  assert.equal(await page.locator(".progress-panel-body").count(), 0);
  assert.equal(await page.locator(".progress-panel-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(await page.evaluate(() => localStorage.getItem("pi-web:progress-panel-mode")), "collapsed");

  await page.getByRole("button", { name: "Minimize", exact: true }).click();
  const minimized = page.locator("[data-progress-panel][data-progress-mode='minimized']");
  await minimized.waitFor();
  assert.equal(await minimized.getAttribute("aria-label"), "Progress 0 of 2 · Expand");
  await minimized.click();
  await page.locator("[data-progress-panel][data-progress-mode='collapsed']").waitFor();
  await page.locator(".progress-panel-toggle").click();
  await page.locator("[data-progress-panel][data-progress-mode='expanded']").waitFor();

  // The mode preference survives a reload.
  await page.locator(".progress-panel-toggle").click();
  await page.locator("[data-progress-panel][data-progress-mode='collapsed']").waitFor();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("[data-progress-panel][data-progress-mode='collapsed']").waitFor();
  assert.equal(await page.locator(".progress-panel-body").count(), 0);
  await page.locator(".progress-panel-toggle").click();
  await page.locator(".progress-panel-body").waitFor({ state: "visible" });

  // Anchored rows page older history and scroll the target into view.
  assert.equal(await transcriptContains(page, "Second request").count(), 0, "initial tail excludes the progress anchors");
  const mainResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === `/api/sessions/${progressId}/context` && url.searchParams.has("before");
  });
  await page.locator(".progress-panel [data-progress-anchor='p-u1']").click();
  await mainResponse;
  await assertVisibleInTranscript(page, "Second request");

  await page.locator(".progress-panel [data-progress-anchor='p-work3']").click();
  await assertVisibleInTranscript(page, "Third work chunk");

  await page.locator(".progress-panel [data-progress-anchor='p-u0']").click();
  await assertVisibleInTranscript(page, "Progress user request");

  // Jump to top/bottom navigation keeps working after history paging.
  await page.locator(".chat-transcript-scroll").evaluate((element) => { element.scrollTop = Math.max(0, element.scrollTop - 400); });
  const nav = page.locator(".chat-transcript-nav.is-visible");
  await nav.waitFor();
  await page.getByRole("button", { name: "Jump to bottom", exact: true }).click();
  await assertVisibleInTranscript(page, "Progress filler 60");
  await page.getByRole("button", { name: "Jump to top", exact: true }).click();
  await assertVisibleInTranscript(page, "Progress user request");
  await page.screenshot({ path: `test-results/e2e/fork-progress-${viewport.width}.png` });
}

async function checkContextPanel(page, { base, contextId, viewport }) {
  await page.goto(`${base}/?session=${contextId}`, { waitUntil: "domcontentloaded" });
  await page.getByText("Panel answer", { exact: true }).waitFor();
  const statsButton = page.locator('button[aria-label="Session info"]:visible').first();
  await statsButton.waitFor({ state: "visible" });
  const responsePromise = page.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/sessions/${contextId}/context-panel`
  ));
  await statsButton.click();
  assert.equal((await responsePromise).status(), 200);
  await page.locator(".session-info-popover .ci-title").waitFor({ state: "visible" });
  assert.equal(await page.locator(".ci-title").textContent(), "Context insight");
  for (const card of ["stats", "tokens", "timing", "current", "timeline", "browser", "events", "files", "commands"]) {
    await page.locator(`.ci-card[data-ci="${card}"]`).waitFor({ state: "visible" });
  }
  assert.match(await page.locator('.ci-card[data-ci="stats"] [data-ci="stat"][data-stat="steps"]').innerText(), /\b2\b/);
  assert.match(await page.locator('.ci-card[data-ci="stats"] [data-ci="stat"][data-stat="toolCalls"]').innerText(), /\b1\b/);
  assert.match(await page.locator('[data-ci="tokens-total"]').innerText(), /810/);

  // Timeline step selection updates the browser card and requests the selected view.
  await page.locator('.ci-card[data-ci="timeline"] [data-ci="overview"]').click();
  const bars = page.locator('.ci-card[data-ci="timeline"] [data-ci="bar"]');
  await bars.first().waitFor();
  assert.equal(await bars.count(), 2);
  const selectedResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === `/api/sessions/${contextId}/context-panel` && url.searchParams.get("selected") === "0";
  });
  await bars.first().click();
  assert.equal((await selectedResponse).status(), 200);
  await page.waitForFunction(() => document.querySelector('[data-ci="browser-pick"]')?.value === "0");
  assert.equal(await page.locator('[data-ci="browser-pick"]').inputValue(), "0");

  const refreshResponse = page.waitForResponse((response) => (
    new URL(response.url()).pathname === `/api/sessions/${contextId}/context-panel`
  ));
  await page.locator('[data-ci="refresh"]').click();
  assert.equal((await refreshResponse).status(), 200);

  await statsButton.click();
  await page.locator(".session-info-popover").waitFor({ state: "detached" });
  await page.screenshot({ path: `test-results/e2e/fork-context-${viewport.width}.png` });
}

async function checkGitHistoryPanel(page, { base, gitId, gitHead }) {
  await page.goto(`${base}/?session=${gitId}`, { waitUntil: "domcontentloaded" });
  await page.locator(".chat-transcript-scroll").getByText("Git history request", { exact: true }).waitFor();
  await ensureSidebar(page);
  await showSidebarFiles(page);
  const historyButton = page.getByRole("button", { name: "History", exact: true });
  const logResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/git/log");
  await historyButton.click();
  assert.equal((await logResponse).status(), 200);
  await page.locator(".git-history-view").waitFor({ state: "visible" });
  const historyTab = panelTabs(page).filter({ hasText: "History" });
  await historyTab.waitFor();
  assert.equal(await historyTab.getAttribute("aria-selected"), "true");

  const rows = page.locator(".git-history-row");
  await rows.first().waitFor();
  assert.equal(await rows.count(), 2);
  await page.locator(".git-history-row", { hasText: "Add app and notes" }).waitFor();
  await page.locator(".git-history-row", { hasText: "Initial commit" }).waitFor();
  assert.equal(await page.locator(".git-history-row .git-history-graph").count(), 2);
  assert.ok(await page.locator(".git-history-row .git-history-graph").first().evaluate((el) => el.getAttribute("width") !== "0"));
  const refs = await page.locator(".git-history-ref").allTextContents();
  assert.ok(refs.some((text) => text.includes("main")), `expected a main ref chip, got ${refs.join(", ")}`);
  assert.ok(refs.some((text) => text.includes("v1.0")), `expected a tag ref chip, got ${refs.join(", ")}`);

  const headRow = page.locator(".git-history-row", { hasText: "Add app and notes" });
  await headRow.click();
  await page.locator(".git-history-preview-subject").waitFor({ state: "visible" });
  assert.equal(await page.locator(".git-history-preview-subject").textContent(), "Add app and notes");
  assert.equal(await page.locator(".git-history-preview-body").count(), 0);
  await headRow.click();
  await page.locator(".git-history-commit").waitFor({ state: "visible" });
  assert.equal(await page.locator(".git-history-subject").textContent(), "Add app and notes");
  assert.ok((await page.locator(".git-history-hash").getAttribute("aria-label")).includes(gitHead));
  assert.equal(await page.locator(".git-history-file", { hasText: "src/app.ts" }).count(), 1);
  assert.equal(await page.locator(".git-history-file", { hasText: "docs/notes.md" }).count(), 1);
  await page.locator(".git-history-file", { hasText: "src/app.ts" }).click();
  await page.locator(".git-history-patch-diff").getByText("export const added = true;", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Back to history", exact: true }).click();
  await page.locator(".git-history-view").waitFor({ state: "visible" });

  // All-branches scope loads the side branch commit.
  await page.getByRole("button", { name: "History range", exact: true }).click();
  const allResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/git/log" && url.searchParams.get("scope") === "all";
  });
  await page.getByRole("menuitemradio", { name: "All branches", exact: true }).click();
  assert.equal((await allResponse).status(), 200);
  await page.locator(".git-history-row", { hasText: "Side branch work" }).waitFor();
  assert.equal(await rows.count(), 3);

  // Refresh reloads the log.
  const refreshResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/git/log");
  await page.locator(".git-history-head").getByRole("button", { name: "Refresh", exact: true }).click();
  assert.equal((await refreshResponse).status(), 200);
  await page.screenshot({ path: "test-results/e2e/fork-git-history.png" });

  await page.locator(".tabbar-scroll button[aria-label='Close History']").click();
  assert.equal(await historyTab.count(), 0);
}

async function checkPanelWorkspaceAndBrowser(page, { base, previewFile, largeStorageFile, richId, browserHits, browserUrl }) {
  await page.goto(`${base}/?session=${richId}`, { waitUntil: "domcontentloaded" });
  await page.locator(".markdown-code-block pre").waitFor();
  await ensureSidebar(page);
  await showSidebarFiles(page);

  const capabilities = await (await fetch(`${base}/api/browser/cdp`)).json();
  const openBrowser = page.getByRole("button", { name: "Open browser", exact: true });
  const ensureResponse = capabilities.available
    ? page.waitForResponse((response) => {
      if (new URL(response.url()).pathname !== "/api/browser/cdp") return false;
      if (response.request().method() !== "POST") return false;
      return response.request().postDataJSON()?.type === "ensure";
    })
    : null;
  await openBrowser.click();
  const browserPanel = page.locator(".browser-panel:visible");
  await browserPanel.waitFor({ state: "visible" });
  if (capabilities.available) {
    assert.equal((await ensureResponse).status(), 200);
    await browserPanel.locator(".browser-cdp-canvas").waitFor({ state: "visible" });
  } else {
    await browserPanel.locator("iframe.browser-frame").waitFor({ state: "attached" });
  }
  const newTab = panelTabs(page).filter({ hasText: "New tab" });
  await newTab.waitFor();
  assert.equal(await newTab.getAttribute("aria-selected"), "true");
  assert.equal(await browserPanel.locator(".browser-address").inputValue(), "");

  const address = browserPanel.locator(".browser-address");
  await address.fill(browserUrl);
  const navigateResponse = capabilities.available
    ? page.waitForResponse((response) => {
      if (new URL(response.url()).pathname !== "/api/browser/cdp") return false;
      if (response.request().method() !== "POST") return false;
      return response.request().postDataJSON()?.type === "navigate";
    })
    : null;
  await browserPanel.locator(".browser-go").click();
  for (let i = 0; i < 100 && !browserHits.some((hit) => hit === "/"); i++) await delay(100);
  assert.ok(browserHits.includes("/"), "the browser panel must request the fixture page");
  if (capabilities.available) {
    assert.equal((await navigateResponse).status(), 200);
    await panelTabs(page).filter({ hasText: "Browser E2E Page" }).waitFor();
    await page.waitForFunction(() => document.querySelector(".browser-panel:not([hidden]) .browser-content")?.getAttribute("aria-busy") === "false");
    assert.equal(await address.inputValue(), browserUrl);
    assert.equal(await browserPanel.locator(".browser-cdp-canvas").count(), 1);
    await browserPanel.locator(".browser-cdp-canvas").waitFor({ state: "visible" });
    const frame = await browserPanel.locator(".browser-cdp-canvas").evaluate((canvas) => ({ width: canvas.width, height: canvas.height }));
    assert.ok(frame.width > 0 && frame.height > 0, "the CDP canvas should have a frame size");
  } else {
    const frame = page.frameLocator(".browser-panel:visible iframe.browser-frame");
    await frame.getByRole("heading", { name: "Browser fixture ready", exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector(".browser-panel:not([hidden]) .browser-content")?.getAttribute("aria-busy") === "false");
    assert.equal(await address.inputValue(), browserUrl);
  }

  const pageTwo = `${browserUrl}second`;
  await address.fill(pageTwo);
  await browserPanel.locator(".browser-go").click();
  for (let i = 0; i < 100 && !browserHits.some((hit) => hit === "/second"); i++) await delay(100);
  assert.ok(browserHits.includes("/second"), "the browser panel must navigate to the second fixture page");
  if (capabilities.available) {
    await panelTabs(page).filter({ hasText: "Browser Second Page" }).waitFor();
  } else {
    const frame = page.frameLocator(".browser-panel:visible iframe.browser-frame");
    await frame.getByRole("heading", { name: "Browser second heading", exact: true }).waitFor();
  }

  const secondHits = browserHits.filter((hit) => hit === "/second").length;
  await browserPanel.getByRole("button", { name: "Reload", exact: true }).click();
  for (let i = 0; i < 100 && browserHits.filter((hit) => hit === "/second").length <= secondHits; i++) await delay(100);
  assert.ok(browserHits.filter((hit) => hit === "/second").length > secondHits, "Reload must request the page again");

  // Open a file tab beside the browser tab.
  await ensureSidebar(page);
  await showSidebarFiles(page);
  await page.getByTitle(previewFile.replace(/\\/g, "/"), { exact: true }).click();
  const previewTab = panelTabs(page).filter({ hasText: "preview.html" });
  await previewTab.waitFor();
  assert.equal(await previewTab.getAttribute("aria-selected"), "true");
  await page.locator("#file-panel iframe:visible").waitFor();
  assert.equal(await panelTabs(page).count(), 2);

  // Switching sessions swaps the right-panel workspace; the empty session has no tabs.
  await selectSession(page, "Branch root", "new");
  assert.equal(await panelTabs(page).count(), 0);
  assert.equal(await page.locator("#file-panel.right-panel-closed").count(), 1);

  await ensureSidebar(page);
  await showSidebarFiles(page);
  await page.getByTitle(largeStorageFile.replace(/\\/g, "/"), { exact: true }).click();
  const largeTab = panelTabs(page).filter({ hasText: "large-storage.html" });
  await largeTab.waitFor();
  assert.equal(await largeTab.getAttribute("aria-selected"), "true");
  assert.equal(await panelTabs(page).count(), 1);

  await selectSession(page, "Render **E2E markdown**", "answer");
  await previewTab.waitFor();
  assert.equal(await panelTabs(page).count(), 2);
  assert.equal(await previewTab.getAttribute("aria-selected"), "true");
  assert.equal(await panelTabs(page).filter({ hasText: capabilities.available ? "Browser Second Page" : "127.0.0.1" }).count(), 1);
  await page.locator("#file-panel iframe:visible").waitFor();

  await selectSession(page, "Branch root", "new");
  await largeTab.waitFor();
  assert.equal(await largeTab.getAttribute("aria-selected"), "true");

  await selectSession(page, "E2E code background", "answer");
  assert.equal(await panelTabs(page).count(), 0);
  await selectSession(page, "Render **E2E markdown**", "answer");
  await previewTab.waitFor();
  assert.equal(await panelTabs(page).count(), 2);
  assert.equal(await previewTab.getAttribute("aria-selected"), "true");

  // The restored browser tab keeps its page and closes on its own.
  const browserTab = panelTabs(page).filter({ has: page.locator("button[aria-label^='Close ']") }).filter({ hasNotText: "preview.html" }).first();
  await browserTab.click();
  const restoredPanel = page.locator(".browser-panel:visible");
  await restoredPanel.waitFor({ state: "visible" });
  assert.equal(await restoredPanel.locator(".browser-address").inputValue(), pageTwo);
  await browserTab.locator("button[aria-label^='Close ']").click();
  assert.equal(await panelTabs(page).count(), 1);
  assert.equal(await previewTab.getAttribute("aria-selected"), "true");
  await page.screenshot({ path: "test-results/e2e/fork-panel-workspace.png" });
}

export async function checkForkFeatures({ browser, base, artifacts, fixtures, previewFile, largeStorageFile, richId }) {
  const browserHits = [];
  const fixtureServer = createServer((request, response) => {
    browserHits.push(request.url);
    const second = request.url?.startsWith("/second");
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html><head><title>${second ? "Browser Second Page" : "Browser E2E Page"}</title></head>`
      + `<body style="margin:0"><h1 style="font:24px sans-serif;padding:16px">${second ? "Browser second heading" : "Browser fixture ready"}</h1></body></html>`);
  });
  await new Promise((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  const fixturePort = fixtureServer.address().port;
  const browserUrl = `http://127.0.0.1:${fixturePort}/`;
  try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
      const context = await browser.newContext({ viewport, locale: "en-US" });
      const page = await context.newPage();
      page.setDefaultTimeout(30_000);
      const errors = collectPageErrors(page, base);
      try {
        await checkProgressPanel(page, { base, progressId: fixtures.progressId, viewport });
        await checkContextPanel(page, { base, contextId: fixtures.contextId, viewport });
        if (viewport.width > 640) {
          await checkGitHistoryPanel(page, { base, gitId: fixtures.gitId, gitHead: fixtures.gitHead });
          await checkPanelWorkspaceAndBrowser(page, {
            base,
            previewFile,
            largeStorageFile,
            richId,
            browserHits,
            browserUrl,
          });
        }
        assert.deepEqual(errors, [], `Fork feature browser errors at width ${viewport.width}`);
        console.log(`PASS: ${viewport.width}px progress, context${viewport.width > 640 ? ", git history, panel workspace and browser" : ""}`);
      } catch (error) {
        await page.screenshot({ path: join(artifacts, `fork-failure-${viewport.width}.png`) }).catch(() => {});
        throw error;
      } finally {
        await context.close();
      }
    }
  } finally {
    await new Promise((resolve) => fixtureServer.close(resolve));
  }
}
