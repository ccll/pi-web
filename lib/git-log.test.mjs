import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createJiti } from "jiti";

async function loadLog() {
  const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
  return jiti.import("./git-log.ts");
}

const NUL = "\u0000";
const RS = "\u001e";

/** One `--pretty=format:` record, as git writes it. */
function record({ hash, parents = "", author = "Ada", at = "1700000000", decorations = "", subject = "" }) {
  return [hash, parents, author, at, decorations, subject].join(NUL) + RS;
}

/** The records git prints: a newline before each one but the first. */
function logOutput(records) {
  return records.join("\n");
}

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

function commit(cwd, message, ...args) {
  git(cwd, "-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "commit", "--quiet", "-m", message, ...args);
}

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-"));
  git(root, "init", "--quiet");
  git(root, "config", "core.autocrlf", "false");
  git(root, "config", "core.fsmonitor", "false");
  return root;
}

test("parses one record per commit, with parents and every ref kind", async () => {
  const { parseGitLogRecords } = await loadLog();
  const commits = parseGitLogRecords(logOutput([
    record({
      hash: "1111111111111111111111111111111111111111",
      parents: "2222222222222222222222222222222222222222 3333333333333333333333333333333333333333",
      at: "1700000123",
      decorations: "HEAD -> main, origin/main, feat/api, tag: v1.0.0",
      subject: "merge a fork",
    }),
    record({ hash: "2222222222222222222222222222222222222222", subject: "root" }),
  ]), ["origin"]);

  assert.equal(commits.length, 2);
  assert.deepEqual(commits[0], {
    hash: "1111111111111111111111111111111111111111",
    parents: ["2222222222222222222222222222222222222222", "3333333333333333333333333333333333333333"],
    author: "Ada",
    authoredAt: 1700000123,
    subject: "merge a fork",
    refs: [
      { name: "main", kind: "head" },
      { name: "origin/main", kind: "remote" },
      // A branch named with a slash is a branch: only a remote's name prefixes a tracking ref.
      { name: "feat/api", kind: "branch" },
      { name: "v1.0.0", kind: "tag" },
    ],
  });
  // A root commit names no parent.
  assert.deepEqual(commits[1].parents, []);
});

test("keeps a subject that holds the record separator in one record", async () => {
  const { parseGitLogRecords } = await loadLog();
  const commits = parseGitLogRecords(
    logOutput([record({ hash: "a".repeat(40), subject: `before${RS}after` }), record({ hash: "b".repeat(40), subject: "next" })]),
  );

  assert.equal(commits.length, 2);
  assert.equal(commits[0].subject, `before${RS}after`);
  assert.equal(commits[1].hash, "b".repeat(40));
  assert.equal(commits[1].subject, "next");
});

test("names a bare HEAD and a remote's own pointer nothing", async () => {
  const { parseGitCommitRefs } = await loadLog();
  assert.deepEqual(parseGitCommitRefs("HEAD"), []);
  assert.deepEqual(parseGitCommitRefs("origin/HEAD -> origin/main"), []);
  assert.deepEqual(parseGitCommitRefs(""), []);
  assert.deepEqual(parseGitCommitRefs("HEAD -> trunk, tag: v2"), [
    { name: "trunk", kind: "head" },
    { name: "v2", kind: "tag" },
  ]);
});

test("takes a page of the log and says whether more is below it", async () => {
  const { takeLogPage } = await loadLog();
  const commits = ["1", "2", "3"].map((hash) => ({ hash, parents: [], author: "Ada", authoredAt: 0, subject: hash, refs: [] }));

  assert.deepEqual(takeLogPage(commits, 3), { commits, hasMore: false });
  const page = takeLogPage(commits, 2);
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.commits.map((item) => item.hash), ["1", "2"]);
  assert.deepEqual(takeLogPage([], 100), { commits: [], hasMore: false });
});

test("zips name-status with numstat, keeping a rename and a binary file", async () => {
  const { parseCommitFiles } = await loadLog();
  const nameStatus = ["R100", "old name.txt", "new name.ts", "M", "src/app.ts", "A", "blob.bin", "D", "gone.txt"].join(NUL) + NUL;
  // A rename writes both names after the numbers; anything else writes its own path beside them.
  const numstat = ["0", "0", ""].join("\t") + NUL + "old name.txt" + NUL + "new name.ts" + NUL
    + ["3", "1", "src/app.ts"].join("\t") + NUL
    + ["-", "-", "blob.bin"].join("\t") + NUL
    + ["0", "7", "gone.txt"].join("\t") + NUL;

  assert.deepEqual(parseCommitFiles(nameStatus, numstat), [
    { status: "renamed", path: "new name.ts", originalPath: "old name.txt", additions: 0, deletions: 0, binary: false },
    { status: "modified", path: "src/app.ts", additions: 3, deletions: 1, binary: false },
    { status: "added", path: "blob.bin", additions: 0, deletions: 0, binary: true },
    { status: "deleted", path: "gone.txt", additions: 0, deletions: 7, binary: false },
  ]);
});

test("reads a repository's own history, its head and its refs", async () => {
  const { getGitLog } = await loadLog();
  const root = repository();
  try {
    fs.writeFileSync(path.join(root, "a.txt"), "one\n");
    git(root, "add", ".");
    commit(root, "first commit");
    fs.writeFileSync(path.join(root, "a.txt"), "two\n");
    git(root, "add", ".");
    commit(root, "second commit");
    git(root, "tag", "v1.0.0");
    const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
    const head = git(root, "rev-parse", "HEAD").trim();

    const log = await getGitLog(root, { limit: 100, skip: 0 });
    assert.equal(log.isGitRepository, true);
    assert.deepEqual(log.head, { name: branch, detached: false });
    assert.equal(log.commits.length, 2);
    assert.equal(log.commits[0].hash, head);
    assert.equal(log.commits[0].subject, "second commit");
    assert.deepEqual(log.commits[0].refs, [
      { name: branch, kind: "head" },
      { name: "v1.0.0", kind: "tag" },
    ]);
    assert.equal(log.hasMore, false);

    const firstPage = await getGitLog(root, { limit: 1, skip: 0 });
    assert.equal(firstPage.commits.length, 1);
    assert.equal(firstPage.hasMore, true);
    const secondPage = await getGitLog(root, { limit: 1, skip: 1 });
    assert.equal(secondPage.commits.length, 1);
    assert.equal(secondPage.commits[0].hash, log.commits[1].hash);
    assert.equal(secondPage.hasMore, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("answers an unborn HEAD and a folder outside git without commits", async () => {
  const { getGitLog } = await loadLog();
  const root = repository();
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-plain-"));
  try {
    const unborn = await getGitLog(root, { limit: 100, skip: 0 });
    assert.equal(unborn.isGitRepository, true);
    assert.deepEqual(unborn.head, { name: null, detached: false });
    assert.deepEqual(unborn.commits, []);
    assert.equal(unborn.hasMore, false);

    const outside = await getGitLog(plain, { limit: 100, skip: 0 });
    assert.deepEqual(outside, {
      isGitRepository: false,
      repositoryRoot: null,
      head: { name: null, detached: false },
      commits: [],
      hasMore: false,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(plain, { recursive: true, force: true });
  }
});

test("names a detached HEAD by its short hash", async () => {
  const { getGitLog } = await loadLog();
  const root = repository();
  try {
    fs.writeFileSync(path.join(root, "a.txt"), "one\n");
    git(root, "add", ".");
    commit(root, "only commit");
    const head = git(root, "rev-parse", "HEAD").trim();
    git(root, "checkout", "--quiet", head);

    const log = await getGitLog(root, { limit: 10, skip: 0 });
    assert.equal(log.head.detached, true);
    assert.equal(log.head.name, git(root, "rev-parse", "--short", "HEAD").trim());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("reads one commit's message, author and the files it changed", async () => {
  const { getGitCommit } = await loadLog();
  const repo = repository();
  try {
    fs.writeFileSync(path.join(repo, "old.txt"), "one\ntwo\nthree\nfour\n");
    fs.writeFileSync(path.join(repo, "changed.txt"), "before\n");
    fs.writeFileSync(path.join(repo, "binary.bin"), Buffer.from([0x62, 0x00, 0x01, 0x02]));
    git(repo, "add", ".");
    commit(repo, "seed");
    fs.rmSync(path.join(repo, "old.txt"));
    fs.writeFileSync(path.join(repo, "old.txt"), "one\ntwo\nthree\nfour\n");
    git(repo, "mv", "old.txt", "renamed.txt");
    fs.writeFileSync(path.join(repo, "changed.txt"), "after\n");
    fs.writeFileSync(path.join(repo, "binary.bin"), Buffer.from([0x62, 0x00, 0x01, 0x03]));
    git(repo, "add", "-A");
    commit(repo, "rename and change\n\nA body paragraph.\n");
    const head = git(repo, "rev-parse", "HEAD").trim();

    const detail = await getGitCommit(repo, head);
    assert.equal(detail.hash, head);
    assert.equal(detail.subject, "rename and change");
    assert.equal(detail.body, "A body paragraph.\n");
    assert.equal(detail.author, "Ada");
    assert.equal(detail.authorEmail, "ada@example.invalid");
    assert.equal(detail.parents.length, 1);

    const renamed = detail.files.find((file) => file.path === "renamed.txt");
    assert.equal(renamed.status, "renamed");
    assert.equal(renamed.originalPath, "old.txt");
    assert.equal(renamed.additions, 0);
    assert.deepEqual(
      detail.files.find((file) => file.path === "changed.txt"),
      { status: "modified", path: "changed.txt", additions: 1, deletions: 1, binary: false },
    );
    assert.deepEqual(
      detail.files.find((file) => file.path === "binary.bin"),
      { status: "modified", path: "binary.bin", additions: 0, deletions: 0, binary: true },
    );
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("reads one commit's message alone, without its file lists", async () => {
  const { getGitCommitMessage } = await loadLog();
  const repo = repository();
  try {
    fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
    git(repo, "add", ".");
    commit(repo, "the subject\n\nAnd a body paragraph.\n");
    const head = git(repo, "rev-parse", "HEAD").trim();

    const message = await getGitCommitMessage(repo, head);
    assert.equal(message.hash, head);
    assert.equal(message.subject, "the subject");
    assert.equal(message.body, "And a body paragraph.\n");
    assert.equal(message.author, "Ada");
    assert.equal(message.parents.length, 0);
    // The hover card never lists files, so the read does not pay for their git runs.
    assert.equal("files" in message, false);

    assert.equal(await getGitCommitMessage(repo, "0123456789"), null);
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-message-plain-"));
    try {
      assert.equal(await getGitCommitMessage(plain, head), null);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test("a merge commit's changed files are the first parent's", async () => {
  const { getGitCommit } = await loadLog();
  const root = repository();
  try {
    fs.writeFileSync(path.join(root, "a.txt"), "base\n");
    git(root, "add", ".");
    commit(root, "base");
    const main = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
    git(root, "checkout", "--quiet", "-b", "other");
    fs.writeFileSync(path.join(root, "other.txt"), "theirs\n");
    git(root, "add", ".");
    commit(root, "theirs");
    git(root, "checkout", "--quiet", main);
    fs.writeFileSync(path.join(root, "ours.txt"), "ours\n");
    git(root, "add", ".");
    commit(root, "ours");
    git(root, "-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "merge", "--no-edit", "other");

    const detail = await getGitCommit(root, "HEAD");
    assert.equal(detail.parents.length, 2);
    assert.deepEqual(detail.files.map((file) => file.path).sort(), ["other.txt"]);
    assert.deepEqual(detail.files[0], { status: "added", path: "other.txt", additions: 1, deletions: 0, binary: false });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a hash git no longer holds answers nothing", async () => {
  const { getGitCommit } = await loadLog();
  const root = repository();
  try {
    fs.writeFileSync(path.join(root, "a.txt"), "one\n");
    git(root, "add", ".");
    commit(root, "only commit");
    assert.equal(await getGitCommit(root, "0123456789"), null);
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), "pi-web-git-log-commit-plain-"));
    try {
      assert.equal(await getGitCommit(plain, git(root, "rev-parse", "HEAD").trim()), null);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("keeps a subject that holds a record separator when git writes it", async () => {
  const { getGitLog } = await loadLog();
  const root = repository();
  try {
    fs.writeFileSync(path.join(root, "a.txt"), "one\n");
    git(root, "add", ".");
    commit(root, `before${RS}after`);
    const log = await getGitLog(root, { limit: 10, skip: 0 });
    assert.equal(log.commits.length, 1);
    assert.equal(log.commits[0].subject, `before${RS}after`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
