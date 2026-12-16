import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-route-")));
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

function commit(cwd, message) {
  git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", message);
}

function repository() {
  const root = fs.mkdtempSync(path.join(base, "repo-"));
  git(root, "init", "--quiet");
  git(root, "config", "core.autocrlf", "false");
  allowFileRoot(root);
  return root;
}

function request(cwd, params = {}) {
  const url = new URL("http://localhost/api/git/log");
  if (cwd !== null) url.searchParams.set("cwd", cwd);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return GET(new NextRequest(url));
}

test("answers the folder's own history", async () => {
  const root = repository();
  fs.writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  commit(root, "first");
  fs.writeFileSync(path.join(root, "a.txt"), "two\n");
  git(root, "add", ".");
  commit(root, "second");

  const response = await request(root);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.isGitRepository, true);
  assert.equal(result.repositoryRoot, root);
  assert.equal(result.commits.length, 2);
  assert.equal(result.commits[0].subject, "second");
  assert.equal(result.commits[0].parents.length, 1);
  assert.equal(result.hasMore, false);
});

test("pages with limit and skip", async () => {
  const root = repository();
  for (const name of ["one", "two", "three"]) {
    fs.writeFileSync(path.join(root, `${name}.txt`), `${name}\n`);
    git(root, "add", ".");
    commit(root, name);
  }

  const first = await (await request(root, { limit: "2", skip: "0" })).json();
  assert.deepEqual(first.commits.map((item) => item.subject), ["three", "two"]);
  assert.equal(first.hasMore, true);
  const second = await (await request(root, { limit: "2", skip: "2" })).json();
  assert.deepEqual(second.commits.map((item) => item.subject), ["one"]);
  assert.equal(second.hasMore, false);
  // A page of every commit says no more is below it.
  assert.equal((await (await request(root, { limit: "3" })).json()).hasMore, false);
});

test("answers a folder outside git, an unborn HEAD and a plain folder", async () => {
  const plain = fs.mkdtempSync(path.join(base, "plain-"));
  allowFileRoot(plain);
  assert.deepEqual(await (await request(plain)).json(), {
    isGitRepository: false,
    repositoryRoot: null,
    head: { name: null, detached: false },
    commits: [],
    hasMore: false,
  });

  const unborn = repository();
  const result = await (await request(unborn)).json();
  assert.equal(result.isGitRepository, true);
  assert.deepEqual(result.head, { name: null, detached: false });
  assert.deepEqual(result.commits, []);
});

test("refuses a folder outside the allowed roots, and a bad cwd", async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-route-outside-"));
  allowFileRoot(base);
  assert.equal((await request(outside)).status, 403);
  assert.equal((await request(null)).status, 400);
  assert.equal((await request("relative/path")).status, 400);
  assert.equal((await request(path.join(base, "missing"))).status, 404);
  const file = path.join(base, "file.txt");
  fs.writeFileSync(file, "text\n");
  // The cwd is a folder, never a file inside one.
  assert.equal((await request(file)).status, 400);
  fs.rmSync(outside, { recursive: true, force: true });
});
