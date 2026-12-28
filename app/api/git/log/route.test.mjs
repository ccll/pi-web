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

test("lists every branch's history when scope is all", async () => {
  const root = repository();
  git(root, "checkout", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, "base.txt"), "base\n");
  git(root, "add", ".");
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  fs.writeFileSync(path.join(root, "feature.txt"), "feature\n");
  git(root, "add", ".");
  commit(root, "feature work");
  git(root, "checkout", "-q", "main");
  fs.writeFileSync(path.join(root, "main.txt"), "main\n");
  git(root, "add", ".");
  commit(root, "main work");

  const head = await (await request(root)).json();
  assert.deepEqual(head.commits.map((item) => item.subject), ["main work", "base"]);
  const headScope = await (await request(root, { scope: "head" })).json();
  assert.deepEqual(headScope.commits.map((item) => item.subject), ["main work", "base"]);

  const all = await request(root, { scope: "all" });
  assert.equal(all.status, 200);
  const result = await all.json();
  assert.deepEqual(
    result.commits.map((item) => item.subject).sort(),
    ["base", "feature work", "main work"],
  );
});

test("lists one ref's history when a ref is named", async () => {
  const root = repository();
  git(root, "checkout", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, "base.txt"), "base\n");
  git(root, "add", ".");
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  fs.writeFileSync(path.join(root, "feature.txt"), "feature\n");
  git(root, "add", ".");
  commit(root, "feature work");
  git(root, "checkout", "-q", "main");
  fs.writeFileSync(path.join(root, "main.txt"), "main\n");
  git(root, "add", ".");
  commit(root, "main work");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", "v-feature", "-m", "feature tag", "feature");

  const feature = await (await request(root, { ref: "refs/heads/feature" })).json();
  assert.deepEqual(feature.commits.map((item) => item.subject), ["feature work", "base"]);
  const tag = await (await request(root, { ref: "refs/tags/v-feature" })).json();
  assert.deepEqual(tag.commits.map((item) => item.subject), ["feature work", "base"]);
  const main = await (await request(root, { ref: "refs/heads/main" })).json();
  assert.deepEqual(main.commits.map((item) => item.subject), ["main work", "base"]);
});

test("refuses a ref git does not report, before git log runs", async () => {
  const root = repository();
  fs.writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  commit(root, "first");
  git(root, "branch", "main");

  // An unlisted name, an option-shaped string, an empty value and a scope/ref clash
  // are all the caller's mistake: 400, not a git log run with that string.
  assert.equal((await request(root, { ref: "refs/heads/missing" })).status, 400);
  assert.equal((await request(root, { ref: "--all" })).status, 400);
  assert.equal((await request(root, { ref: "" })).status, 400);
  assert.equal((await request(root, { ref: "refs/heads/main", scope: "all" })).status, 400);
  assert.equal((await request(root, { scope: "bogus" })).status, 400);
  assert.equal((await request(root, { scope: "head", ref: "refs/heads/main" })).status, 400);
});

test("follows only first parents when asked", async () => {
  const root = repository();
  git(root, "checkout", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, "base.txt"), "base\n");
  git(root, "add", ".");
  commit(root, "base");
  git(root, "checkout", "-q", "-b", "feature");
  fs.writeFileSync(path.join(root, "feature.txt"), "feature\n");
  git(root, "add", ".");
  commit(root, "feature work");
  git(root, "checkout", "-q", "main");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "merge", "--no-ff", "--no-edit", "-m", "merge feature", "feature");

  const full = await (await request(root)).json();
  assert.deepEqual(full.commits.map((item) => item.subject), ["merge feature", "feature work", "base"]);
  const firstParent = await request(root, { firstParent: "1" });
  assert.equal(firstParent.status, 200);
  const linear = await firstParent.json();
  assert.deepEqual(linear.commits.map((item) => item.subject), ["merge feature", "base"]);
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
