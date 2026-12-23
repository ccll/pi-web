import { isScrollAtTail } from "./chat-lazy-load";

export const USER_MESSAGE_ANCHOR_OFFSET = 16;
export const USER_MESSAGE_ANCHOR_TOLERANCE = 1;

export interface UserMessageAnchor {
  messageIndex: number;
  top: number;
}

export type UserMessageStep = "previous" | "next";

export function findUserMessageStepTarget(
  anchors: readonly UserMessageAnchor[],
  scrollTop: number,
  direction: UserMessageStep,
): number | null {
  const focusTop = scrollTop + USER_MESSAGE_ANCHOR_OFFSET;
  let best: UserMessageAnchor | null = null;
  for (const anchor of anchors) {
    if (direction === "previous") {
      if (anchor.top >= focusTop - USER_MESSAGE_ANCHOR_TOLERANCE) continue;
      if (best === null || anchor.top > best.top) best = anchor;
    } else {
      if (anchor.top <= focusTop + USER_MESSAGE_ANCHOR_TOLERANCE) continue;
      if (best === null || anchor.top < best.top) best = anchor;
    }
  }
  return best?.messageIndex ?? null;
}

export type UserMessageStepTarget =
  | { kind: "message"; messageIndex: number }
  | { kind: "bottom" };

export function resolveUserMessageStepTarget(
  anchors: readonly UserMessageAnchor[],
  scrollTop: number,
  direction: UserMessageStep,
): UserMessageStepTarget | null {
  const messageIndex = findUserMessageStepTarget(anchors, scrollTop, direction);
  if (messageIndex !== null) return { kind: "message", messageIndex };
  return direction === "next" ? { kind: "bottom" } : null;
}

export interface TranscriptNavState {
  visible: boolean;
  atTop: boolean;
  atBottom: boolean;
  canPreviousUser: boolean;
  canNextUser: boolean;
}

export function getTranscriptNavState(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  anchors: readonly UserMessageAnchor[] = [],
  hasEarlierMessages = false,
): TranscriptNavState {
  const visible = scrollHeight > clientHeight + 1;
  const atTop = !visible || scrollTop <= 8;
  const atBottom = !visible || isScrollAtTail(scrollTop, clientHeight, scrollHeight);
  return {
    visible,
    atTop,
    atBottom,
    canPreviousUser: visible && (
      hasEarlierMessages
      || (!atTop && findUserMessageStepTarget(anchors, scrollTop, "previous") !== null)
    ),
    canNextUser: !atBottom,
  };
}
