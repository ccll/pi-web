import type { ProjectChoice } from "./new-session-context";

/**
 * The project pickers' visibility: the project list of the files tab and of
 * the fresh composer's bar, and the Settings › Projects page that manages
 * which projects those pickers list. Hiding changes only the pickers; the
 * sidebar's groups, sessions and history stay as they are.
 */

/** One project Settings › Projects lists, with the counts that tell an archived-only project from a live one. */
export interface ProjectVisibilityEntry {
  key: string;
  root: string;
  /** The display name the user gave it (a group menu's Rename…). */
  alias?: string;
  /** Session families not archived. */
  activeFamilies: number;
  /** Session families archived (an archived family counts as archived only while none of its members runs). */
  archivedFamilies: number;
  /** The newest session modification time, or null when no session names it. */
  lastModified: string | null;
  current: boolean;
}

export interface ProjectVisibility {
  /** Every known project (the pickers' list before hiding), in the pickers' order, then hidden keys without a known project. */
  entries: readonly ProjectVisibilityEntry[];
  /** projectKeys hidden from the pickers. */
  hidden: readonly string[];
}

/** The pickers' list: projects in order, without the hidden keys. */
export function visibleProjectChoices<T extends Pick<ProjectChoice, "key">>(
  choices: readonly T[],
  hidden: readonly string[] | undefined,
): T[] {
  if (!hidden || hidden.length === 0) return [...choices];
  const keys = new Set(hidden);
  return choices.filter((choice) => !keys.has(choice.key));
}

/** The keys of `entries` that are archived-only and still shown in the pickers. */
export function archivedOnlyChoiceKeys(entries: readonly ProjectVisibilityEntry[], hidden: readonly string[]): string[] {
  const hiddenKeys = new Set(hidden);
  return entries
    .filter((entry) => entry.activeFamilies === 0 && entry.archivedFamilies > 0 && !hiddenKeys.has(entry.key))
    .map((entry) => entry.key);
}
