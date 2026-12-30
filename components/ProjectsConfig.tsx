"use client";

import { useMemo, useState } from "react";
import { useI18n } from "@/hooks/useI18n";
import { shortenPath } from "@/lib/display-path";
import { archivedOnlyChoiceKeys, type ProjectVisibility, type ProjectVisibilityEntry } from "@/lib/project-visibility";
import { projectNameOf } from "@/lib/session-tree";
import { ConfigSwitch } from "./SettingsUi";

interface Props {
  /** Every known project and the hidden keys, reported by the sidebar. Null while it has not answered yet. */
  visibility: ProjectVisibility | null;
  /** Adds the keys to or restores them from the pickers' hidden list; false when the save was refused. */
  onSetHidden?: (projectKeys: readonly string[], hidden: boolean) => Promise<boolean>;
}

const NO_ENTRIES: readonly ProjectVisibilityEntry[] = [];
const NO_HIDDEN: readonly string[] = [];

/**
 * Settings › Projects: which projects the files tab's and the fresh
 * composer's project pickers list. Hiding a project only filters those
 * menus; its sessions, history and sidebar group stay as they are. One
 * switch per project, a filter for long lists, and the one bulk action the
 * archived-only projects need.
 */
export function ProjectsConfig({ visibility, onSetHidden }: Props) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkPending, setBulkPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const entries = visibility?.entries ?? NO_ENTRIES;
  const hidden = visibility?.hidden ?? NO_HIDDEN;
  const hiddenKeys = useMemo(() => new Set(hidden), [hidden]);
  const archivedOnlyKeys = useMemo(() => archivedOnlyChoiceKeys(entries, hidden), [entries, hidden]);
  const shown = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) => (
      (entry.alias ?? projectNameOf(entry.root)).toLocaleLowerCase().includes(needle)
      || entry.root.toLocaleLowerCase().includes(needle)
    ));
  }, [entries, query]);

  const applyHidden = async (projectKeys: readonly string[], hide: boolean): Promise<boolean> => {
    if (!onSetHidden || projectKeys.length === 0) return false;
    setError(null);
    let ok = false;
    try {
      ok = await onSetHidden(projectKeys, hide);
    } catch {
      ok = false;
    }
    if (!ok) setError(t("projects.saveFailed"));
    return ok;
  };

  const toggleProject = async (key: string, visible: boolean) => {
    if (!onSetHidden || pending.has(key) || bulkPending) return;
    setPending((current) => new Set(current).add(key));
    try {
      await applyHidden([key], !visible);
    } finally {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  };

  const hideArchivedOnly = async () => {
    if (!onSetHidden || bulkPending || archivedOnlyKeys.length === 0) return;
    setBulkPending(true);
    try {
      await applyHidden(archivedOnlyKeys, true);
    } finally {
      setBulkPending(false);
    }
  };

  const showAll = async () => {
    if (!onSetHidden || bulkPending || hidden.length === 0) return;
    setBulkPending(true);
    try {
      await applyHidden(hidden, false);
    } finally {
      setBulkPending(false);
    }
  };

  if (!visibility) {
    return (
      <div className="settings-general">
        <section className="settings-general-section">
          <p className="settings-general-description">{t("projects.loading")}</p>
        </section>
      </div>
    );
  }

  return (
    <div className="settings-general projects-config">
      <section className="settings-general-section">
        <p className="settings-general-description">{t("projects.description")}</p>
        <div className="projects-config-toolbar">
          <input
            type="search"
            className="projects-config-search"
            value={query}
            maxLength={200}
            placeholder={t("projects.filter")}
            aria-label={t("projects.filter")}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="projects-config-actions">
            <button
              type="button"
              className="config-button config-button-small config-button-secondary"
              disabled={!onSetHidden || bulkPending || archivedOnlyKeys.length === 0}
              onClick={() => void hideArchivedOnly()}
            >
              {t("projects.hideArchived", { count: archivedOnlyKeys.length })}
            </button>
            <button
              type="button"
              className="config-button config-button-small config-button-secondary"
              disabled={!onSetHidden || bulkPending || hidden.length === 0}
              onClick={() => void showAll()}
            >
              {t("projects.showAll", { count: hidden.length })}
            </button>
          </div>
        </div>
        {error && <p role="alert" className="settings-general-error">{error}</p>}
        {shown.length === 0 ? (
          <p className="projects-config-empty">{t("projects.noMatch")}</p>
        ) : (
          <ul className="projects-config-list" aria-label={t("settings.projects")}>
            {shown.map((entry) => {
              const visible = !hiddenKeys.has(entry.key);
              const name = entry.alias ?? projectNameOf(entry.root);
              return (
                <li key={entry.key} className={`projects-config-row${visible ? "" : " is-hidden"}`}>
                  <div className="projects-config-info">
                    <div className="projects-config-name-line">
                      <span className="projects-config-name" title={entry.root}>{name}</span>
                      {entry.current && <span className="projects-config-current">{t("projects.current")}</span>}
                    </div>
                    <code className="projects-config-path" title={entry.root}>{shortenPath(entry.root)}</code>
                    <span className="projects-config-meta">
                      {t("projects.counts", { active: entry.activeFamilies, archived: entry.archivedFamilies })}
                      {entry.lastModified && <> · {t("projects.lastUsed", { date: entry.lastModified.slice(0, 10) })}</>}
                    </span>
                  </div>
                  <ConfigSwitch
                    checked={visible}
                    loading={pending.has(entry.key)}
                    disabled={!onSetHidden || bulkPending || (pending.size > 0 && !pending.has(entry.key))}
                    label={t("projects.showInPicker", { name })}
                    onChange={(on) => void toggleProject(entry.key, on)}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
