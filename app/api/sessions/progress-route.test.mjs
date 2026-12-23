// The progress custom entry read from the active branch: the session snapshot
// and context routes both report it, follow a leafId, and treat a cleared plan as none.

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
const { GET: getSession } = await jiti.import("./[id]/route.ts");
const { GET: getContext } = await jiti.import("./[id]/context/route.ts");
const { invalidateSessionListCache, invalidateSessionManagerCache, invalidateSessionPathCache } = await jiti.import("../../../lib/session-reader.ts");
const { SessionManager } = await jiti.import("@earendil-works/pi-coding-agent");
const { PROGRESS_ENTRY_TYPE } = await jiti.import("../../../lib/progress.ts");

const plan = (title, status = "in_progress") => ({
  version: 2,
  mainTask: { title: `Main ${title}`, status },
  tasks: [{ title, status }],
  history: [{ title: "Archived block", status: "completed", completed: 1, total: 1 }],
  updatedAt: "2026-01-01T00:00:00.000Z",
});

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "pi-web-progress-route-"));
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const previousHome = process.env.HOME;
  const previousUserProfile = process.env.USERPROFILE;
  const previousRegistry = globalThis.__piSessions;
  process.env.PI_CODING_AGENT_DIR = dir;
  process.env.HOME = join(dir, "home");
  process.env.USERPROFILE = join(dir, "home");
  invalidateSessionListCache();
  const manager = SessionManager.create(join(dir, "project"), join(dir, "sessions", "project"));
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
    invalidateSessionManagerCache(manager.getSessionFile());
    invalidateSessionListCache();
    await rm(dir, { recursive: true, force: true });
  });
  return { id, manager };
}

function refreshCaches(manager, id) {
  invalidateSessionManagerCache(manager.getSessionFile());
  invalidateSessionPathCache(id);
  invalidateSessionListCache();
}

async function request(handler, path, id) {
  const response = await handler(new Request(`http://localhost${path}`), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  return response.json();
}

test("snapshot and context routes read the active branch's newest progress", async (t) => {
  const { id, manager } = await scratch(t);
  manager.appendMessage({ role: "user", content: "start", timestamp: Date.now() });
  manager.appendCustomEntry(PROGRESS_ENTRY_TYPE, plan("Plan A", "completed"));
  const assistant = manager.appendMessage({ role: "assistant", content: [{ type: "text", text: "ok" }], timestamp: Date.now() });
  const planB = manager.appendCustomEntry(PROGRESS_ENTRY_TYPE, plan("Plan B", "in_progress"));
  manager.branch(assistant);
  const planC = manager.appendCustomEntry(PROGRESS_ENTRY_TYPE, plan("Plan C", "pending"));
  const cleared = manager.appendCustomEntry(PROGRESS_ENTRY_TYPE, { version: 2, tasks: [], history: [] });
  manager.branch(planC);
  manager.appendCustomEntry(PROGRESS_ENTRY_TYPE, plan("Plan D", "in_progress"));
  refreshCaches(manager, id);

  const snapshot = await request(getSession, `/api/sessions/${id}`, id);
  assert.deepEqual(snapshot.context.progress.mainTask, { title: "Main Plan D", status: "in_progress" });
  assert.deepEqual(snapshot.context.progress.tasks, [{ title: "Plan D", status: "in_progress" }]);
  assert.deepEqual(snapshot.context.progress.history, [{ title: "Archived block", status: "completed", completed: 1, total: 1 }]);

  const branchB = await request(getContext, `/api/sessions/${id}/context?leafId=${planB}`, id);
  assert.deepEqual(branchB.context.progress.tasks, [{ title: "Plan B", status: "in_progress" }]);

  const branchA = await request(getContext, `/api/sessions/${id}/context?leafId=${assistant}`, id);
  assert.deepEqual(branchA.context.progress.tasks, [{ title: "Plan A", status: "completed" }]);

  const branchC = await request(getContext, `/api/sessions/${id}/context?leafId=${planC}`, id);
  assert.deepEqual(branchC.context.progress.tasks, [{ title: "Plan C", status: "pending" }]);

  const clearedBranch = await request(getContext, `/api/sessions/${id}/context?leafId=${cleared}`, id);
  assert.equal(clearedBranch.context.progress, null);

  // A file whose active leaf sits past a cleared entry reports no plan in the snapshot either.
  const clearedManager = manager;
  clearedManager.branch(cleared);
  clearedManager.appendSessionInfo("cleared branch");
  refreshCaches(clearedManager, id);
  const clearedSnapshot = await request(getSession, `/api/sessions/${id}`, id);
  assert.equal(clearedSnapshot.context.progress, null);
});
