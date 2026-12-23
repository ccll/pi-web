import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  findUserMessageStepTarget,
  resolveUserMessageStepTarget,
  getTranscriptNavState,
  USER_MESSAGE_ANCHOR_OFFSET,
  USER_MESSAGE_ANCHOR_TOLERANCE,
} = await jiti.import("./transcript-nav.ts");

const anchors = [
  { messageIndex: 0, top: 16 },
  { messageIndex: 1, top: 600 },
  { messageIndex: 2, top: 1200 },
  { messageIndex: 3, top: 1800 },
];

test("finds the nearest user message above or below the anchor line", () => {
  assert.equal(findUserMessageStepTarget(anchors, 0, "previous"), null);
  assert.equal(findUserMessageStepTarget(anchors, 0, "next"), 1);

  assert.equal(findUserMessageStepTarget(anchors, 900, "previous"), 1);
  assert.equal(findUserMessageStepTarget(anchors, 900, "next"), 2);

  assert.equal(findUserMessageStepTarget(anchors, 2000, "previous"), 3);
  assert.equal(findUserMessageStepTarget(anchors, 2000, "next"), null);
});

test("skips a message sitting on the anchor line after a jump", () => {
  const scrollTop = 600 - USER_MESSAGE_ANCHOR_OFFSET;
  assert.equal(findUserMessageStepTarget(anchors, scrollTop, "previous"), 0);
  assert.equal(findUserMessageStepTarget(anchors, scrollTop, "next"), 2);

  const withinTolerance = scrollTop + USER_MESSAGE_ANCHOR_TOLERANCE;
  assert.equal(findUserMessageStepTarget(anchors, withinTolerance, "previous"), 0);
  assert.equal(findUserMessageStepTarget(anchors, withinTolerance, "next"), 2);
});

test("uses the tolerance around the anchor line", () => {
  const scrollTop = 600 - USER_MESSAGE_ANCHOR_OFFSET;
  const focusTop = scrollTop + USER_MESSAGE_ANCHOR_OFFSET;
  assert.equal(focusTop, 600);
  const boundary = USER_MESSAGE_ANCHOR_TOLERANCE;
  const above = focusTop - boundary;
  const below = focusTop + boundary;
  assert.equal(findUserMessageStepTarget([{ messageIndex: 1, top: above }], scrollTop, "previous"), null);
  assert.equal(findUserMessageStepTarget([{ messageIndex: 1, top: above - 0.01 }], scrollTop, "previous"), 1);
  assert.equal(findUserMessageStepTarget([{ messageIndex: 1, top: below }], scrollTop, "next"), null);
  assert.equal(findUserMessageStepTarget([{ messageIndex: 1, top: below + 0.01 }], scrollTop, "next"), 1);
});

test("does not rely on anchors being sorted", () => {
  const unsorted = [
    { messageIndex: 2, top: 1200 },
    { messageIndex: 0, top: 16 },
    { messageIndex: 3, top: 1800 },
    { messageIndex: 1, top: 600 },
  ];
  assert.equal(findUserMessageStepTarget(unsorted, 900, "previous"), 1);
  assert.equal(findUserMessageStepTarget(unsorted, 900, "next"), 2);
  assert.equal(findUserMessageStepTarget(unsorted, 0, "previous"), null);
  assert.equal(findUserMessageStepTarget(unsorted, 2000, "next"), null);
});

test("returns null with no anchors", () => {
  assert.equal(findUserMessageStepTarget([], 500, "previous"), null);
  assert.equal(findUserMessageStepTarget([], 500, "next"), null);
});

test("the next step falls back to the bottom when no user message lies below", () => {
  assert.deepEqual(resolveUserMessageStepTarget(anchors, 900, "next"), { kind: "message", messageIndex: 2 });
  assert.deepEqual(resolveUserMessageStepTarget(anchors, 2000, "next"), { kind: "bottom" });
  assert.deepEqual(resolveUserMessageStepTarget(anchors, 0, "previous"), null);
  // The last user message anchored at the line has no next anchor either.
  const onLastLine = 1800 - USER_MESSAGE_ANCHOR_OFFSET;
  assert.deepEqual(resolveUserMessageStepTarget(anchors, onLastLine, "next"), { kind: "bottom" });
  assert.deepEqual(resolveUserMessageStepTarget(anchors, onLastLine, "previous"), { kind: "message", messageIndex: 2 });
});

test("stays hidden for a short transcript", () => {
  assert.deepEqual(getTranscriptNavState(0, 600, 600), {
    visible: false,
    atTop: true,
    atBottom: true,
    canPreviousUser: false,
    canNextUser: false,
  });
  assert.deepEqual(getTranscriptNavState(0, 600, 500), {
    visible: false,
    atTop: true,
    atBottom: true,
    canPreviousUser: false,
    canNextUser: false,
  });
});

test("reports top, middle and bottom availability and user jumps", () => {
  assert.deepEqual(getTranscriptNavState(0, 600, 2400, anchors), {
    visible: true,
    atTop: true,
    atBottom: false,
    canPreviousUser: false,
    canNextUser: true,
  });
  assert.deepEqual(getTranscriptNavState(900, 600, 2400, anchors), {
    visible: true,
    atTop: false,
    atBottom: false,
    canPreviousUser: true,
    canNextUser: true,
  });
  assert.deepEqual(getTranscriptNavState(1800, 600, 2400, anchors), {
    visible: true,
    atTop: false,
    atBottom: true,
    canPreviousUser: true,
    canNextUser: false,
  });
});

test("offers next to the bottom when the last user message is already behind the line", () => {
  const lastBehindLine = [{ messageIndex: 0, top: 16 }, { messageIndex: 1, top: 600 }];
  const state = getTranscriptNavState(900, 600, 2400, lastBehindLine);
  assert.equal(state.atBottom, false);
  assert.equal(state.canNextUser, true);
  assert.equal(state.canPreviousUser, true);
});

test("offers previous at the loaded top or earliest message while earlier history exists", () => {
  assert.equal(getTranscriptNavState(0, 600, 1200, [{ messageIndex: 0, top: 16 }], true).canPreviousUser, true);
  assert.equal(getTranscriptNavState(8, 600, 1200, [{ messageIndex: 0, top: 0 }], true).canPreviousUser, true);
  // A short transcript stays hidden and offers nothing.
  assert.equal(getTranscriptNavState(0, 600, 600, [], true).canPreviousUser, false);
});

test("offers no previous at the top or next at the bottom, even when a message sits past the line", () => {
  // The transcript's top padding is 14px at the default root font size, 2px above the 16px line.
  const firstMessageAboveLine = [{ messageIndex: 0, top: 14 }, { messageIndex: 1, top: 500 }];
  assert.equal(getTranscriptNavState(0, 600, 1200, firstMessageAboveLine).canPreviousUser, false);

  // At the bottom, the last question can still be visible below the line on screen.
  const lastQuestionOnScreen = [{ messageIndex: 0, top: -300 }, { messageIndex: 1, top: 700 }];
  const bottom = getTranscriptNavState(600, 600, 1200, lastQuestionOnScreen);
  assert.equal(bottom.atBottom, true);
  assert.equal(bottom.canPreviousUser, true);
  assert.equal(bottom.canNextUser, false);
});
