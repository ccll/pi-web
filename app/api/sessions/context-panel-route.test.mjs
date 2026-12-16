// The native context panel's route: a session file on disk answers a PanelProps payload, and an
// unknown id is a 404. The numbers come from lib/context-panel/analysis.ts, so these tests assert
// the wiring (session, branch, selected, model fields), not the replay itself.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() },
  interopDefault: true,
  moduleCache: false,
});
const { GET: getContextPanel } = await jiti.import("./[id]/context-panel/route.ts");
const { invalidateSessionListCache, invalidateSessionPathCache } = await jiti.import("../../../lib/session-reader.ts");
const { SessionManager } = await jiti.import("@earendil-works/pi-coding-agent");

/** A scratch agent dir with one session: a user message and one assistant reply with usage. */
async function scratchSession(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-web-context-panel-route-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const previousHome = process.env.HOME;
  const previousUserProfile = process.env.USERPROFILE;
  const previousRegistry = globalThis.__piSessions;
  process.env.PI_CODING_AGENT_DIR = dir;
  process.env.HOME = join(dir, "home");
  process.env.USERPROFILE = join(dir, "home");
  invalidateSessionListCache();
  const manager = SessionManager.create(join(dir, "project"), join(dir, "sessions", "project"));
  manager.appendMessage({ role: "user", content: "what is in my context", timestamp: Date.now() });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "the answer" }],
    timestamp: Date.now(),
    usage: { input: 120, output: 30, cacheRead: 800, cacheWrite: 0, cost: { total: 0.002 } },
  });
  const id = manager.getSessionId();
  t.after(async () => {
    globalThis.__piSessions = previousRegistry;
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousUserProfile;
    invalidateSessionPathCache(id);
    invalidateSessionListCache();
    await rm(dir, { recursive: true, force: true });
  });
  return { id, manager, path: manager.getSessionFile() };
}

async function GET(url, id) {
  return getContextPanel(new Request(url), { params: Promise.resolve({ id }) });
}

test("answers a session's context panel payload", async (t) => {
  const { id } = await scratchSession(t);
  const response = await GET(`http://localhost/api/sessions/${id}/context-panel`, id);
  assert.equal(response.status, 200);
  const props = await response.json();

  assert.equal(props.session.id, id);
  assert.equal(props.stats.turns, 1);
  assert.equal(props.stats.steps, 1);
  assert.equal(props.stats.inputs, 1);
  assert.equal(props.steps.length, 1);
  // The assistant usage record is billed as measured tokens; nothing is estimated twice.
  assert.equal(props.tokens.total, 120 + 30 + 800);
  assert.equal(props.steps[0].prompt, 120 + 800);
  assert.ok(props.browser.items.some((item) => item.cat === "user"));
  assert.equal(props.browser.selected, null);
});

test("a selected step rides in from the query", async (t) => {
  const { id } = await scratchSession(t);
  const response = await GET(`http://localhost/api/sessions/${id}/context-panel?selected=0`, id);
  assert.equal(response.status, 200);
  const props = await response.json();
  assert.equal(props.browser.selected, 0);
});

test("an unknown session is not found", async () => {
  const response = await GET("http://localhost/api/sessions/no-such-session/context-panel", "no-such-session");
  assert.equal(response.status, 404);
});
