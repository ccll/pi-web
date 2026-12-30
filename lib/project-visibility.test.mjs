import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { archivedOnlyChoiceKeys, visibleProjectChoices } = await jiti.import("./project-visibility.ts");

test("visibleProjectChoices keeps order and drops only hidden keys", () => {
  const choices = [{ key: "/a", root: "/a" }, { key: "/b", root: "/b" }, { key: "/c", root: "/c" }];
  assert.deepEqual(visibleProjectChoices(choices, undefined), choices);
  assert.notEqual(visibleProjectChoices(choices, undefined), choices, "a copy");
  assert.deepEqual(visibleProjectChoices(choices, []), choices);
  assert.deepEqual(visibleProjectChoices(choices, ["/b"]), [{ key: "/a", root: "/a" }, { key: "/c", root: "/c" }]);
  assert.deepEqual(visibleProjectChoices(choices, ["/b", "/missing"]), [{ key: "/a", root: "/a" }, { key: "/c", root: "/c" }]);
  assert.deepEqual(visibleProjectChoices(choices, choices.map((choice) => choice.key)), []);
});

test("archivedOnlyChoiceKeys takes archived-only projects not hidden yet", () => {
  const entries = [
    { key: "/live", root: "/live", activeFamilies: 2, archivedFamilies: 1, lastModified: null, current: false },
    { key: "/old", root: "/old", activeFamilies: 0, archivedFamilies: 4, lastModified: null, current: false },
    { key: "/hidden-old", root: "/hidden-old", activeFamilies: 0, archivedFamilies: 1, lastModified: null, current: false },
    { key: "/empty", root: "/empty", activeFamilies: 0, archivedFamilies: 0, lastModified: null, current: true },
  ];
  assert.deepEqual(archivedOnlyChoiceKeys(entries, []), ["/old", "/hidden-old"]);
  assert.deepEqual(archivedOnlyChoiceKeys(entries, ["/old"]), ["/hidden-old"]);
  assert.deepEqual(archivedOnlyChoiceKeys(entries, ["/old", "/hidden-old"]), []);
});
