export type GitFileStatusKind =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "conflict";

export interface GitFileStatus {
  filePath: string;
  status: GitFileStatusKind;
  code: "M" | "A" | "D" | "R" | "U" | "C";
  indexStatus: string;
  worktreeStatus: string;
}

export interface GitStatusResponse {
  isGitRepository: boolean;
  repositoryRoot: string | null;
  files: GitFileStatus[];
  additions: number;
  deletions: number;
}

export interface GitFileDiffResponse {
  supported: boolean;
  status?: GitFileStatusKind;
  patch?: string;
}

/** What a ref chip on a history row says it is. */
export type GitRefKind = "head" | "branch" | "remote" | "tag";

/** A ref the scope menu lists: a branch, a remote-tracking branch, or a commit tag. */
export type GitRefListKind = Exclude<GitRefKind, "head">;

/** One ref of the repository, as `/api/git/refs` names it. */
export interface GitRefEntry {
  /** The canonical name the log scope asks for: `refs/heads/main`, `refs/tags/v1`. */
  fullName: string;
  /** The short name the menu shows. */
  name: string;
  kind: GitRefListKind;
  /** True when HEAD points at this branch. */
  current: boolean;
}

export interface GitRefsResponse {
  isGitRepository: boolean;
  repositoryRoot: string | null;
  head: { name: string | null; detached: boolean };
  refs: GitRefEntry[];
}

/** Which history the log reads: HEAD's own line, every ref, or one named ref. */
export type GitLogScope =
  | { kind: "head" }
  | { kind: "all" }
  | { kind: "ref"; fullName: string };

export interface GitCommitRef {
  name: string;
  kind: GitRefKind;
}

/** One row of the history list: everything a row shows, and what the graph lays out. */
export interface GitCommit {
  hash: string;
  parents: string[];
  author: string;
  /** Unix seconds, as git records it. */
  authoredAt: number;
  subject: string;
  refs: GitCommitRef[];
}

export interface GitLogResponse {
  isGitRepository: boolean;
  repositoryRoot: string | null;
  /** An unborn HEAD, or a folder outside git, names no branch and is not detached. */
  head: { name: string | null; detached: boolean };
  commits: GitCommit[];
  hasMore: boolean;
}

/** A file one commit changed, as its own `git show` names it. */
export interface GitCommitFile {
  /** Repo-relative and posix, after the change. */
  path: string;
  /** A rename's or copy's source. */
  originalPath?: string;
  status: GitFileStatusKind;
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface GitCommitDetail {
  hash: string;
  parents: string[];
  author: string;
  authorEmail: string;
  authoredAt: number;
  subject: string;
  body: string;
  files: GitCommitFile[];
}

/** One commit's message and who wrote it, without its changed files: a row's hover card. */
export type GitCommitMessage = Omit<GitCommitDetail, "files">;
