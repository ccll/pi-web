import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-refs-route-")));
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
  const url = new URL("http://localhost/api/git/refs");
  if (cwd !== null) url.searchParams.set("cwd", cwd);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return GET(new NextRequest(url));
}

test("lists branches, remotes and commit tags", async () => {
  const root = repository();
  git(root, "checkout", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, "a.txt"), "one\n");
  git(root, "add", ".");
  commit(root, "base");
  git(root, "branch", "feature");
  const head = git(root, "rev-parse", "HEAD").trim();
  // A remote-tracking branch, the remote's own HEAD pointer, a lightweight tag,
  // an annotated tag and an annotated tag that points at a tree instead of a commit.
  git(root, "update-ref", "refs/remotes/origin/main", head);
  git(root, "update-ref", "refs/remotes/origin/HEAD", head);
  git(root, "tag", "light");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", "v1", "-m", "t1");
  const tree = git(root, "rev-parse", "HEAD^{tree}").trim();
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "tag", "-a", "tree-only", "-m", "tree", tree);

  const response = await request(root);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.isGitRepository, true);
  assert.equal(body.repositoryRoot, root);
  assert.deepEqual(body.head, { name: "main", detached: false });
  assert.deepEqual(body.refs, [
    { fullName: "refs/heads/feature", name: "feature", kind: "branch", current: false },
    { fullName: "refs/heads/main", name: "main", kind: "branch", current: true },
    { fullName: "refs/remotes/origin/main", name: "origin/main", kind: "remote", current: false },
    { fullName: "refs/tags/light", name: "light", kind: "tag", current: false },
    { fullName: "refs/tags/v1", name: "v1", kind: "tag", current: false },
  ]);
});

test("refuses a folder outside the allowed roots, and a bad cwd", async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-refs-route-outside-"));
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

test("answers a folder outside git with the flag that says so", async () => {
  const plain = fs.mkdtempSync(path.join(base, "plain-"));
  allowFileRoot(plain);
  assert.deepEqual(await (await request(plain)).json(), {
    isGitRepository: false,
    repositoryRoot: null,
    head: { name: null, detached: false },
    refs: [],
  });
});
