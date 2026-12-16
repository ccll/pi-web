// Unit tests for the panel's data layer: the replay that turns one session into PanelProps.
// They assert the numbers the cards show, not the DOM (scripts/verify-browser.mjs does that).

import test from "node:test";
import assert from "node:assert/strict";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { buildPanel, CATEGORIES } = await jiti.import("./analysis.ts");

const est = (chars) => Math.ceil(chars / 4);

let nextId = 0;
function entry(type, fields) {
  nextId += 1;
  return { id: `e${nextId}`, parentId: null, timestamp: new Date(1_700_000_000_000 + nextId * 1000).toISOString(), type, ...fields };
}
function message(role, content, extra = {}) {
  return entry("message", { message: { role, content, ...extra } });
}
function usage(input, output, cacheRead = 0, extra = {}) {
  return { input, output, cacheRead, cacheWrite: 0, cost: { total: 0.001 }, ...extra };
}
function assistant(content, usageValue) {
  return message("assistant", content, { usage: usageValue, timestamp: 1_700_000_000_000 + nextId * 1000 + 500 });
}
function toolCall(name, args, id = "call-1") {
  return { type: "toolCall", id, name, arguments: args };
}

function base(extra = {}) {
  return {
    now: 1_700_000_010_000,
    session: { id: "s1", name: null, cwd: "/tmp" },
    model: { id: "m1", provider: "p", contextWindow: 100_000, maxOutput: 8_000 },
    thinking: "high",
    usage: { tokens: 4_000, percent: 4 },
    compaction: { enabled: true, reserve: 20_000 },
    branch: [],
    tools: [{ name: "bash", description: "run", parameters: { type: "object" } }],
    ...extra,
  };
}

const SECTIONS = { preamble: "p".repeat(400), skills: "s".repeat(800), tools: "t".repeat(200) };

function session() {
  nextId = 0;
  const sys = message("system", "", { sections: SECTIONS });
  const user1 = message("user", "hello there");
  const call = assistant([toolCall("bash", { command: "ls -la" })], usage(120, 30, 900));
  const result = message("toolResult", [{ type: "text", text: "r".repeat(320) }], { toolCallId: "call-1", toolName: "bash" });
  const reply = assistant([{ type: "text", text: "done" }], usage(50, 10, 1_000));
  const compaction = entry("compaction", { summary: "q".repeat(160), tokensBefore: 9_000, firstKeptEntryId: result.id });
  const user2 = message("user", "next question");
  const call2 = assistant([toolCall("read", { path: "/tmp/a.txt" }, "call-2")], usage(60, 20, 1_100));
  const result2 = message("toolResult", [{ type: "text", text: "a".repeat(80) }], { toolCallId: "call-2", toolName: "read" });
  const reply2 = assistant([{ type: "text", text: "read it" }], usage(40, 8, 1_150));
  const modelChange = entry("model_change", { provider: "p", modelId: "m2" });
  const thinking = entry("thinking_level_change", { thinkingLevel: "low" });
  const edit = entry("context_edit", { targetId: user1.id, replacement: { content: "edited" } });
  const bash = message("bashExecution", "", { command: "false", output: "", exitCode: 2 });
  const custom = entry("custom_message", { customType: "note", content: "injected note", display: true });
  return [sys, user1, call, result, reply, compaction, user2, call2, result2, reply2, modelChange, thinking, edit, bash, custom];
}

const cat = (props, key) => props.current.buckets.find((bucket) => bucket.key === key)?.tokens ?? 0;

test("the live window splits the prompt into categories", () => {
  const props = buildPanel(base({ branch: session() }));
  assert.equal(cat(props, "system"), est(400));
  assert.equal(cat(props, "skills"), est(800));
  // The tools section and the declared schema share one bucket.
  assert.equal(cat(props, "tools"), est(200) + est(`${"bash"}\n${"run"}\n${JSON.stringify({ type: "object" }, null, 2)}`.length));
  assert.equal(cat(props, "user"), est("next question".length));
  assert.ok(cat(props, "toolResults") > 0);
  assert.ok(cat(props, "injected") > 0, "compaction summary counts as injected");
  assert.equal(cat(props, "images"), 0);
  assert.equal(props.current.total, props.current.buckets.reduce((sum, bucket) => sum + bucket.tokens, 0));
});

test("a repeated system message replaces the prompt instead of doubling it", () => {
  const once = buildPanel(base({ branch: session() }));
  const branch = session();
  branch.push(message("system", "", { sections: SECTIONS }));
  const twice = buildPanel(base({ branch }));
  const shareOf = (props, key) => props.tokens.promptShares.find((share) => share.key === key).share;
  assert.ok(Math.abs(twice.tokens.promptShares.reduce((sum, share) => sum + share.share, 0) - 1) < 1e-9);
  assert.equal(shareOf(twice, "system"), shareOf(once, "system"));
  assert.equal(shareOf(twice, "skills"), shareOf(once, "skills"));
});

test("a compaction keeps the summary and the kept entries, and leaves earlier steps alone", () => {
  const props = buildPanel(base({ branch: session() }));
  assert.equal(props.stats.compactions, 1);
  assert.equal(cat(props, "injected"), est(160) + est("false\n".length) + est("injected note".length));
  const before = props.steps[0];
  const after = props.steps[3];
  assert.ok(before.cats[CATEGORIES.indexOf("user")] > 0, "the first request still shows its user turn");
  assert.ok(after.cats[CATEGORIES.indexOf("user")] === est("next question".length), "the post-compaction request keeps only the new user turn");
  assert.ok(after.prompt < before.prompt + 400, "the window dropped the summarized turns");
});

test("steps carry measured usage, the questions they answered, and what entered them", () => {
  const props = buildPanel(base({ branch: session() }));
  assert.equal(props.steps.length, 4);
  const [first, , , last] = props.steps;
  assert.equal(first.prompt, 1_020);
  assert.equal(first.fresh, 120);
  assert.equal(first.cache, 900);
  assert.equal(first.user, "hello there");
  assert.match(first.entered, /^user ≈3 · bash call ≈/);
  assert.equal(first.tools[0], "bash");
  assert.equal(first.reply, null, "an assistant turn with only a tool call has no reply prose");
  assert.equal(props.steps[1].reply, "done", "the reply prose belongs to the request that produced it");
  assert.equal(props.steps[2].jump, 110, "jump is a difference of measured prompts, not estimates");
  assert.equal(props.steps[1].jump, 30);
  assert.equal(last.user, "next question");
});

test("events land on the request that follows them, with flags", () => {
  const props = buildPanel(base({ branch: session() }));
  const kinds = props.events.map((event) => event.kind);
  assert.deepEqual(kinds, ["compaction", "model", "thinking", "edit"]);
  assert.equal(props.events[0].step, 2);
  assert.equal(props.events[0].tokensBefore, 9_000);
  assert.ok(props.events[0].delta !== null);
  assert.deepEqual(props.steps[2].flags, ["compaction"]);
  assert.equal(props.stats.modelSwitches, 1);
});

test("tool timing and exit codes come from the tool results", () => {
  const props = buildPanel(base({ branch: session() }));
  assert.equal(props.commands.length, 2);
  const [ls, fail] = props.commands;
  assert.equal(ls.program, "ls");
  assert.equal(ls.ok, true);
  assert.ok(ls.ms > 0, "the tool's span is the gap between its call and its result");
  assert.equal(fail.command, "false");
  assert.equal(fail.ok, false);
  assert.equal(fail.exitCode, 2);
  assert.ok(props.timing.toolRuns >= 1);
  assert.ok(props.timing.modelMs > 0);
  assert.ok(props.timing.otherMs >= 0);
});

test("file activity counts the operations and their line churn", () => {
  const branch = session();
  branch.push(assistant([toolCall("write", { path: "/tmp/b.txt", content: "1\n2\n3" }, "call-3")], usage(10, 5, 1_200)));
  branch.push(message("toolResult", [{ type: "text", text: "ok" }], { toolCallId: "call-3", toolName: "write" }));
  branch.push(assistant([toolCall("edit", { path: "/tmp/b.txt", oldText: "1\n2", newText: "1" }, "call-4")], usage(10, 5, 1_250)));
  branch.push(message("toolResult", [{ type: "text", text: "ok" }], { toolCallId: "call-4", toolName: "edit" }));
  const props = buildPanel(base({ branch }));
  const read = props.files.find((file) => file.path === "/tmp/a.txt");
  const written = props.files.find((file) => file.path === "/tmp/b.txt");
  assert.equal(read.reads, 1);
  assert.equal(written.writes, 2, "a write and an edit both count as writes");
  assert.equal(written.added, 4);
  assert.equal(written.removed, 2);
  assert.equal(written.ops.length, 2);
});

test("the browser shows the picked request's own items, with diffs", () => {
  const branch = session();
  const live = buildPanel(base({ branch }));
  assert.equal(live.browser.selected, null);
  assert.ok(live.browser.items.length > 0);
  assert.equal(live.browser.diffs.length, 0);

  const picked = buildPanel(base({ branch, selected: 2 }));
  assert.equal(picked.browser.selected, 2);
  assert.equal(picked.browser.label, "Step 3");
  const userTokens = picked.browser.items.filter((item) => item.cat === "user").reduce((sum, item) => sum + item.tokens, 0);
  assert.equal(userTokens, est("next question".length));
  assert.ok(picked.browser.diffs.some((diff) => diff.cat === "injected" && diff.delta > 0), "the summary entered the window");
  assert.ok(picked.browser.items.every((item) => typeof item.key === "string"));

  const early = buildPanel(base({ branch, selected: 1 }));
  assert.equal(early.browser.items.filter((item) => item.cat === "user")[0].label, "hello there");
});

test("the browser's bodies stay inside a fixed budget", () => {
  nextId = 0;
  const branch = [message("system", "", { sections: SECTIONS }), message("user", "go")];
  for (let index = 0; index < 160; index += 1) {
    branch.push(message("toolResult", [{ type: "text", text: `${index}-`.padEnd(4_000, "x") }], { toolCallId: `c${index}`, toolName: "read" }));
    branch.push(assistant([{ type: "text", text: "ok" }], usage(10, 2, 100)));
  }
  const props = buildPanel(base({ branch }));
  assert.equal(props.browser.items.length, props.browser.total, "every row is listed");
  assert.equal(props.browser.truncated, true, "the bodies are cut, and the card says so");
  const bodyChars = props.browser.items.reduce((sum, item) => sum + (item.body?.length ?? 0), 0);
  assert.ok(bodyChars <= 512_000, `bodies ${bodyChars} exceed the budget`);
  // Prompt scaffolding keeps its text, and every content-bearing row further down keeps a preview
  // instead of the first rows eating the whole budget.
  const system = props.browser.items.find((item) => item.cat === "system");
  assert.ok(system !== undefined, "the system prompt row is listed");
  assert.ok(system.body !== null && system.body.length > 0, "system prompt text is kept");
  const results = props.browser.items.filter((item) => item.cat === "toolResults");
  assert.equal(results.length, 160);
  assert.ok(results.every((item) => item.body !== null && item.body.length > 100), "every tool result row opens");
  assert.ok(JSON.stringify(props).length < 2 * 1024 * 1024, "the payload stays bounded");
});

test("images take their own bucket and cost 1200 tokens each", () => {
  nextId = 0;
  const branch = [
    message("user", [{ type: "text", text: "look" }, { type: "image", source: {} }]),
    assistant([{ type: "text", text: "seen" }], usage(10, 2, 100)),
  ];
  const props = buildPanel(base({ branch }));
  assert.equal(cat(props, "images"), 1_200, "one image is 4800 chars, a flat 1200-token estimate");
  assert.equal(cat(props, "user"), est(4), "the text beside it is still a user message");
});

test("every step of a long session rides along", () => {
  nextId = 0;
  const branch = [message("user", "start")];
  for (let index = 0; index < 600; index += 1) {
    branch.push(assistant([{ type: "text", text: `reply ${index}` }], usage(100 + index, 5, 1_000)));
  }
  const props = buildPanel(base({ branch }));
  assert.equal(props.stats.steps, 600);
  assert.equal(props.steps.length, 600, "a session past the old 500-step cap keeps its whole timeline");
  assert.equal(props.steps[0].i, 0, "the first step stays on the timeline");
  assert.equal(props.steps[599].i, 599);
});

test("usage entries add cost but never per-request tokens", () => {
  nextId = 0;
  const branch = [
    message("user", "hi"),
    assistant([{ type: "text", text: "ok" }], usage(10, 2, 100)),
    entry("usage", { kind: "cache_warm", provider: "p", model: "m1", usage: usage(0, 0, 0, { cost: { total: 0.25 } }) }),
  ];
  const props = buildPanel(base({ branch }));
  assert.equal(props.steps.length, 1);
  assert.equal(props.steps[0].prompt, 110);
  assert.ok(Math.abs(props.stats.cost - 0.251) < 1e-9);
});

test("an empty session yields an empty model instead of NaN", () => {
  const props = buildPanel(base());
  assert.deepEqual(props.current.buckets.filter((bucket) => bucket.tokens === 0), []);
  assert.equal(props.stats.steps, 0);
  assert.equal(props.steps.length, 0);
  assert.equal(props.tokens.cacheHit, null);
  assert.equal(props.timing.otherMs, 0);
  assert.equal(props.browser.items.length, 1, "the declared tool schema is still there");
});
