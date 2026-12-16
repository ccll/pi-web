import { useState } from "react";
import type { FileOp, PanelProps } from "@/lib/context-panel/analysis";
import { useContextPanelCopy, type ContextCopyKey } from "@/lib/context-panel/copy";
import { clock } from "@/lib/context-panel/format";
import { CardHead, CardIcon } from "./shared";

export type FileKind = "all" | "read" | "written" | "searched";
export type FileSort = "active" | "lines" | "latest" | "path" | "name";

/** Narrow files by their operation kind and by a case-insensitive path query. */
export function filterFiles(files: readonly FileOp[], kind: FileKind, filter: string): FileOp[] {
  const query = filter.trim().toLowerCase();
  return files.filter((file) => {
    if (kind === "read" && file.reads === 0) return false;
    if (kind === "written" && file.writes === 0) return false;
    if (kind === "searched" && file.searches === 0) return false;
    return query === "" || file.path.toLowerCase().includes(query);
  });
}

const activityOf = (file: FileOp): number => file.reads + file.writes + file.searches;
const linesOf = (file: FileOp): number => file.added + file.removed;
const baseName = (path: string): string => path.split("/").pop() ?? path;

/** Order files for the activity list; every order falls back to the path so it stays stable. */
export function sortFiles(files: readonly FileOp[], sort: FileSort): FileOp[] {
  const list = files.slice();
  switch (sort) {
    case "active":
      list.sort((a, b) => activityOf(b) - activityOf(a) || linesOf(b) - linesOf(a) || a.path.localeCompare(b.path));
      break;
    case "lines":
      list.sort((a, b) => linesOf(b) - linesOf(a) || activityOf(b) - activityOf(a) || a.path.localeCompare(b.path));
      break;
    case "latest":
      list.sort((a, b) => b.lastStep - a.lastStep || activityOf(b) - activityOf(a) || a.path.localeCompare(b.path));
      break;
    case "path":
      list.sort((a, b) => a.path.localeCompare(b.path));
      break;
    case "name":
      list.sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)) || a.path.localeCompare(b.path));
      break;
  }
  return list;
}

const FILE_SORTS: readonly FileSort[] = ["active", "lines", "latest", "path", "name"];

const FILE_SORT_KEY: Record<FileSort, ContextCopyKey> = {
  active: "mostActive",
  lines: "byLines",
  latest: "latestSort",
  path: "byPath",
  name: "byName",
};

const KIND_LABEL: Record<FileKind, ContextCopyKey> = {
  all: "all",
  read: "read",
  written: "written",
  searched: "searched",
};

export function FilesCard({ props }: { props: PanelProps }) {
  const { text } = useContextPanelCopy();
  const [fileKind, setFileKind] = useState<FileKind>("all");
  const [fileFilter, setFileFilter] = useState("");
  const [fileSort, setFileSort] = useState<FileSort>("active");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const kinds: FileKind[] = ["all", "read", "written", "searched"];
  const counts: Record<FileKind, number> = {
    all: props.files.length,
    read: props.files.filter((file) => file.reads > 0).length,
    written: props.files.filter((file) => file.writes > 0).length,
    searched: props.files.filter((file) => file.searches > 0).length,
  };
  const files = sortFiles(filterFiles(props.files, fileKind, fileFilter), fileSort);

  const toggleExpanded = (path: string) => {
    const key = `file:${path}`;
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <section className="ci-card" data-ci="files">
      <CardHead icon="files" title={text("files")}>
        <span className="ci-card-meta">{text("fileCount", { n: props.files.length })}</span>
        <div className="ci-tabs">
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              className={`ci-chip-toggle ci-kind-${kind}`}
              data-ci="file-chip"
              data-kind={kind}
              aria-pressed={fileKind === kind ? "true" : "false"}
              onClick={() => setFileKind(kind)}
            >
              {`${text(KIND_LABEL[kind])} ${counts[kind]}`}
            </button>
          ))}
        </div>
      </CardHead>

      <div className="ci-files-ctl">
        <input
          className="ci-input"
          data-ci="file-filter"
          placeholder={text("filterPath")}
          value={fileFilter}
          onChange={(event) => setFileFilter(event.target.value)}
        />
        <div className="ci-seg ci-file-sorts">
          {FILE_SORTS.map((sort) => (
            <button
              key={sort}
              type="button"
              className="ci-seg-btn"
              data-ci="file-sort"
              data-sort={sort}
              aria-pressed={fileSort === sort ? "true" : "false"}
              onClick={() => setFileSort(sort)}
            >
              {text(FILE_SORT_KEY[sort])}
            </button>
          ))}
        </div>
      </div>

      {files.length === 0 ? (
        <p className="ci-empty">{props.files.length === 0 ? text("noFiles") : text("noMatch")}</p>
      ) : (
        <div className="ci-files-list">
          {files.map((file) => {
            const open = expanded.has(`file:${file.path}`);
            const step = props.steps.find((entry) => entry.i === file.lastStep) ?? props.steps[file.lastStep];
            const time = step !== undefined ? clock(step.ts) : "—";
            return (
              <div key={file.path} className="ci-item ci-file-row" data-ci="file-row" data-path={file.path}>
                <button
                  type="button"
                  className="ci-file"
                  aria-expanded={open ? "true" : "false"}
                  onClick={() => toggleExpanded(file.path)}
                >
                  <span className="ci-chev" aria-hidden="true">{open ? "▾" : "▸"}</span>
                  <span className="ci-file-icon" aria-hidden="true"><CardIcon name="files" /></span>
                  <span className="ci-file-path">{file.path}</span>
                  <span className="ci-file-badges">
                    {file.reads > 0 ? (
                      <span className="ci-badge ci-badge-read">{`${text("read")} ${file.reads}`}</span>
                    ) : null}
                    {file.writes > 0 ? (
                      <span className="ci-badge ci-badge-write">{`${text("written")} ${file.writes}`}</span>
                    ) : null}
                    {file.searches > 0 ? (
                      <span className="ci-badge ci-badge-search">{`${text("searched")} ${file.searches}`}</span>
                    ) : null}
                  </span>
                  <span className="ci-counts">
                    {file.added > 0 ? <span className="add">{`+${file.added}`}</span> : null}
                    {file.removed > 0 ? <span className="rem">{`−${file.removed}`}</span> : null}
                  </span>
                  <span className="ci-file-time">{time}</span>
                </button>
                {open ? (
                  <div className="ci-ops" data-ci="file-ops">
                    {file.ops.map((op, index) => {
                      const label = op.kind === "read" ? text("read") : op.kind === "search" ? text("searched") : text("written");
                      const opStep = props.steps.find((entry) => entry.i === op.step) ?? props.steps[op.step];
                      return (
                        <div key={`${op.kind}-${op.step}-${index}`} className="ci-op">
                          <b>{label}</b>
                          {op.note ? <span className="ci-op-note">{op.note}</span> : null}
                          <span className={op.ok ? "ci-op-step" : "ci-op-step bad"}>{`#${op.step + 1}`}</span>
                          <span className="ci-op-time">{opStep !== undefined ? clock(opStep.ts) : "—"}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
