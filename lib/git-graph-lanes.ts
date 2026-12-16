import type { GitCommit } from "./git-types";

/**
 * Where the previous page left the lanes: each entry is the hash its lane waits
 * for, or "" for a free lane. A hash the last page's parents named but the page
 * does not hold is a parent outside the loaded page, so its lane keeps drawing
 * until the page that holds that commit comes.
 */
export interface GraphLaneState {
  lanes: string[];
}

/** One segment of a row: a lane running past it, a commit reaching a parent, a lane curving in. */
export type GraphEdge =
  | { kind: "pass"; lane: number }
  | { kind: "down"; from: number; to: number }
  | { kind: "merge"; from: number; to: number };

export interface GraphRow {
  hash: string;
  /** The column this commit's dot sits in. */
  lane: number;
  /**
   * Whether a lane above was already waiting for this commit. Its dot continues that
   * lane, so the row has to draw the rail from its top edge down to the dot; a tip is
   * the start of a lane and has nothing above it to join.
   */
  incoming: boolean;
  /**
   * How many columns the page draws. Every row of one page draws the same columns, so
   * the width the graph takes, and where the text beside it starts, never moves.
   */
  laneCount: number;
  edges: GraphEdge[];
}

const FREE = "";

/**
 * Lay out history rows into lanes. A commit takes the lowest lane waiting for its
 * hash, or else a lane nothing waits for (a tip, a page's first row). Its first
 * parent keeps that lane; each further parent takes a lane already waiting for it,
 * else the lane one of this commit's own branches vacated, else a lane nothing waits
 * for. A lane that stops waiting stays free, and is drawn only while it runs past the
 * row.
 *
 * A lane freed anywhere but the end of the row keeps its column for the rows drawn
 * after it. A column therefore changes which branch it holds only when the branch it
 * held is over, and since a lane's hue is its column's, no hue changes under a branch
 * that is still running.
 */
export function layoutGraph(
  commits: readonly GitCommit[],
  state: GraphLaneState,
): { rows: GraphRow[]; state: GraphLaneState } {
  const lanes = [...state.lanes];
  const rows: GraphRow[] = [];

  for (const commit of commits) {
    const lane = claimLane(lanes, commit.hash);
    // A lane was already waiting for this commit above the row: the rail that ended at
    // the row above has to go on into the dot, or it stops half a row short of it.
    const incoming = lanes[lane] === commit.hash;
    const edges: GraphEdge[] = [];
    // The columns this commit answers: the branches curving into its dot. Each one is
    // a column a further parent of this commit may go on in.
    const vacated: number[] = [];
    // Before the commit is placed: the lanes that walk past it, and the ones curving in.
    for (let index = 0; index < lanes.length; index++) {
      const waiting = lanes[index];
      if (index === lane || !waiting) continue;
      if (waiting === commit.hash) {
        vacated.push(index);
        edges.push({ kind: "merge", from: index, to: lane });
      } else {
        edges.push({ kind: "pass", lane: index });
      }
    }
    // The commit's own lane, and every lane that waited for it, are answered here.
    for (let index = 0; index < lanes.length; index++) {
      if (lanes[index] === commit.hash) lanes[index] = FREE;
    }

    const [firstParent, ...furtherParents] = commit.parents;
    if (firstParent !== undefined) {
      lanes[lane] = firstParent;
      edges.push({ kind: "down", from: lane, to: lane });
    }
    let nextVacated = 0;
    for (const parent of furtherParents) {
      const waiting = lanes.findIndex((value, index) => index !== lane && value === parent);
      let target = waiting;
      if (target === -1) {
        // A branch that curved into this dot goes on in the column it came in, so it
        // keeps the column, and the hue, it was drawn in above the dot.
        while (nextVacated < vacated.length && lanes[vacated[nextVacated]] !== FREE) nextVacated++;
        target = nextVacated < vacated.length ? vacated[nextVacated++] : openLane(lanes);
      }
      if (target === lanes.length) lanes.push(parent);
      else if (waiting === -1) lanes[target] = parent;
      edges.push({ kind: "down", from: lane, to: target });
    }

    // A lane that stopped waiting no longer takes a column, so the next row draws fewer.
    while (lanes.length > 0 && lanes[lanes.length - 1] === FREE) lanes.pop();
    rows.push({ hash: commit.hash, lane, incoming, laneCount: drawnLanes(lane, edges), edges });
  }

  // One width for the whole page: the widest row sets it, and every row draws it, so the
  // graph takes the same room and the text beside it starts at the same x on every row.
  const widest = rows.reduce((most, row) => Math.max(most, row.laneCount), 0);
  for (const row of rows) row.laneCount = widest;

  return { rows, state: { lanes } };
}

/** The lowest lane waiting for `hash`, else a lane nothing waits for. */
function claimLane(lanes: string[], hash: string): number {
  const waiting = lanes.indexOf(hash);
  if (waiting !== -1) return waiting;
  const lane = openLane(lanes);
  if (lane === lanes.length) lanes.push(FREE);
  return lane;
}

/**
 * The lane a branch nothing waits for opens in: one free at the end of the row, else a
 * new column. A lane freed in the middle keeps its column, since handing it to the next
 * branch would repaint a column that the eye is still reading as the branch just there.
 */
function openLane(lanes: readonly string[]): number {
  const last = lanes.length - 1;
  return last !== -1 && lanes[last] === FREE ? last : lanes.length;
}

/** How many columns this row draws: the commit's own, and every column an edge touches. */
function drawnLanes(lane: number, edges: readonly GraphEdge[]): number {
  let last = lane;
  for (const edge of edges) {
    if (edge.kind === "pass") last = Math.max(last, edge.lane);
    else last = Math.max(last, edge.from, edge.to);
  }
  return last + 1;
}
