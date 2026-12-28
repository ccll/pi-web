import { execFile } from "child_process";
import { promisify } from "util";
import { findRepositoryRoot } from "./git-changes";
import { readOnlyGitEnvironment } from "./git-environment";
import type {
  GitCommit,
  GitCommitDetail,
  GitCommitFile,
  GitCommitMessage,
  GitCommitRef,
  GitFileStatusKind,
  GitLogResponse,
  GitLogScope,
  GitRefEntry,
  GitRefListKind,
  GitRefsResponse,
} from "./git-types";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 10_000;
const GIT_LOG_MAX_BUFFER = 8 * 1024 * 1024;
// A commit's file list is bounded by its own paths, never by the size of its trees.
const GIT_COMMIT_MAX_BUFFER = 4 * 1024 * 1024;

const NUL = "\x00";
const RECORD_SEPARATOR = "\x1e";
/** `%H %P %an %at %D %s`, NUL-separated, one record per commit. */
const LOG_FIELDS = ["%H", "%P", "%an", "%at", "%D", "%s"];
const LOG_FORMAT = `${LOG_FIELDS.join("%x00")}%x1e`;
/** `%H %P %an %ae %at %s %b`: the body is last, so its newlines take no parsing. */
const DETAIL_FIELDS = ["%H", "%P", "%an", "%ae", "%at", "%s", "%b"];
const DETAIL_FORMAT = DETAIL_FIELDS.join("%x00");
/** One `for-each-ref` line per ref, fields NUL-separated like the log's records. */
const REF_FORMAT = [
  "%(refname)",
  "%(objecttype)",
  "%(objectname)",
  "%(*objecttype)",
  "%(*objectname)",
  "%(HEAD)",
  "%(upstream:short)",
].join("%00");

/** What one git child gets: a bigger buffer, and the request whose abort kills it. */
interface GitRunOptions {
  maxBuffer?: number;
  signal?: AbortSignal;
}

// Every child here only reads: no index, no lock, no hook the repository configures.
async function git(
  cwd: string,
  args: string[],
  { maxBuffer = GIT_LOG_MAX_BUFFER, signal }: GitRunOptions = {},
): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    timeout: GIT_TIMEOUT_MS,
    maxBuffer,
    env: readOnlyGitEnvironment(),
    signal,
  });
  return stdout;
}

export interface GitLogOptions {
  limit: number;
  skip: number;
  /** Defaults to HEAD's own line. */
  scope?: GitLogScope;
  /** Follow only each commit's first parent. */
  firstParent?: boolean;
  signal?: AbortSignal;
}

/** What may reach git as a revision: a hex hash and nothing else, so no option can. */
export function isCommitHash(value: string): boolean {
  return /^[0-9a-f]{4,40}$/i.test(value);
}

/** The asked-for ref is not one git reports, so it never reaches a git argument. */
export class GitRefNotFoundError extends Error {
  constructor(readonly fullName: string) {
    super("Ref not found");
    this.name = "GitRefNotFoundError";
  }
}

/** A listed ref and the commit it points at; the commit is what `git log` may receive. */
export interface ParsedGitRef extends GitRefEntry {
  commit: string;
}

function refKindOf(fullName: string): GitRefListKind | null {
  if (fullName.startsWith("refs/heads/")) return "branch";
  if (fullName.startsWith("refs/tags/")) return "tag";
  if (fullName.startsWith("refs/remotes/")) {
    // A remote's own `origin/HEAD` pointer names no branch to read. Lightweight
    // tags point at a commit already; an annotated one peels to its commit.
    return fullName.slice("refs/remotes/".length).endsWith("/HEAD") ? null : "remote";
  }
  return null;
}

function shortRefName(fullName: string, kind: GitRefListKind): string {
  const prefix = kind === "branch" ? "refs/heads/" : kind === "remote" ? "refs/remotes/" : "refs/tags/";
  return fullName.slice(prefix.length);
}

/**
 * Parse `for-each-ref`'s lines into refs the scope menu can offer. A ref that does
 * not resolve to a commit (a tag of a tree or blob) cannot name a history and is
 * skipped, and so is a remote's own HEAD pointer.
 */
export function parseGitRefEntries(output: string): ParsedGitRef[] {
  const entries: ParsedGitRef[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line) continue;
    const fields = line.split(NUL);
    if (fields.length < 6) continue;
    const [fullName, objectType, objectName, peeledType, peeledName, headMark] = fields;
    const commit = objectType === "commit"
      ? objectName
      : objectType === "tag" && peeledType === "commit"
        ? peeledName
        : null;
    if (!commit) continue;
    const kind = refKindOf(fullName);
    if (!kind) continue;
    entries.push({
      fullName,
      name: shortRefName(fullName, kind),
      kind,
      current: headMark.trim() === "*",
      commit,
    });
  }
  return entries;
}

async function readRefEntries(repositoryRoot: string, signal?: AbortSignal): Promise<ParsedGitRef[]> {
  const output = await git(repositoryRoot, [
    "for-each-ref",
    `--format=${REF_FORMAT}`,
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ], { signal });
  return parseGitRefEntries(output);
}

/** The repository's branches, remote-tracking branches and commit tags for the scope menu. */
export async function getGitRefs(cwd: string, signal?: AbortSignal): Promise<GitRefsResponse> {
  const repositoryRoot = await findRepositoryRoot(cwd, signal);
  signal?.throwIfAborted();
  if (!repositoryRoot) {
    return {
      isGitRepository: false,
      repositoryRoot: null,
      head: { name: null, detached: false },
      refs: [],
    };
  }

  const [head, entries] = await Promise.all([
    readHead(repositoryRoot, signal),
    readRefEntries(repositoryRoot, signal),
  ]);
  signal?.throwIfAborted();
  // Same shape as the log: an unborn HEAD names no branch and is not detached.
  return {
    isGitRepository: true,
    repositoryRoot,
    head: head ?? { name: null, detached: false },
    refs: entries.map(({ fullName, name, kind, current }) => ({ fullName, name, kind, current })),
  };
}

/** The args of one log page. Only fixed flags, bounded counts and a resolved hash reach git. */
function logArgs(
  scope: GitLogScope,
  firstParent: boolean,
  limit: number,
  skip: number,
  refCommit: string | null,
): string[] {
  const args = ["log", "--date-order", "--no-color", "--no-show-signature"];
  if (firstParent) args.push("--first-parent");
  args.push(`--pretty=format:${LOG_FORMAT}`);
  if (scope.kind === "all") args.push("--all");
  args.push("-n", String(limit + 1), `--skip=${skip}`);
  if (refCommit) args.push(refCommit);
  return args;
}

/** The history list: one page of commits, newest first, and the branch HEAD is on. */
export async function getGitLog(
  cwd: string,
  { limit, skip, scope = { kind: "head" }, firstParent = false, signal }: GitLogOptions,
): Promise<GitLogResponse> {
  const repositoryRoot = await findRepositoryRoot(cwd, signal);
  signal?.throwIfAborted();
  if (!repositoryRoot) {
    return {
      isGitRepository: false,
      repositoryRoot: null,
      head: { name: null, detached: false },
      commits: [],
      hasMore: false,
    };
  }

  const head = await readHead(repositoryRoot, signal);
  signal?.throwIfAborted();
  // An unborn HEAD holds no commit yet; the panel says so instead of listing nothing.
  if (!head) {
    return {
      isGitRepository: true,
      repositoryRoot,
      head: { name: null, detached: false },
      commits: [],
      hasMore: false,
    };
  }

  // A named ref is matched against what git itself reports, then resolved to its
  // commit: the argument git log sees is a hex hash, never the request's string.
  let refCommit: string | null = null;
  if (scope.kind === "ref") {
    const entry = (await readRefEntries(repositoryRoot, signal)).find(
      (candidate) => candidate.fullName === scope.fullName,
    );
    signal?.throwIfAborted();
    if (!entry) throw new GitRefNotFoundError(scope.fullName);
    refCommit = entry.commit;
  }

  const [output, remotes] = await Promise.all([
    git(repositoryRoot, logArgs(scope, firstParent, limit, skip, refCommit), { signal }),
    readRemotes(repositoryRoot, signal),
  ]);
  signal?.throwIfAborted();
  const page = takeLogPage(parseGitLogRecords(output, remotes), limit);
  return { isGitRepository: true, repositoryRoot, head, ...page };
}

/** One commit's message and author, from `git show -s`; null when git answers nothing. */
async function readCommitMessage(
  repositoryRoot: string,
  rev: string,
  signal?: AbortSignal,
): Promise<GitCommitMessage | null> {
  let detail: string;
  try {
    detail = await git(repositoryRoot, ["show", "-s", `--format=${DETAIL_FORMAT}`, rev], { signal });
  } catch {
    signal?.throwIfAborted();
    // A rewritten branch leaves the row's hash unanswered.
    return null;
  }
  // git writes one newline after the format, so the body's own end is the last.
  const fields = detail.replace(/\r?\n$/, "").split(NUL);
  if (fields.length < DETAIL_FIELDS.length) return null;
  const [hash, parents, author, authorEmail, authoredAt, subject, body] = fields;
  return {
    hash,
    parents: parents ? parents.split(" ") : [],
    author,
    authorEmail,
    authoredAt: Number(authoredAt) || 0,
    subject,
    body,
  };
}

/**
 * One commit's message and author alone: the hover card a row shows. The changed files
 * cost three more `git show` runs and the card never lists them, so they stay out.
 */
export async function getGitCommitMessage(
  cwd: string,
  rev: string,
  signal?: AbortSignal,
): Promise<GitCommitMessage | null> {
  const repositoryRoot = await findRepositoryRoot(cwd, signal);
  signal?.throwIfAborted();
  if (!repositoryRoot) return null;
  return readCommitMessage(repositoryRoot, rev, signal);
}

/** The commit a row opens: its message, who wrote it, and the files it changed. */
export async function getGitCommit(
  cwd: string,
  rev: string,
  signal?: AbortSignal,
): Promise<GitCommitDetail | null> {
  const repositoryRoot = await findRepositoryRoot(cwd, signal);
  signal?.throwIfAborted();
  if (!repositoryRoot) return null;

  const message = await readCommitMessage(repositoryRoot, rev, signal);
  if (!message) return null;

  const [nameStatus, numstat] = await Promise.all([
    git(repositoryRoot, ["show", "-M", "--first-parent", "--name-status", "-z", "--format=", rev], {
      maxBuffer: GIT_COMMIT_MAX_BUFFER,
      signal,
    }),
    git(repositoryRoot, ["show", "-M", "--first-parent", "--numstat", "-z", "--format=", rev], {
      maxBuffer: GIT_COMMIT_MAX_BUFFER,
      signal,
    }),
  ]);
  signal?.throwIfAborted();

  return { ...message, files: parseCommitFiles(nameStatus, numstat) };
}

/** A branch name, or a detached HEAD's short hash; null for an unborn HEAD. */
async function readHead(
  repositoryRoot: string,
  signal?: AbortSignal,
): Promise<{ name: string | null; detached: boolean } | null> {
  try {
    const short = (await git(repositoryRoot, ["rev-parse", "--short", "HEAD"], { signal })).trim();
    const branch = (await git(repositoryRoot, ["rev-parse", "--abbrev-ref", "HEAD"], { signal })).trim();
    // An unborn HEAD answers "HEAD" too, and has no commit to name; it failed above.
    if (!branch || branch === "HEAD") return { name: short || null, detached: true };
    return { name: branch, detached: false };
  } catch {
    return null;
  }
}

/** The repository's remote names: `%D` writes a tracking ref as `<remote>/<branch>`. */
async function readRemotes(repositoryRoot: string, signal?: AbortSignal): Promise<string[]> {
  try {
    return (await git(repositoryRoot, ["remote"], { signal })).split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Split git's `--pretty=format:` output into commits. Records end with `\x1e`, and
 * git writes a newline before the next one. A subject that holds the record
 * separator arrives as a chunk of its own, since `%s` never holds a newline.
 */
export function parseGitLogRecords(output: string, remotes: readonly string[] = []): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const chunk of output.split(RECORD_SEPARATOR)) {
    const record = chunk.startsWith("\n") ? chunk.slice(1) : chunk;
    if (!record) continue;
    const fields = record.split(NUL);
    const previous = commits[commits.length - 1];
    if (fields.length < LOG_FIELDS.length) {
      // The rest of a subject that held the separator, not a record of its own.
      if (previous && !record.includes("\n")) previous.subject += `${RECORD_SEPARATOR}${record}`;
      continue;
    }
    const [hash, parents, author, authoredAt, decorations, subject] = fields;
    commits.push({
      hash,
      parents: parents ? parents.split(" ") : [],
      author,
      authoredAt: Number(authoredAt) || 0,
      subject,
      refs: parseGitCommitRefs(decorations, remotes),
    });
  }
  return commits;
}

/**
 * `%D`'s decorations as ref chips. A remote-tracking ref prints `<remote>/<branch>`,
 * so `remotes` is what keeps it apart from a branch named `feat/x`. A bare `HEAD`
 * names nothing, and `origin/HEAD -> origin/main` is the remote's own pointer: the
 * tracking ref beside it already says which branch it is.
 */
export function parseGitCommitRefs(
  decorations: string,
  remotes: readonly string[] = [],
): GitCommitRef[] {
  const refs: GitCommitRef[] = [];
  for (const entry of decorations.split(",")) {
    const decoration = entry.trim();
    if (!decoration) continue;
    if (decoration.startsWith("tag: ")) {
      refs.push({ name: decoration.slice(5), kind: "tag" });
    } else if (decoration.startsWith("HEAD -> ")) {
      refs.push({ name: decoration.slice(8), kind: "head" });
    } else if (decoration !== "HEAD" && !decoration.includes(" -> ")) {
      const [first] = decoration.split("/");
      refs.push({ name: decoration, kind: remotes.includes(first) ? "remote" : "branch" });
    }
  }
  return refs;
}

/** One page of the loaded commits, and whether git holds more below it. */
export function takeLogPage(
  commits: readonly GitCommit[],
  limit: number,
): { commits: GitCommit[]; hasMore: boolean } {
  const hasMore = commits.length > limit;
  return { commits: hasMore ? commits.slice(0, limit) : [...commits], hasMore };
}

const STATUS_BY_LETTER: Record<string, GitFileStatusKind> = {
  A: "added",
  // A copy is a file this commit added; the history list has no chip for it.
  C: "added",
  D: "deleted",
  M: "modified",
  R: "renamed",
  T: "modified",
  U: "conflict",
};

interface ChangedPath {
  status: GitFileStatusKind;
  path: string;
  originalPath?: string;
}

interface LineStats {
  additions: number;
  deletions: number;
  binary: boolean;
}

/**
 * Zip `--name-status -z` (the file list) with `--numstat -z` (the counts) by path.
 * A rename's name-status row carries its source, and its numstat row writes the two
 * names after the numbers instead of beside them. A `- -` row is a binary file.
 */
export function parseCommitFiles(nameStatus: string, numstat: string): GitCommitFile[] {
  const stats = parseNumstat(numstat);
  return parseNameStatus(nameStatus).map((changed) => {
    const lines = stats.get(changed.path);
    return {
      ...changed,
      additions: lines?.additions ?? 0,
      deletions: lines?.deletions ?? 0,
      binary: lines?.binary ?? false,
    };
  });
}

function parseNameStatus(output: string): ChangedPath[] {
  const records = output.split(NUL);
  const changed: ChangedPath[] = [];
  for (let index = 0; index < records.length; index++) {
    const letter = records[index];
    if (!letter) continue;
    const status = STATUS_BY_LETTER[letter[0]] ?? "modified";
    if (letter[0] === "R" || letter[0] === "C") {
      const originalPath = records[index + 1];
      const filePath = records[index + 2];
      index += 2;
      if (filePath) changed.push({ status, path: filePath, originalPath });
    } else {
      const filePath = records[index + 1];
      index += 1;
      if (filePath) changed.push({ status, path: filePath });
    }
  }
  return changed;
}

function parseNumstat(output: string): Map<string, LineStats> {
  const stats = new Map<string, LineStats>();
  const records = output.split(NUL);
  for (let index = 0; index < records.length; index++) {
    const match = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(records[index]);
    if (!match) continue;
    const [, added, deleted, inlinePath] = match;
    // A rename writes neither name beside the numbers: the source, then the path.
    const filePath = inlinePath || records[index + 2] || "";
    if (!inlinePath) index += 2;
    if (!filePath) continue;
    const binary = added === "-" || deleted === "-";
    stats.set(filePath, {
      additions: binary ? 0 : Number(added),
      deletions: binary ? 0 : Number(deleted),
      binary,
    });
  }
  return stats;
}
