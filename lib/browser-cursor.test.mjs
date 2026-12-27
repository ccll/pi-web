import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const cursor = await jiti.import("./browser-cursor.ts");

test("cursor probe results resolve to safe CSS cursor keywords", () => {
  assert.equal(cursor.cursorFromProbe({ cursor: "pointer", text: false }), "pointer");
  assert.equal(cursor.cursorFromProbe({ cursor: "auto", text: true }), "text");
  assert.equal(cursor.cursorFromProbe({ cursor: "auto", text: false }), "default");
  assert.equal(cursor.cursorFromProbe({ cursor: "-webkit-grab", text: false }), "grab");
  assert.equal(cursor.cursorFromProbe({ cursor: "initial", text: false }), "default");
  assert.equal(cursor.cursorFromProbe({ cursor: "not-a-cursor", text: false }), "default");
  assert.equal(cursor.cursorFromProbe({ cursor: "url(https://example.com/a.cur)", text: false }), "default");
  assert.equal(cursor.cursorFromProbe(null), null);
});

test("cursor sanitizer drops custom cursor URLs and unknown values", () => {
  assert.equal(cursor.sanitizeCursorKeyword("pointer"), "pointer");
  assert.equal(cursor.sanitizeCursorKeyword("grabbing"), "grabbing");
  assert.equal(cursor.sanitizeCursorKeyword("url(https://example.com/a.cur), pointer"), null);
  assert.equal(cursor.sanitizeCursorKeyword("auto"), null);
  assert.equal(cursor.sanitizeCursorKeyword(42), null);
});

test("cursor point expression carries the viewport point", () => {
  const expression = cursor.cursorPointExpression(120.5, 34);
  assert.match(expression, /const x = 120\.5;/);
  assert.match(expression, /const y = 34;/);
  assert.match(expression, /elementFromPoint/);
  assert.match(expression, /caretRangeFromPoint/);
});
