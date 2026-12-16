import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { layoutGraph } = await jiti.import("./git-graph-lanes.ts");

/** A commit as the graph needs it: a hash and its parents. */
function commit(hash, ...parents) {
  return { hash, parents, author: "Ada", authoredAt: 0, subject: hash, refs: [] };
}

function shape(rows) {
  return rows.map((row) => ({ hash: row.hash, lane: row.lane, laneCount: row.laneCount }));
}

test("a linear history keeps one lane", () => {
  const { rows, state } = layoutGraph([commit("c", "b"), commit("b", "a"), commit("a")], { lanes: [] });

  assert.deepEqual(shape(rows), [
    { hash: "c", lane: 0, laneCount: 1 },
    { hash: "b", lane: 0, laneCount: 1 },
    { hash: "a", lane: 0, laneCount: 1 },
  ]);
  assert.deepEqual(rows.map((row) => row.edges), [
    [{ kind: "down", from: 0, to: 0 }],
    [{ kind: "down", from: 0, to: 0 }],
    // A root commit answers its lane: nothing runs below it.
    [],
  ]);
  // "c" is the tip; the two below it continue the lane a row above was waiting for.
  assert.deepEqual(rows.map((row) => row.incoming), [false, true, true]);
  assert.deepEqual(state, { lanes: [] });
});

test("a fork opens a second lane, and the shared parent closes it with a merge", () => {
  // main: m1 -> m0 -> base; feature: f1 -> f0 -> base, read newest first.
  const commits = [commit("m1", "m0"), commit("f1", "f0"), commit("f0", "base"), commit("m0", "base"), commit("base")];
  const { rows, state } = layoutGraph(commits, { lanes: [] });

  assert.deepEqual(shape(rows), [
    // One width for the page: the first row draws the columns the last one needs, so the
    // text beside the graph starts at the same x on every row.
    { hash: "m1", lane: 0, laneCount: 2 },
    // The tip of the other branch takes the lowest free lane, and main's lane runs past it.
    { hash: "f1", lane: 1, laneCount: 2 },
    { hash: "f0", lane: 1, laneCount: 2 },
    { hash: "m0", lane: 0, laneCount: 2 },
    // Both lanes wait for the shared parent: the lower one holds the commit.
    { hash: "base", lane: 0, laneCount: 2 },
  ]);
  assert.deepEqual(rows[0].edges, [{ kind: "down", from: 0, to: 0 }]);
  assert.deepEqual(rows[1].edges, [
    { kind: "pass", lane: 0 },
    { kind: "down", from: 1, to: 1 },
  ]);
  assert.deepEqual(rows[3].edges, [
    { kind: "pass", lane: 1 },
    { kind: "down", from: 0, to: 0 },
  ]);
  assert.deepEqual(rows[4].edges, [{ kind: "merge", from: 1, to: 0 }]);
  assert.deepEqual(state, { lanes: [] });
});

test("a merge commit sends a lane down to its second parent", () => {
  // The merge row sits below both branch tips, as --date-order lists it.
  const commits = [
    commit("tip", "merge"),
    commit("merge", "m0", "f0"),
    commit("m0", "base"),
    commit("f0", "base"),
    commit("base"),
  ];
  const { rows } = layoutGraph(commits, { lanes: [] });

  assert.equal(rows[1].lane, 0);
  assert.deepEqual(rows[1].edges.filter((edge) => edge.kind === "down"), [
    { kind: "down", from: 0, to: 0 },
    // The second parent, not waited for yet, takes the lane below the merge's own.
    { kind: "down", from: 0, to: 1 },
  ]);
  assert.deepEqual(rows.map((row) => row.laneCount), [2, 2, 2, 2, 2]);
  assert.deepEqual(rows[4].edges, [{ kind: "merge", from: 1, to: 0 }]);
});

test("a parent outside the loaded page keeps its lane drawn until that page comes", () => {
  const page = layoutGraph([commit("a", "outside"), commit("b", "c")], { lanes: [] });

  assert.deepEqual(shape(page.rows), [
    // The page draws as many columns as its widest row, on every row.
    { hash: "a", lane: 0, laneCount: 2 },
    // The lane waiting for "outside" is still there, so the next tip takes lane 1.
    { hash: "b", lane: 1, laneCount: 2 },
  ]);
  assert.deepEqual(page.rows[1].edges, [
    { kind: "pass", lane: 0 },
    { kind: "down", from: 1, to: 1 },
  ]);
  assert.deepEqual(page.state, { lanes: ["outside", "c"] });
});

test("the state one page ends with lays out the next page the same way", () => {
  const first = layoutGraph([commit("m1", "m0"), commit("f1", "f0")], { lanes: [] });
  assert.deepEqual(shape(first.rows), [
    { hash: "m1", lane: 0, laneCount: 2 },
    { hash: "f1", lane: 1, laneCount: 2 },
  ]);
  assert.deepEqual(first.state, { lanes: ["m0", "f0"] });

  const second = layoutGraph([commit("f0", "base"), commit("m0", "base")], first.state);
  assert.deepEqual(shape(second.rows), [
    { hash: "f0", lane: 1, laneCount: 2 },
    { hash: "m0", lane: 0, laneCount: 2 },
  ]);  assert.deepEqual(second.rows[0].edges, [
    { kind: "pass", lane: 0 },
    { kind: "down", from: 1, to: 1 },
  ]);
  assert.deepEqual(second.state, { lanes: ["base", "base"] });

  const third = layoutGraph([commit("base"), commit("older", "base")], second.state);
  assert.deepEqual(shape(third.rows), [
    // The lower lane waiting for "base" holds it; the upper one curves in.
    { hash: "base", lane: 0, laneCount: 2 },
    // That commit then names a parent outside every page loaded so far.
    { hash: "older", lane: 0, laneCount: 2 },
  ]);
  assert.deepEqual(third.rows[0].edges, [{ kind: "merge", from: 1, to: 0 }]);
  assert.deepEqual(third.rows[1].edges, [{ kind: "down", from: 0, to: 0 }]);
});

test("a freed lane is reused by the next row", () => {  const commits = [commit("tip", "gone"), commit("gone"), commit("other", "z")];
  const { rows } = layoutGraph(commits, { lanes: [] });

  assert.deepEqual(shape(rows), [
    { hash: "tip", lane: 0, laneCount: 1 },
    { hash: "gone", lane: 0, laneCount: 1 },
    // The lane "gone" answered is free again, so the next tip starts at column 0.
    { hash: "other", lane: 0, laneCount: 1 },
  ]);
});

test("lays nothing out for no commits, and leaves the given state alone", () => {
  const state = { lanes: ["a", ""] };
  const { rows, state: next } = layoutGraph([], state);

  assert.deepEqual(rows, []);
  assert.deepEqual(next, state);
  assert.deepEqual(state, { lanes: ["a", ""] });
});

/**
 * A merge-heavy page: three branches, a lane that ends in the middle of the graph, and a
 * merge whose second parent has to open somewhere.
 */
const MERGE_HEAVY = [
  commit("x", "k"),
  commit("t1", "q"),
  commit("t2", "m"),
  commit("k"),
  commit("q", "m"),
  commit("m", "p1", "p2"),
  commit("p2"),
  commit("p1"),
];

test("every row of one page draws the same columns, so no row's text starts further right", () => {
  const { rows } = layoutGraph(MERGE_HEAVY, { lanes: [] });

  // The first row needs one column and the merge needs three: the page draws three on all
  // of them, so the graph takes one width and the text beside it starts at one x.
  assert.deepEqual(rows.map((row) => row.laneCount), [3, 3, 3, 3, 3, 3, 3, 3]);
});

test("a branch that curves into a dot goes on in the column it came in", () => {
  const { rows } = layoutGraph(MERGE_HEAVY, { lanes: [] });
  const merge = rows.find((row) => row.hash === "m");

  assert.deepEqual(merge.edges, [
    // "q" waited for "m" in column 1 and "t2" in column 2; the lower lane holds it.
    { kind: "merge", from: 2, to: 1 },
    { kind: "down", from: 1, to: 1 },
    // The branch that came in at column 2 leaves again at column 2: the column, and with
    // it the hue it carries, never changes under the branch that merges here.
    { kind: "down", from: 1, to: 2 },
  ]);
});

test("a lane a row draws past is drawn in the row below, in the same column", () => {
  const { rows } = layoutGraph(MERGE_HEAVY, { lanes: [] });
  const drawn = (row, lane) => row.lane === lane || row.edges.some((edge) => (
    edge.kind === "pass" ? edge.lane === lane : edge.from === lane || edge.to === lane
  ));

  rows.slice(0, -1).forEach((row, index) => {
    const passes = row.edges.flatMap((edge) => (edge.kind === "pass" ? [edge.lane] : []));
    // A lane keeps its column, and so its hue, for as long as it is alive.
    for (const lane of passes) {
      assert.ok(drawn(rows[index + 1], lane), `${rows[index + 1].hash} draws the lane ${row.hash} runs past`);
    }
  });
  // The page really did carry lanes across rows: nothing above asserts on an empty set.
  assert.ok(rows.slice(0, -1).some((row) => row.edges.some((edge) => edge.kind === "pass")));
});
