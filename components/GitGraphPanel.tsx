"use client";

import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { DiffView, FileViewer, type DiffLayout } from "./FileViewer";
import { MarkdownBody } from "./MarkdownBody";
import { SidebarMenu, type SidebarMenuAnchor, type SidebarMenuItem } from "./SidebarMenu";
import { BranchIcon, ChevronIcon, RefreshIcon, SpinnerIcon } from "./SidebarIcons";
import { getFileApiUrl } from "@/hooks/useFileWatch";
import { useI18n } from "@/hooks/useI18n";
import { useIsMobile } from "@/hooks/useIsMobile";
import { usePrismLanguage } from "@/hooks/usePrismLanguages";
import { useResizablePanel } from "@/hooks/useResizablePanel";
import { useTheme } from "@/hooks/useTheme";
import { EXT_TO_LANGUAGE } from "@/lib/file-languages";
import { getFileName, joinFilePath } from "@/lib/file-paths";
import { layoutGraph, type GraphEdge, type GraphLaneState, type GraphRow } from "@/lib/git-graph-lanes";
import type {
  GitCommit,
  GitCommitDetail,
  GitCommitFile,
  GitCommitMessage,
  GitCommitRef,
  GitFileDiffResponse,
  GitFileStatusKind,
  GitLogResponse,
  GitRefEntry,
  GitRefsResponse,
} from "@/lib/git-types";
import { formatRelativeTime } from "@/lib/i18n/format";
import type { MessageKey } from "@/lib/i18n/types";

/** Rows a page asks for; the route caps a page at 500. */
const PAGE_SIZE = 100;
/** The lane graph's geometry: one column per lane, one row tall as its text. */
const LANE_WIDTH = 12;
const ROW_HEIGHT = 40;
/** Lanes wrap around a fixed palette (git-graph.css): a lane's hue repeats past it. */
const LANE_HUES = 8;
/** The message pane under the list: its default height, the reader's limits, and the
    rows that must stay on screen above it. */
const PREVIEW_DEFAULT_HEIGHT = 240;
const PREVIEW_MIN_HEIGHT = 120;
const PREVIEW_MAX_HEIGHT = 560;
const PREVIEW_LIST_MIN_HEIGHT = 140;
/** The patch pane under the commit's message: its default height, the reader's limits, and
    the head plus message pane that must stay on screen above it. */
const PATCH_DEFAULT_HEIGHT = 320;
const PATCH_MIN_HEIGHT = 120;
const PATCH_MAX_HEIGHT = 900;
const PATCH_MESSAGE_MIN_HEIGHT = 180;

interface Props {
  cwd: string;
  /** Bumped by whatever may have committed since: a run ending, the window getting focus. */
  refreshKey?: number;
  /** Open a changed file in the files panel, as the changes list does. */
  onOpenFile: (filePath: string) => void;
}

/** The panel is two views, and no booleans: the list, or one commit of it. */
type GitHistoryView = { view: "list" } | { view: "commit"; hash: string };

/** Which history the list reads: HEAD's line, every ref, or one listed ref. */
type HistoryScope =
  | { kind: "head" }
  | { kind: "all" }
  | { kind: "ref"; ref: GitRefEntry };

export interface GitLogRequestParams {
  cwd: string;
  limit: number;
  skip: number;
  scope: HistoryScope;
  firstParent: boolean;
}

/**
 * The `/api/git/log` query for a scope and the first-parent switch: the same fields for
 * the first page and for the page below it, so paging stays inside the chosen history.
 */
export function gitLogParams({ cwd, limit, skip, scope, firstParent }: GitLogRequestParams): URLSearchParams {
  const params = new URLSearchParams({ cwd, limit: String(limit), skip: String(skip) });
  if (scope.kind === "all") params.set("scope", "all");
  else if (scope.kind === "ref") params.set("ref", scope.ref.fullName);
  if (firstParent) params.set("firstParent", "1");
  return params;
}

function scopeKeyOf(scope: HistoryScope): string {
  return scope.kind === "ref" ? `ref:${scope.ref.fullName}` : scope.kind;
}

/** The commits loaded so far, their rows, and the lanes the next page starts from. */
interface HistoryPage {
  commits: GitCommit[];
  rows: GraphRow[];
  laneState: GraphLaneState;
  hasMore: boolean;
}

const EMPTY_PAGE: HistoryPage = { commits: [], rows: [], laneState: { lanes: [] }, hasMore: false };

type PatchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; patch: string }
  // Git answered, and has no patch to give: a rename that moved nothing, a merge it
  // shows no change for, a file it refuses to diff.
  | { status: "none" }
  | { status: "binary" }
  | { status: "failed" };

const MemoizedDiffView = memo(DiffView);

/** A changed file's chip: the changes view's own words for its status. */
const FILE_STATUS_KEYS: Record<GitFileStatusKind, MessageKey> = {
  modified: "files.modified",
  added: "files.added",
  deleted: "files.deleted",
  renamed: "files.renamed",
  untracked: "files.untracked",
  conflict: "files.conflict",
};

function shortHash(hash: string): string {
  return hash.slice(0, 7);
}

/** The Prism grammar `/api/files` would name for this path, by its extension alone. */
function fileLanguage(filePath: string): string {
  const name = getFileName(filePath).toLowerCase();
  return EXT_TO_LANGUAGE[name.split(".").pop() ?? ""] ?? "text";
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The repository's commit history as a lane graph, and one commit's message, files
 * and patches. Read-only: nothing here writes to the repository.
 */
export function GitGraphPanel({ cwd, refreshKey = 0, onOpenFile }: Props) {
  const { locale, t } = useI18n();
  const { isDark } = useTheme();
  const isMobile = useIsMobile();
  const [scope, setScope] = useState<HistoryScope>({ kind: "head" });
  const [firstParent, setFirstParent] = useState(false);
  const [refs, setRefs] = useState<GitRefEntry[]>([]);
  const [refsKey, setRefsKey] = useState(0);
  const [scopeMenu, setScopeMenu] = useState<{ anchor: SidebarMenuAnchor; opener: HTMLElement } | null>(null);
  const [log, setLog] = useState<GitLogResponse | null>(null);
  const [page, setPage] = useState<HistoryPage>(EMPTY_PAGE);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [logError, setLogError] = useState<string | null>(null);
  const [logKey, setLogKey] = useState(0);
  const [view, setView] = useState<GitHistoryView>({ view: "list" });
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [detail, setDetail] = useState<GitCommitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailMissing, setDetailMissing] = useState(false);
  const [detailKey, setDetailKey] = useState(0);
  const [selectedFile, setSelectedFile] = useState<GitCommitFile | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [patch, setPatch] = useState<PatchState>({ status: "idle" });
  const [filePresent, setFilePresent] = useState(false);
  const [hashCopied, setHashCopied] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewCommit, setPreviewCommit] = useState<GitCommit | null>(null);
  const [previewMessage, setPreviewMessage] = useState<GitCommitMessage | null>(null);
  const previewHashRef = useRef<string | null>(null);
  const previewCacheRef = useRef(new Map<string, GitCommitMessage>());
  const listViewRef = useRef<HTMLDivElement>(null);
  const previewHeightRef = useRef(PREVIEW_DEFAULT_HEIGHT);
  const patchHeightRef = useRef(PATCH_DEFAULT_HEIGHT);
  const listRef = useRef<HTMLDivElement>(null);
  const commitRef = useRef<HTMLDivElement>(null);
  // The diff layout is the reader's, not the pane's width: one key switches it.
  const [diffLayout, setDiffLayout] = useState<DiffLayout>("split");
  const toggleDiffLayout = useCallback(() => {
    setDiffLayout((layout) => (layout === "split" ? "stacked" : "split"));
  }, []);
  const otherDiffLayoutLabel = diffLayout === "split" ? t("gitHistory.diffInline") : t("gitHistory.diffSplit");
  const language = selectedFile ? fileLanguage(selectedFile.path) : "text";
  const prismReady = usePrismLanguage(language, patch.status === "ready");
  // The message pane is resizable the way the sidebar's files section is: a drag, the
  // arrows, Home/End or Enter on its separator, and the height kept in localStorage.
  const previewSizer = useResizablePanel({
    ariaLabel: t("gitHistory.resizePreview"),
    axis: "vertical",
    cssVariable: "--git-preview-height",
    defaultWidth: PREVIEW_DEFAULT_HEIGHT,
    getMaxWidth: () => {
      const listView = listViewRef.current;
      const height = listView?.clientHeight ?? 0;
      return Math.max(PREVIEW_MIN_HEIGHT, (height || 600) - PREVIEW_LIST_MIN_HEIGHT);
    },
    growthDirection: "up",
    maxWidth: PREVIEW_MAX_HEIGHT,
    minWidth: PREVIEW_MIN_HEIGHT,
    persistClamp: false,
    storageKey: "pi-web:git-history-preview-height",
    widthRef: previewHeightRef,
  });
  // The patch pane takes the same drag, keys and storage as the message pane. Its own pane,
  // not the message's: the two heights are the reader's separately, so the patch keeps its
  // height when another file, or another commit, puts a longer or shorter patch in it.
  const patchSizer = useResizablePanel({
    ariaLabel: t("gitHistory.resizePatch"),
    axis: "vertical",
    cssVariable: "--git-patch-height",
    defaultWidth: PATCH_DEFAULT_HEIGHT,
    getMaxWidth: () => {
      const commit = commitRef.current;
      const height = commit?.clientHeight ?? 0;
      return Math.max(PATCH_MIN_HEIGHT, (height || 600) - PATCH_MESSAGE_MIN_HEIGHT);
    },
    growthDirection: "up",
    maxWidth: PATCH_MAX_HEIGHT,
    minWidth: PATCH_MIN_HEIGHT,
    persistClamp: false,
    storageKey: "pi-web:git-history-patch-height",
    widthRef: patchHeightRef,
  });

  // Clearing the row's message pane: the same steps for Escape, another folder and a
  // change of scope.
  const hidePreview = useCallback(() => {
    previewHashRef.current = null;
    setPreviewOpen(false);
    setPreviewCommit(null);
    setPreviewMessage(null);
  }, []);

  const changeScope = useCallback((next: HistoryScope) => {
    setScopeMenu(null);
    setScope((current) => (scopeKeyOf(current) === scopeKeyOf(next) ? current : next));
  }, []);

  const openScopeMenu = useCallback((opener: HTMLElement) => {
    const rect = opener.getBoundingClientRect();
    setScopeMenu({
      anchor: {
        kind: "rect",
        rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
        align: "start",
      },
      opener,
    });
    // Branches come and go outside this page; opening the menu rereads them.
    setRefsKey((key) => key + 1);
  }, []);

  const closeScopeMenu = useCallback(() => setScopeMenu(null), []);

  const loadLog = useCallback(async (signal: AbortSignal): Promise<void> => {
    const params = gitLogParams({ cwd, limit: PAGE_SIZE, skip: 0, scope, firstParent });
    const response = await fetch(`/api/git/log?${params}`, { signal });
    const body = await response.json() as GitLogResponse & { error?: string };
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    const laid = layoutGraph(body.commits, { lanes: [] });
    setLog(body);
    setPage({ commits: body.commits, rows: laid.rows, laneState: laid.state, hasMore: body.hasMore });
    setSelectedIndex((index) => Math.min(index, Math.max(body.commits.length - 1, 0)));
  }, [cwd, scope, firstParent]);

  // The first page, and again when the folder or the refresh counter moves.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLogError(null);
    loadLog(controller.signal)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLogError(errorText(error));
        setPage(EMPTY_PAGE);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadLog, refreshKey, logKey]);

  const scopeKey = scopeKeyOf(scope);
  const queryKey = `${scopeKey}:${firstParent ? "1" : "0"}`;
  const queryKeyRef = useRef(queryKey);
  // Another scope or first-parent setting is another history: its list starts at the top
  // with no row or message pane carried over from the one that was showing. A refresh
  // keeps the query key, so it keeps the reader's place instead.
  useEffect(() => {
    if (queryKeyRef.current === queryKey) return;
    queryKeyRef.current = queryKey;
    setSelectedIndex(0);
    setLoadingMore(false);
    hidePreview();
    listRef.current?.scrollTo({ top: 0 });
  }, [queryKey, hidePreview]);

  // The scope menu offers HEAD, all branches and the repository's refs. The list is reread
  // on mount, on refresh, and whenever the menu opens.
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ cwd });
    fetch(`/api/git/refs?${params}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json() as GitRefsResponse;
        if (!controller.signal.aborted && body.isGitRepository) setRefs(body.refs);
      })
      .catch(() => {
        // Without the list the menu still offers HEAD and all branches; the log's own
        // error says what went wrong with the repository.
      });
    return () => controller.abort();
  }, [cwd, refreshKey, logKey, refsKey]);

  const loadMore = useCallback(async (): Promise<void> => {
    if (loadingMore || !page.hasMore) return;
    setLoadingMore(true);
    try {
      const params = gitLogParams({
        cwd,
        limit: PAGE_SIZE,
        skip: page.commits.length,
        scope,
        firstParent,
      });
      const response = await fetch(`/api/git/log?${params}`);
      const body = await response.json() as GitLogResponse & { error?: string };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      setPage((previous) => {
        // Laid out from the lanes the page above ended with: a lane waiting for a
        // commit this page holds does not open a second lane for it.
        const laid = layoutGraph(body.commits, previous.laneState);
        return {
          commits: [...previous.commits, ...body.commits],
          rows: [...previous.rows, ...laid.rows],
          laneState: laid.state,
          hasMore: body.hasMore,
        };
      });
    } catch (error) {
      setLogError(errorText(error));
    } finally {
      setLoadingMore(false);
    }
  }, [cwd, scope, firstParent, loadingMore, page.commits.length, page.hasMore]);

  // One commit's message and files, whenever the commit view names one.
  useEffect(() => {
    if (view.view !== "commit") {
      setDetail(null);
      setDetailError(null);
      setDetailMissing(false);
      setSelectedFile(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    setDetailMissing(false);
    const params = new URLSearchParams({ cwd, rev: view.hash });
    fetch(`/api/git/commit?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as GitCommitDetail & { error?: string };
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setDetailMissing(true);
          setDetail(null);
          return;
        }
        if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
        setDetail(body);
        setSelectedFile(body.files[0] ?? null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setDetailError(errorText(error));
        setDetail(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [cwd, view, detailKey]);

  // The selected file's patch, as the commit changed it.
  useEffect(() => {
    if (view.view !== "commit" || !selectedFile) {
      setPatch({ status: "idle" });
      return;
    }
    if (selectedFile.binary) {
      setPatch({ status: "binary" });
      return;
    }
    const controller = new AbortController();
    setPatch({ status: "loading" });
    const params = new URLSearchParams({
      cwd,
      path: joinFilePath(cwd, selectedFile.path),
      rev: view.hash,
    });
    // A rename pairs its sides only when both names are asked for.
    if (selectedFile.originalPath) params.set("originalPath", joinFilePath(cwd, selectedFile.originalPath));
    fetch(`/api/git/diff?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as GitFileDiffResponse & { error?: string };
        if (controller.signal.aborted) return;
        if (!response.ok) setPatch({ status: "failed" });
        else if (body.supported && typeof body.patch === "string") setPatch({ status: "ready", patch: body.patch });
        else setPatch({ status: "none" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPatch({ status: "failed" });
      });
    return () => controller.abort();
  }, [cwd, selectedFile, view]);

  // A file the work tree still has can preview here; one it no longer has
  // (deleted since, or in a commit whose folder moved) leaves only the patch.
  const selectedPath = selectedFile ? joinFilePath(cwd, selectedFile.path) : null;
  const showPreview = previewPath !== null && previewPath === selectedPath && filePresent;

  // The preview belongs to the selection it was turned on for: picking another
  // file (or coming back to one) starts at its diff again.
  useEffect(() => {
    setPreviewPath(null);
  }, [selectedPath]);

  useEffect(() => {
    if (!selectedPath) {
      setFilePresent(false);
      return;
    }
    const controller = new AbortController();
    fetch(getFileApiUrl(selectedPath, "meta"), { signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted) setFilePresent(response.ok);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFilePresent(false);
      });
    return () => controller.abort();
  }, [selectedPath]);

  useEffect(() => {
    if (!hashCopied) return;
    const timer = setTimeout(() => setHashCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [hashCopied]);

  const openCommit = useCallback((hash: string) => {
    setPreviewPath(null);
    setView({ view: "commit", hash });
    setPatch({ status: "idle" });
  }, []);

  const backToList = useCallback(() => {
    setPreviewPath(null);
    setView({ view: "list" });
  }, []);

  const copyHash = useCallback((hash: string) => {
    void navigator.clipboard?.writeText(hash).then(() => setHashCopied(true), () => setHashCopied(false));
  }, []);

  // Selecting a row is the browsing gesture: the pane under the list shows its message,
  // and only a second click (or Enter) opens the commit. One request per hash, kept for
  // the panel's life, and the pane's height is the reader's, never the content's.
  const selectCommit = useCallback((index: number, commit: GitCommit) => {
    setSelectedIndex(index);
    setPreviewOpen(true);
    setPreviewCommit(commit);
    previewHashRef.current = commit.hash;
    const cached = previewCacheRef.current.get(commit.hash);
    if (cached) {
      setPreviewMessage(cached);
      return;
    }
    setPreviewMessage(null);
    const params = new URLSearchParams({ cwd, rev: commit.hash, message: "1" });
    fetch(`/api/git/commit?${params}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const message = await response.json() as GitCommitMessage;
        previewCacheRef.current.set(commit.hash, message);
        if (previewHashRef.current === commit.hash) setPreviewMessage(message);
      })
      .catch(() => {
        // The row's own line still names the commit when the message cannot be read.
        if (previewHashRef.current !== commit.hash) return;
        setPreviewMessage({
          hash: commit.hash,
          parents: commit.parents,
          author: commit.author,
          authorEmail: "",
          authoredAt: commit.authoredAt,
          subject: commit.subject,
          body: "",
        });
      });
  }, [cwd]);

  // The first click on a row selects it and opens the pane; a click on the row that is
  // already selected opens the commit itself.
  const activateRow = useCallback((index: number, commit: GitCommit) => {
    if (previewOpen && index === selectedIndex) openCommit(commit.hash);
    else selectCommit(index, commit);
  }, [openCommit, previewOpen, selectCommit, selectedIndex]);

  useEffect(() => {
    previewCacheRef.current.clear();
    hidePreview();
  }, [cwd, hidePreview]);

  // A page that no longer holds the selected commit leaves the pane saying nothing.
  useEffect(() => {
    if (previewCommit && !page.commits.some((commit) => commit.hash === previewCommit.hash)) hidePreview();
  }, [page.commits, previewCommit, hidePreview]);

  // The pane's stored height can only be applied once it is mounted, which happens after
  // the first page of commits arrives.
  const reclampPreview = previewSizer.reclampWidth;
  useEffect(() => {
    reclampPreview();
  }, [reclampPreview, log, previewOpen]);

  // The patch pane exists only once a commit holds a file, and its separator's height can
  // only land on the element once that pane is mounted and the view has a height to bound it.
  const reclampPatch = patchSizer.reclampWidth;
  useEffect(() => {
    reclampPatch();
  }, [reclampPatch, detail, view]);

  const rowKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>, index: number, last: number) => {
    if (event.key === "Enter") {
      // Enter opens at once: the keyboard's focus already says which row it means.
      const commit = page.commits[index];
      if (commit) {
        event.preventDefault();
        openCommit(commit.hash);
      }
      return;
    }
    if (event.key === "Escape") {
      if (previewOpen) {
        event.preventDefault();
        hidePreview();
      }
      return;
    }
    const next = event.key === "ArrowDown" ? Math.min(index + 1, last)
      : event.key === "ArrowUp" ? Math.max(index - 1, 0)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    // The rows are the list's buttons; the load-more key below them is not one.
    const rows = listRef.current?.querySelectorAll<HTMLButtonElement>(".git-history-row");
    const target = rows?.[next];
    target?.focus();
    target?.scrollIntoView({ block: "nearest" });
    const commit = page.commits[next];
    if (commit) selectCommit(next, commit);
  }, [page.commits, previewOpen, hidePreview, openCommit, selectCommit]);

  // Escape leaves the commit and keeps the list where it was scrolled.
  const commitKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    backToList();
  }, [backToList]);

  if (loading && !log) {
    return <div className="git-history-state">{t("i18n.loading")}</div>;
  }
  if (logError && !log) {
    return (
      <div className="git-history-state">
        <p className="git-history-notice">{t("gitHistory.loadFailed", { error: logError })}</p>
        <button type="button" className="git-history-retry" onClick={() => setLogKey((key) => key + 1)}>
          {t("gitHistory.retry")}
        </button>
      </div>
    );
  }
  if (log && !log.isGitRepository) {
    return <div className="git-history-state">{t("gitHistory.notRepository")}</div>;
  }
  if (log && page.commits.length === 0 && !logError) {
    return <div className="git-history-state">{t("gitHistory.noCommits")}</div>;
  }

  const inCommitView = view.view === "commit";
  const headLabel = log?.head.name ?? t("gitHistory.detachedHead");
  // One graph column for everything loaded, so no row's text starts further right than
  // its neighbour's: the widest row of a page sets the width of every row.
  const graphLanes = page.rows.reduce((widest, row) => Math.max(widest, row.laneCount), 1);
  const scopeLabel = scope.kind === "head"
    ? headLabel
    : scope.kind === "all" ? t("gitHistory.scopeAll") : scope.ref.name;
  const scopeTitle = scope.kind === "ref" ? scope.ref.fullName : scopeLabel;
  // HEAD and all branches first, then the refs grouped by kind. The branch HEAD is
  // already the HEAD row, so it is not offered again in the branches group.
  const scopeItems: SidebarMenuItem[] = [
    {
      type: "item",
      id: "scope:head",
      label: headLabel,
      note: "HEAD",
      mono: true,
      checked: scope.kind === "head",
      onSelect: () => changeScope({ kind: "head" }),
    },
    {
      type: "item",
      id: "scope:all",
      label: t("gitHistory.scopeAll"),
      checked: scope.kind === "all",
      onSelect: () => changeScope({ kind: "all" }),
    },
  ];
  const addRefGroup = (kind: GitRefEntry["kind"], labelKey: MessageKey) => {
    const entries = refs.filter((entry) => entry.kind === kind && !entry.current);
    if (entries.length === 0) return;
    scopeItems.push({ type: "separator", id: `sep:${kind}` });
    scopeItems.push({ type: "header", id: `header:${kind}`, label: t(labelKey) });
    for (const entry of entries) {
      scopeItems.push({
        type: "item",
        id: `ref:${entry.fullName}`,
        label: entry.name,
        title: entry.fullName,
        mono: true,
        checked: scope.kind === "ref" && scope.ref.fullName === entry.fullName,
        onSelect: () => changeScope({ kind: "ref", ref: entry }),
      });
    }
  };
  addRefGroup("branch", "gitHistory.localBranches");
  addRefGroup("remote", "gitHistory.remoteBranches");
  addRefGroup("tag", "gitHistory.tags");

  return (
    <div className="git-history">
      <div ref={listViewRef} className="git-history-view" style={{ display: inCommitView ? "none" : "flex" }}>
        <div className="git-history-head">
          <button
            type="button"
            className="git-history-scope"
            title={scopeTitle}
            aria-label={t("gitHistory.scopeMenu")}
            aria-haspopup="menu"
            aria-expanded={scopeMenu !== null}
            onClick={(event) => openScopeMenu(event.currentTarget)}
          >
            <BranchIcon size={11} className="git-history-scope-icon" />
            <span className="git-history-scope-label">{scopeLabel}</span>
            <ChevronIcon size={9} className="git-history-scope-chevron sidebar-icon-down" />
          </button>
          <button
            type="button"
            className="git-history-icon-button"
            title={t("gitHistory.firstParent")}
            aria-label={t("gitHistory.firstParent")}
            aria-pressed={firstParent}
            onClick={() => setFirstParent((on) => !on)}
          >
            <FirstParentIcon />
          </button>
          <button
            type="button"
            className="git-history-icon-button"
            title={t("gitHistory.refresh")}
            aria-label={t("gitHistory.refresh")}
            disabled={loading}
            onClick={() => setLogKey((key) => key + 1)}
          >
            {loading ? <SpinnerIcon size={13} /> : <RefreshIcon size={13} />}
          </button>
        </div>
        <div ref={listRef} className="git-history-list">
          {page.rows.map((row, index) => {
            const commit = page.commits[index];
            return (
              <CommitRow
                key={commit.hash}
                commit={commit}
                row={row}
                lanes={graphLanes}
                index={index}
                last={page.commits.length - 1}
                selected={index === selectedIndex}
                onActivate={activateRow}
                onKeyDown={rowKeyDown}
              />
            );
          })}
          {page.hasMore && (
            <button
              type="button"
              className="git-history-more"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {t("i18n.loadMore")}
            </button>
          )}
          {logError && <p className="git-history-notice">{t("gitHistory.loadFailed", { error: logError })}</p>}
        </div>
        {previewOpen && (
          <div
            {...previewSizer.separatorProps}
            aria-controls="git-history-preview"
            className={`panel-resize-handle git-history-preview-handle${previewSizer.isResizing ? " is-resizing" : ""}`}
          />
        )}
        <div
          ref={previewSizer.panelRef}
          id="git-history-preview"
          className={`git-history-preview${previewOpen ? "" : " is-closed"}`}
        >
          {previewCommit && (
            <>
              <div className="git-history-preview-subject" dir="auto">
                {(previewMessage?.subject ?? previewCommit.subject) || t("i18n.noMessage")}
              </div>
              {previewMessage && previewMessage.body.trim() !== "" && (
                <pre className="git-history-preview-body" dir="auto">
                  {previewMessage.body.trimEnd()}
                </pre>
              )}
              <div className="git-history-preview-meta">
                <span dir="auto">{previewCommit.author}</span>
                <span className="git-history-hash-static">{shortHash(previewCommit.hash)}</span>
                <span>{new Date(previewCommit.authoredAt * 1000).toLocaleString(locale)}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {inCommitView && (
        <div
          ref={commitRef}
          className={`git-history-view git-history-commit${selectedFile ? " has-patch" : ""}`}
          tabIndex={-1}
          onKeyDown={commitKeyDown}
        >
          <div className="git-history-head">
            <button type="button" className="git-history-back" onClick={backToList}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
              {t("gitHistory.back")}
            </button>
          </div>
          {detailLoading && <p className="git-history-notice">{t("i18n.loading")}</p>}
          {detailMissing && (
            <div className="git-history-state-inline">
              <p className="git-history-notice">{t("gitHistory.commitMissing")}</p>
              <button type="button" className="git-history-retry" onClick={backToList}>{t("gitHistory.back")}</button>
            </div>
          )}
          {detailError && (
            <div className="git-history-state-inline">
              <p className="git-history-notice">{t("gitHistory.commitFailed", { error: detailError })}</p>
              <button type="button" className="git-history-retry" onClick={() => setDetailKey((key) => key + 1)}>
                {t("gitHistory.retry")}
              </button>
            </div>
          )}
          {detail && (
            <>
              {/* The message and the changed files scroll on their own, so picking a
                  file further down the list never scrolls the patch out of view. */}
              <div className="git-history-commit-scroll">
                <h2 className="git-history-subject">{detail.subject || t("i18n.noMessage")}</h2>
                <div className="git-history-commit-meta">
                  <span className="git-history-author" title={detail.authorEmail}>{detail.author}</span>
                  <span title={new Date(detail.authoredAt * 1000).toLocaleString(locale)}>
                    {formatRelativeTime(new Date(detail.authoredAt * 1000), locale)}
                  </span>
                  <button
                    type="button"
                    className="git-history-hash"
                    title={t("gitHistory.copyHash")}
                    aria-label={`${t("gitHistory.copyHash")} ${detail.hash}`}
                    onClick={() => copyHash(detail.hash)}
                  >
                    {shortHash(detail.hash)}
                  </button>
                  {hashCopied && <span className="git-history-copied">{t("files.copied")}</span>}
                </div>
                {detail.parents.length > 0 && (
                  <div className="git-history-parents">
                    {detail.parents.map((parent) => (
                      <button
                        key={parent}
                        type="button"
                        className="git-history-parent"
                        title={t("gitHistory.openParent", { hash: shortHash(parent) })}
                        onClick={() => openCommit(parent)}
                      >
                        {shortHash(parent)}
                      </button>
                    ))}
                  </div>
                )}
                {detail.body.trim() !== "" && (
                  <MarkdownBody className="git-history-body" cwd={cwd} onOpenFile={onOpenFile}>
                    {detail.body.trimEnd()}
                  </MarkdownBody>
                )}
                {detail.files.length > 0 && (
                  <>
                    <div className="git-history-changed">{t("gitHistory.changedFiles")}</div>
                    <div className="git-history-files">
                      {detail.files.map((file) => (
                        <button
                          key={file.path}
                          type="button"
                          className={`git-history-file${file === selectedFile ? " is-selected" : ""}`}
                          aria-pressed={file === selectedFile}
                          onClick={() => setSelectedFile(file)}
                        >
                          <span className={`git-history-badge is-${file.status}`}>
                            {t(FILE_STATUS_KEYS[file.status])}
                          </span>
                          <span
                            className="git-history-file-path"
                            dir="auto"
                            title={file.originalPath
                              ? `${file.path} ${t("gitHistory.renamedFrom", { path: file.originalPath })}`
                              : file.path}
                          >
                            {file.path}
                            {file.originalPath && (
                              <span className="git-history-renamed">
                                {t("gitHistory.renamedFrom", { path: file.originalPath })}
                              </span>
                            )}
                          </span>
                          {!file.binary && (
                            <span className="git-history-file-stats">
                              <span className="git-history-additions">+{file.additions}</span>
                              <span className="git-history-deletions">-{file.deletions}</span>
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {detail.files.length === 0 && <p className="git-history-notice">{t("gitHistory.noFiles")}</p>}
              </div>
              {selectedFile && (
                <>
                  <div
                    {...patchSizer.separatorProps}
                    aria-controls="git-history-patch"
                    className={`panel-resize-handle git-history-patch-handle${patchSizer.isResizing ? " is-resizing" : ""}`}
                  />
                  <div ref={patchSizer.panelRef} id="git-history-patch" className="git-history-patch">
                    <div className="git-history-patch-head">
                      <span className="git-history-file-path" dir="auto" title={selectedFile.path}>{selectedFile.path}</span>
                      {patch.status === "ready" && !showPreview && (
                        <button
                          type="button"
                          className="git-history-diff-toggle"
                          title={t("gitHistory.switchDiff", { layout: otherDiffLayoutLabel })}
                          aria-label={t("gitHistory.switchDiff", { layout: otherDiffLayoutLabel })}
                          onClick={toggleDiffLayout}
                        >
                          <DiffLayoutIcon layout={diffLayout} />
                        </button>
                      )}
                      {filePresent && selectedPath && (
                        <button
                          type="button"
                          className="git-history-preview-toggle"
                          title={selectedPath}
                          aria-pressed={showPreview}
                          onClick={() => setPreviewPath(showPreview ? null : selectedPath)}
                        >
                          {showPreview ? t("i18n.diff") : t("i18n.preview")}
                        </button>
                      )}
                    </div>
                    <div className="git-history-patch-diff">
                      {showPreview && selectedPath ? (
                        <FileViewer
                          key={selectedPath}
                          filePath={selectedPath}
                          cwd={cwd}
                          embedded
                          onOpenFile={onOpenFile}
                        />
                      ) : (
                        <>
                          {patch.status === "ready" && (
                            <MemoizedDiffView
                              patch={patch.patch}
                              wrapLines
                              language={language}
                              prismReady={prismReady}
                              isDark={isDark}
                              layout={diffLayout}
                            />
                          )}
                          {patch.status === "loading" && <p className="git-history-notice">{t("i18n.loading")}</p>}
                          {patch.status === "binary" && <p className="git-history-notice">{t("gitHistory.binaryFile")}</p>}
                          {patch.status === "none" && <p className="git-history-notice">{t("gitHistory.noPatch")}</p>}
                          {patch.status === "failed" && <p className="git-history-notice">{t("gitHistory.patchFailed")}</p>}
                        </>
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
      <SidebarMenu
        open={scopeMenu !== null}
        anchor={scopeMenu?.anchor ?? null}
        sheet={isMobile}
        ariaLabel={t("gitHistory.scopeMenu")}
        title={t("gitHistory.scopeMenu")}
        items={scopeItems}
        filter={{ placeholder: t("gitHistory.filterRefs"), emptyLabel: t("gitHistory.noRefs") }}
        cancelLabel={t("sidebar.cancel")}
        onClose={closeScopeMenu}
        returnFocusTo={scopeMenu?.opener ?? null}
        width={280}
      />
    </div>
  );
}

/** One row of the list: the graph, the refs at it, and what the commit says. */
const CommitRow = memo(function CommitRow({
  commit,
  row,
  lanes,
  index,
  last,
  selected,
  onActivate,
  onKeyDown,
}: {
  commit: GitCommit;
  row: GraphRow;
  /** Columns every row of the loaded list draws, so no row's text starts elsewhere. */
  lanes: number;
  index: number;
  last: number;
  selected: boolean;
  /** A click selects the row and shows its message; on the selected row it opens it. */
  onActivate: (index: number, commit: GitCommit) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, index: number, last: number) => void;
}) {
  const { locale, t } = useI18n();
  const date = new Date(commit.authoredAt * 1000);
  return (
    <button
      type="button"
      className={`git-history-row${selected ? " is-selected" : ""}`}
      tabIndex={selected ? 0 : -1}
      onClick={() => onActivate(index, commit)}
      onKeyDown={(event) => onKeyDown(event, index, last)}
    >
      <GraphCell row={row} lanes={lanes} />
      <span className="git-history-row-text">
        <span className="git-history-row-line">
          {commit.refs.map((ref) => (
            <RefChip key={`${ref.kind}:${ref.name}`} entry={ref} />
          ))}
          <span className="git-history-row-subject" dir="auto" title={commit.subject || t("i18n.noMessage")}>
            {commit.subject || t("i18n.noMessage")}
          </span>
        </span>
        <span className="git-history-row-line git-history-row-meta">
          <span dir="auto" title={commit.author}>{commit.author}</span>
          <span className="git-history-hash-static" title={commit.hash}>{shortHash(commit.hash)}</span>
          <span title={date.toLocaleString(locale)}>{formatRelativeTime(date, locale)}</span>
        </span>
      </span>
    </button>
  );
});

function RefChip({ entry }: { entry: GitCommitRef }) {
  // HEAD's own lane is the one that says where the checkout is; a tag is a name, not a place.
  return <span className={`git-history-ref is-${entry.kind}`} title={entry.name}>{entry.name}</span>;
}

/** The diff layout key's icon: two columns for side by side, one column of rows for inline. */
function DiffLayoutIcon({ layout }: { layout: DiffLayout }) {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      {layout === "split" ? (
        <>
          <rect x="1.75" y="2.75" width="5.5" height="10.5" rx="1" />
          <rect x="8.75" y="2.75" width="5.5" height="10.5" rx="1" />
        </>
      ) : (
        <>
          <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="1" />
          <path d="M4.75 6.5h6.5M4.75 9.5h6.5" />
        </>
      )}
    </svg>
  );
}

/** The first-parent key's icon: one straight line of commits, side branches left out. */
function FirstParentIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M8 3v10" />
      <circle cx="8" cy="4" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none" />
      <circle cx="8" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

/**
 * The lanes of one row: the ones running past it, the ones reaching a parent below,
 * and the ones curving into its dot. Every row of the page draws the same columns, so
 * a rail that leaves one row enters the next at the same x. Decorative: the row's text
 * says everything.
 */
export function GraphCell({ row, lanes }: { row: GraphRow; lanes: number }) {
  const middle = ROW_HEIGHT / 2;
  const columns = Math.max(lanes, 1);
  const width = columns * LANE_WIDTH;
  const x = (lane: number) => lane * LANE_WIDTH + LANE_WIDTH / 2;
  return (
    <svg
      className="git-history-graph"
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      aria-hidden="true"
      focusable="false"
    >
      {row.incoming && (
        <line
          x1={x(row.lane)}
          x2={x(row.lane)}
          y1={0}
          y2={middle}
          stroke={laneColor(row.lane)}
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      )}
      {row.edges.map((edge, index) => (
        <GraphSegment key={index} edge={edge} middle={middle} x={x} />
      ))}
      <circle cx={x(row.lane)} cy={middle} r={3.5} fill={laneColor(row.lane)} />
    </svg>
  );
}

function GraphSegment({
  edge,
  middle,
  x,
}: {
  edge: GraphEdge;
  middle: number;
  x: (lane: number) => number;
}) {
  const stroke = { stroke: laneColor(edge.kind === "pass" ? edge.lane : edge.kind === "merge" ? edge.from : edge.to), strokeWidth: 1.6, strokeLinecap: "round" as const };
  if (edge.kind === "pass") {
    return <line x1={x(edge.lane)} x2={x(edge.lane)} y1={0} y2={ROW_HEIGHT} {...stroke} />;
  }
  if (edge.kind === "down") {
    if (edge.from === edge.to) return <line x1={x(edge.from)} x2={x(edge.to)} y1={middle} y2={ROW_HEIGHT} {...stroke} />;
    return (
      <path
        d={`M ${x(edge.from)} ${middle} C ${x(edge.from)} ${middle + middle / 2}, ${x(edge.to)} ${ROW_HEIGHT - middle / 2}, ${x(edge.to)} ${ROW_HEIGHT}`}
        fill="none"
        {...stroke}
      />
    );
  }
  return (
    <path
      d={`M ${x(edge.from)} 0 C ${x(edge.from)} ${middle / 2}, ${x(edge.to)} ${middle / 2}, ${x(edge.to)} ${middle}`}
      fill="none"
      {...stroke}
    />
  );
}

/** A lane's hue from the fixed palette in git-graph.css; every lane past it wraps. */
function laneColor(lane: number): string {
  return `var(--git-lane-${lane % LANE_HUES})`;
}
