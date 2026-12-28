import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { jsx: { runtime: "automatic" }, tsconfigPaths: true });
const { GraphCell, gitLogParams } = await jiti.import("./GitGraphPanel.tsx");
const { layoutGraph } = await jiti.import("@/lib/git-graph-lanes");
const React = await jiti.import("react");
const { renderToStaticMarkup } = await jiti.import("react-dom/server");

/** A commit as the graph needs it: a hash and its parents. */
function commit(hash, ...parents) {
  return { hash, parents, author: "Ada", authoredAt: 0, subject: hash, refs: [] };
}

/**
 * A merge-heavy page: three branches, a lane that ends in the middle of the graph, and a
 * merge whose second parent has to open somewhere.
 */
const PAGE = [
  commit("x", "k"),
  commit("t1", "q"),
  commit("t2", "m"),
  commit("k"),
  commit("q", "m"),
  commit("m", "p1", "p2"),
  commit("p2"),
  commit("p1"),
];

const { rows } = layoutGraph(PAGE, { lanes: [] });
const lanes = rows[0].laneCount;

function markup(row) {
  return renderToStaticMarkup(React.createElement(GraphCell, { row, lanes }));
}

/** The attributes of every element of one name in a row's markup. */
function elements(row, name) {
  return [...markup(row).matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g"))]
    .map(([, body]) => Object.fromEntries([...body.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])));
}

const rowOf = (hash) => rows.find((row) => row.hash === hash);

test("every row draws the page's columns, so the text beside the graph starts at one x", () => {
  // The first row needs one column and the merge needs three; every row draws three.
  assert.deepEqual([...new Set(rows.map((row) => elements(row, "svg")[0].width))], ["36"]);
  assert.deepEqual([...new Set(rows.map((row) => elements(row, "svg")[0].height))], ["40"]);
});

test("a rail leaves a row at its bottom edge and enters the next at its top edge", () => {
  // Column 0 runs past "t1" and "t2", over the whole height of the cell: the row below
  // starts its own rail at that same x, so the two meet with nothing between them. A
  // rail into a dot is the other half-height kind, and is asserted on below.
  const passes = rows.flatMap((row) => elements(row, "line").filter((line) => line.x1 === line.x2 && line.y1 === "0" && line.y2 === "40"));
  assert.ok(passes.length > 0);
});

test("a merge's second-parent arc leaves the dot and reaches its lane at the bottom edge", () => {
  // "m" sits in column 1 and its second parent continues in column 2, the column the
  // branch came in by: the arc runs from the dot to x = 30 at the row's bottom edge.
  const arc = elements(rowOf("m"), "path").find((path) => path.d.startsWith("M 18 20"));
  assert.ok(arc, "the second parent's arc leaves the dot");
  assert.ok(arc.d.endsWith("30 40"), `the arc reaches its lane at the row's bottom edge: ${arc.d}`);
  assert.equal(arc.stroke, "var(--git-lane-2)", "the arc wears the hue of the lane it reaches");
});

test("a rail from the row above enters the dot, and a tip has nothing above it", () => {
  // "k" continues the lane "x" opened: the rail that ended at the row above has to run
  // to the dot, or it stops half a row short and every dot reads as its own lollipop.
  const row = rowOf("k");
  const enters = elements(rowOf("k"), "line").filter((line) => line.y2 === "20");
  assert.equal(enters.length, 1, "one rail enters the dot from the top edge");
  assert.equal(enters[0].y1, "0", "the rail starts at the row's top edge");
  assert.equal(enters[0].x1, String(row.lane * 12 + 6), "the rail is in the dot's own column");
  assert.equal(enters[0].stroke, `var(--git-lane-${row.lane % 8})`, "it wears the lane's hue");
  // The first row is a tip: nothing above it to join, so no rail above its dot.
  assert.equal(elements(rows[0], "line").filter((line) => line.y2 === "20").length, 0);
});

test("a column keeps one hue on every row, and its dot wears that hue", () => {
  // A lane's hue is its column's, so a lane keeps its hue as long as it keeps its column.
  const hues = new Map();
  for (const row of rows) {
    for (const line of elements(row, "line")) {
      const hue = hues.get(line.x1);
      assert.ok(hue === undefined || hue === line.stroke, `column ${line.x1} is ${hue} on one row and ${line.stroke} on another`);
      hues.set(line.x1, line.stroke);
    }
  }
  for (const row of rows) {
    const [dot] = elements(row, "circle");
    assert.equal(dot.fill, hues.get(dot.cx) ?? dot.fill);
    assert.equal(dot.cy, "20", "the dot sits in the middle of the row");
  }
});

test("sends the chosen scope and first-parent on its log requests", () => {
  const base = { cwd: "/repo", limit: 100, skip: 0, scope: { kind: "head" }, firstParent: false };
  const defaults = gitLogParams(base);
  assert.equal(defaults.get("cwd"), "/repo");
  assert.equal(defaults.get("limit"), "100");
  assert.equal(defaults.get("skip"), "0");
  assert.equal(defaults.has("scope"), false);
  assert.equal(defaults.has("ref"), false);
  assert.equal(defaults.has("firstParent"), false);

  const all = gitLogParams({ ...base, skip: 100, scope: { kind: "all" }, firstParent: true });
  assert.equal(all.get("scope"), "all");
  assert.equal(all.get("skip"), "100");
  assert.equal(all.get("firstParent"), "1");
  assert.equal(all.has("ref"), false);

  const ref = gitLogParams({
    ...base,
    scope: {
      kind: "ref",
      ref: { fullName: "refs/heads/feature/x", name: "feature/x", kind: "branch", current: false },
    },
  });
  assert.equal(ref.get("ref"), "refs/heads/feature/x");
  assert.equal(ref.has("scope"), false);
  assert.equal(ref.has("firstParent"), false);
});
