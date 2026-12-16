import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-commit-route-")));
const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
const previousRootsCache = globalThis.__piAllowedRootsCache;
const previousAdditionalRoots = globalThis.__piAdditionalAllowedRoots;
delete globalThis.__piAllowedRootsCache;
delete globalThis.__piAdditionalAllowedRoots;
process.env.PI_CODING_AGENT_DIR = path.join(base, "agent");
fs.mkdirSync(process.env.PI_CODING_AGENT_DIR);
test.after(() => {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  globalThis.__piAllowedRootsCache = previousRootsCache;
  globalThis.__piAdditionalAllowedRoots = previousAdditionalRoots;
  fs.rmSync(base, { recursive: true, force: true });
});

const jiti = createJiti(import.meta.url, {
  alias: { "@": process.cwd() }, interopDefault: true, moduleCache: false,
});
const { GET } = await jiti.import("./route.ts");
const { allowFileRoot } = await jiti.import("../../../../lib/file-access.ts");
const { NextRequest } = await jiti.import("next/server");

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

function repository() {
  const root = fs.mkdtempSync(path.join(base, "repo-"));
  git(root, "init", "--quiet");
  git(root, "config", "core.autocrlf", "false");
  allowFileRoot(root);
  fs.writeFileSync(path.join(root, "app.txt"), "one\n");
  fs.writeFileSync(path.join(root, "old name.txt"), "one\ntwo\nthree\nfour\n");
  git(root, "add", ".");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "seed");
  git(root, "mv", "old name.txt", "new name.txt");
  fs.writeFileSync(path.join(root, "app.txt"), "two\n");
  git(root, "add", "-A");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", "change the app\n\nA body line.");
  return root;
}

function request(cwd, params = {}) {
  const url = new URL("http://localhost/api/git/commit");
  if (cwd !== null) url.searchParams.set("cwd", cwd);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return GET(new NextRequest(url));
}

test("answers one commit's message, author and changed files", async () => {
  const root = repository();
  const response = await request(root, { rev: git(root, "rev-parse", "HEAD").trim() });
  assert.equal(response.status, 200);
  const detail = await response.json();
  assert.equal(detail.subject, "change the app");
  // git stores the message with its closing newline; the panel trims it for display.
  assert.equal(detail.body, "A body line.\n");
  assert.equal(detail.author, "Test");
  assert.equal(detail.authorEmail, "test@example.invalid");
  assert.equal(detail.parents.length, 1);
  assert.deepEqual(detail.files, [
    { status: "modified", path: "app.txt", additions: 1, deletions: 1, binary: false },
    { status: "renamed", path: "new name.txt", originalPath: "old name.txt", additions: 0, deletions: 0, binary: false },
  ]);
});

test("answers one commit's message alone when the row's hover card asks", async () => {
  const root = repository();
  const rev = git(root, "rev-parse", "HEAD").trim();
  const response = await request(root, { rev, message: "1" });
  assert.equal(response.status, 200);
  const message = await response.json();
  assert.equal(message.subject, "change the app");
  assert.equal(message.body, "A body line.\n");
  assert.equal(message.author, "Test");
  // The card shows no file list, and the read runs no name-status or numstat.
  assert.equal(message.files, undefined);
});

test("takes a short hash, and refuses anything that is not one", async () => {
  const root = repository();
  const short = git(root, "rev-parse", "--short", "HEAD").trim();
  assert.equal((await request(root, { rev: short })).status, 200);
  for (const rev of ["", "HEAD", "--all", "main~1", "0123;rm", "z".repeat(8)]) {
    assert.equal((await request(root, { rev })).status, 400, `rev ${rev}`);
  }
});

test("a hash the repository no longer holds is not found", async () => {
  const root = repository();
  assert.equal((await request(root, { rev: "0123456789" })).status, 404);
});

test("refuses a folder outside the allowed roots", async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-commit-route-outside-"));
  try {
    assert.equal((await request(outside, { rev: "0123456789" })).status, 403);
    assert.equal((await request(null, { rev: "0123456789" })).status, 400);
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
