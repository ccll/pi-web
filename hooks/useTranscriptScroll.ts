"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  CHAT_SCROLL_REATTACH_TOLERANCE,
  CHAT_SCROLL_TAIL_TOLERANCE,
  getLiveFollowAttached,
  isScrollAtTail,
} from "@/lib/chat-lazy-load";
import { animateScrollTo, type ScrollAnimation } from "@/lib/scroll-animation";
import {
  getTranscriptNavState,
  type TranscriptNavState,
  type UserMessageAnchor,
} from "@/lib/transcript-nav";

// The chat transcript's scroll: the initial jump to the newest message, the live follow of a
// streaming reply while the reader is at the tail, the sent prompt anchored at the top while
// its reply streams, and the navigation rail on the transcript's right side. The session hook tells it
// when a prompt was sent (`anchorPrompt`) and when streamed output arrived (`followLiveOutput`);
// the rest it reads from the transcript's own scroll container.

/** How much of the page before stays in view when a page key scrolls, in pixels. */
const PAGE_SCROLL_OVERLAP = 60;

export interface UseTranscriptScrollOptions {
  /** How many messages the transcript holds: a change scrolls (to the prompt, or the tail). */
  messageCount: number;
  /** The session is loading: the scroll container is not rendered yet. */
  loading: boolean;
  agentRunning: boolean;
  /**
   * Whether a run is under way, as the session hook keeps it: set as a prompt is sent, ahead
   * of the render `agentRunning` arrives with.
   */
  agentRunningRef: RefObject<boolean>;
  /** A saved scroll position will be restored: skip the first jump to the newest message. */
  deferInitialScroll: boolean;
  /** The user-message anchors, measured by ChatWindow in scroll-container content coordinates. */
  getUserMessageAnchors: () => readonly UserMessageAnchor[];
  /** Whether older history exists on the server. */
  hasEarlierMessages?: boolean;
  /** Empties the prompt-anchor spacer before a jump measures or scrolls the transcript. */
  clearPromptAnchorSpacer?: () => void;
}

export interface TranscriptScroll {
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  /** The last user message's row, which a sent prompt is scrolled to the top of the view. */
  lastUserMsgRef: RefObject<HTMLDivElement | null>;
  navState: TranscriptNavState;
  /** The sent prompt is held at the top of the view while its reply streams below it. */
  promptAnchorActive: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
  /** Stop the live follow and the prompt anchor without scrolling. */
  detachLiveFollow: () => void;
  /** Jump to the top of the transcript, detaching the live follow now. */
  scrollToTop: () => void;
  /** The jump-to-bottom button: back to the tail, following what streams there from now on. */
  scrollToLatest: () => void;
  refreshNavState: () => void;
  /** The composer's PageUp and PageDown: a page of the transcript, less a few lines kept in view. */
  scrollByPage: (direction: "up" | "down") => void;
  scrollToMessage: (element: HTMLElement, viewportOffset?: number, behavior?: ScrollBehavior) => void;
  scrollUserMsgToTop: () => void;
  /** A prompt was sent: scroll its message to the top once it renders, and hold it there. */
  anchorPrompt: () => void;
  /** Streamed output arrived: follow it if the reader is at the tail. */
  followLiveOutput: () => void;
  /** Whether the reader has scrolled up from the tail: what they read must stay where it is. */
  isReadingHistory: () => boolean;
}

export function useTranscriptScroll({
  messageCount,
  loading,
  agentRunning,
  agentRunningRef,
  deferInitialScroll,
  getUserMessageAnchors,
  hasEarlierMessages = false,
  clearPromptAnchorSpacer,
}: UseTranscriptScrollOptions): TranscriptScroll {
  const [promptAnchorActive, setPromptAnchorActive] = useState(false);
  const [navState, setNavState] = useState<TranscriptNavState>(() => getTranscriptNavState(0, 0, 0));
  const getUserMessageAnchorsRef = useRef(getUserMessageAnchors);
  getUserMessageAnchorsRef.current = getUserMessageAnchors;
  const hasEarlierMessagesRef = useRef(hasEarlierMessages);
  hasEarlierMessagesRef.current = hasEarlierMessages;
  const clearPromptAnchorSpacerRef = useRef(clearPromptAnchorSpacer);
  clearPromptAnchorSpacerRef.current = clearPromptAnchorSpacer;
  const initialScrollDoneRef = useRef(deferInitialScroll);
  const lastUserMsgRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollToUserRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const previousScrollTopRef = useRef(0);
  const previousClientHeightRef = useRef(0);
  const previousScrollHeightRef = useRef(0);
  const tailBeforeResizeRef = useRef(false);
  const deferInitialScrollRef = useRef(deferInitialScroll);
  deferInitialScrollRef.current = deferInitialScroll;
  const promptAnchorActiveRef = useRef(promptAnchorActive);
  promptAnchorActiveRef.current = promptAnchorActive;
  const liveFollowFrameRef = useRef<number | null>(null);
  const scrollAnimationRef = useRef<ScrollAnimation | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const rememberScrollGeometry = useCallback((
    container: HTMLDivElement,
    scrollTop: number,
    atTail: boolean,
  ) => {
    previousScrollTopRef.current = scrollTop;
    previousClientHeightRef.current = container.clientHeight;
    previousScrollHeightRef.current = container.scrollHeight;
    tailBeforeResizeRef.current = atTail;
  }, []);
  const rememberCurrentGeometry = useCallback((container: HTMLDivElement) => {
    rememberScrollGeometry(
      container,
      container.scrollTop,
      isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight),
    );
  }, [rememberScrollGeometry]);

  const updateNavState = useCallback((next: TranscriptNavState) => {
    setNavState((previous) => (
      previous.visible === next.visible
      && previous.atTop === next.atTop
      && previous.atBottom === next.atBottom
      && previous.canPreviousUser === next.canPreviousUser
      && previous.canNextUser === next.canNextUser
        ? previous
        : next
    ));
  }, []);

  const refreshNavState = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    updateNavState(getTranscriptNavState(
      container.scrollTop,
      container.clientHeight,
      container.scrollHeight,
      getUserMessageAnchorsRef.current(),
      hasEarlierMessagesRef.current,
    ));
  }, [updateNavState]);

  const cancelLiveFollow = useCallback(() => {
    if (liveFollowFrameRef.current !== null) {
      cancelAnimationFrame(liveFollowFrameRef.current);
      liveFollowFrameRef.current = null;
    }
  }, []);

  const cancelScrollAnimation = useCallback(() => {
    scrollAnimationRef.current?.cancel();
    scrollAnimationRef.current = null;
  }, []);

  const scrollTo = useCallback((container: HTMLDivElement, top: number, behavior: ScrollBehavior) => {
    cancelScrollAnimation();
    if (behavior === "smooth") {
      scrollAnimationRef.current = animateScrollTo(container, top);
      return;
    }
    container.scrollTo({ top, behavior });
  }, [cancelScrollAnimation]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Scroll the chat container itself instead of scrolling a sentinel element
    // into view: that propagates to every scrollable ancestor, and on mobile
    // the keyboard-shifted document layer visibly jumps the whole app while
    // streaming content follows the tail.
    scrollTo(container, container.scrollHeight, behavior);
    rememberCurrentGeometry(container);
  }, [rememberCurrentGeometry, scrollTo]);

  const detachLiveFollow = useCallback(() => {
    cancelLiveFollow();
    cancelScrollAnimation();
    pendingScrollToUserRef.current = false;
    isNearBottomRef.current = false;
    clearPromptAnchorSpacerRef.current?.();
    setPromptAnchorActive(false);
  }, [cancelLiveFollow, cancelScrollAnimation]);

  const scrollToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const previousTop = container.scrollTop;
    detachLiveFollow();
    rememberScrollGeometry(container, previousTop, false);
    scrollTo(container, 0, "smooth");
    refreshNavState();
  }, [detachLiveFollow, refreshNavState, rememberScrollGeometry, scrollTo]);

  const scrollToLatest = useCallback(() => {
    // The reader asked for the tail, so the live follow attaches now, as if they had scrolled
    // there. Left to the scroll events, it would not: a smooth scroll ends where the bottom was
    // when it started, and a reply that grew meanwhile leaves it short of the reattach
    // tolerance. Attached, the scroll down keeps it so, and the next output reaches the bottom.
    isNearBottomRef.current = true;
    scrollToBottom("smooth");
  }, [scrollToBottom]);

  const scrollByPage = useCallback((direction: "up" | "down") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // At once, as the reader's own scroll: its scroll event detaches or attaches the live follow,
    // and a held key loses no page to a smooth scroll still on its way.
    const page = Math.max(1, container.clientHeight - PAGE_SCROLL_OVERLAP);
    container.scrollTo({ top: container.scrollTop + (direction === "up" ? -page : page), behavior: "instant" });
  }, []);

  const followLiveOutput = useCallback(() => {
    // Live-follow the streaming output only when the user is already near
    // the bottom of the message list. If they scrolled up, leave them there.
    if (!pendingScrollToUserRef.current && isNearBottomRef.current && liveFollowFrameRef.current === null) {
      // Defer the scroll so React has time to update the DOM with the new
      // streaming content; otherwise the scroll may target stale layout.
      liveFollowFrameRef.current = requestAnimationFrame(() => {
        liveFollowFrameRef.current = null;
        if (isNearBottomRef.current) scrollToBottom("auto");
      });
    }
  }, [scrollToBottom]);

  const isReadingHistory = useCallback(() => !isNearBottomRef.current, []);

  const anchorPrompt = useCallback(() => {
    pendingScrollToUserRef.current = true;
    setPromptAnchorActive(true);
  }, []);

  const scrollToMessage = useCallback((element: HTMLElement, viewportOffset = 16, behavior: ScrollBehavior = "instant") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const previousTop = container.scrollTop;
    cancelLiveFollow();
    initialScrollDoneRef.current = true;
    pendingScrollToUserRef.current = false;
    isNearBottomRef.current = false;
    clearPromptAnchorSpacerRef.current?.();
    setPromptAnchorActive(false);
    const targetTop = element.getBoundingClientRect().top
      - container.getBoundingClientRect().top
      + container.scrollTop
      - viewportOffset;
    scrollTo(container, targetTop, behavior);
    rememberScrollGeometry(
      container,
      previousTop,
      behavior !== "smooth"
        && isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight),
    );
    refreshNavState();
  }, [cancelLiveFollow, refreshNavState, rememberScrollGeometry, scrollTo]);

  const scrollUserMsgToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    const el = lastUserMsgRef.current;
    if (!container || !el) return;
    const elAbsTop = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
    const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.min(Math.max(0, elAbsTop - 16), maxScrollTop);

    cancelLiveFollow();
    cancelScrollAnimation();
    isNearBottomRef.current = true;
    container.scrollTo({ top: targetTop, behavior: "auto" });
    rememberCurrentGeometry(container);
  }, [cancelLiveFollow, cancelScrollAnimation, rememberCurrentGeometry]);

  const handleScrollPositionChange = useCallback(() => {
    const container = scrollContainerRef.current;
    if (container) {
      const { scrollTop, clientHeight, scrollHeight } = container;
      const isAgentRunning = agentRunningRef.current;
      const wasAttached = isNearBottomRef.current;
      const previousScrollTop = previousScrollTopRef.current;
      const atTail = isScrollAtTail(scrollTop, clientHeight, scrollHeight);
      let isAttached = getLiveFollowAttached(
        wasAttached,
        previousScrollTop,
        scrollTop,
        clientHeight,
        scrollHeight,
        isAgentRunning
          ? CHAT_SCROLL_REATTACH_TOLERANCE
          : CHAT_SCROLL_TAIL_TOLERANCE,
      );
      // A taller viewport or shorter transcript makes the browser clamp a tail
      // reader upward onto the new tail. That is not the reader scrolling up.
      const maxScrollDrop = (previousScrollHeightRef.current - previousClientHeightRef.current)
        - (scrollHeight - clientHeight);
      if (
        !isAttached
        && wasAttached
        && scrollTop < previousScrollTop
        && maxScrollDrop > 0
        && Math.abs((previousScrollTop - scrollTop) - maxScrollDrop) <= 1
        && atTail
      ) {
        isAttached = true;
      }
      isNearBottomRef.current = isAttached;
      rememberScrollGeometry(container, scrollTop, isAttached);
      updateNavState(getTranscriptNavState(
        scrollTop,
        clientHeight,
        scrollHeight,
        getUserMessageAnchorsRef.current(),
        hasEarlierMessagesRef.current,
      ));
      if (!wasAttached && isAttached && isAgentRunning) {
        scrollToBottom("auto");
      } else if (!isAttached) {
        cancelLiveFollow();
      }
    }
  }, [agentRunningRef, cancelLiveFollow, rememberScrollGeometry, scrollToBottom, updateNavState]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    // Keep the tail flag the follow state recorded: re-observing the container
    // after a history prepend must not read an anchored detached view as a tail reader.
    rememberScrollGeometry(container, container.scrollTop, isNearBottomRef.current || tailBeforeResizeRef.current);
    container.addEventListener("scroll", handleScrollPositionChange, { passive: true });
    const resizeObserver = typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
        const wasAtTail = isNearBottomRef.current || tailBeforeResizeRef.current;
        const anchored = promptAnchorActiveRef.current || pendingScrollToUserRef.current;
        if (!deferInitialScrollRef.current && !anchored && wasAtTail) {
          // The extension status shelf, the composer growing or a taller window
          // changed the transcript's viewport: a reader at the tail stays at the
          // newest message, and a restored anchor that was at the tail follows again.
          isNearBottomRef.current = true;
          if (!isScrollAtTail(container.scrollTop, container.clientHeight, container.scrollHeight)) {
            scrollToBottom("auto");
          } else {
            rememberScrollGeometry(container, container.scrollTop, true);
          }
        } else {
          rememberScrollGeometry(container, container.scrollTop, isNearBottomRef.current);
        }
        refreshNavState();
      });
    resizeObserver?.observe(container);
    return () => {
      resizeObserver?.disconnect();
      container.removeEventListener("scroll", handleScrollPositionChange);
    };
  }, [handleScrollPositionChange, loading, messageCount, refreshNavState, rememberCurrentGeometry, rememberScrollGeometry, scrollToBottom]);

  useEffect(() => {
    if (!agentRunning) setPromptAnchorActive(false);
  }, [agentRunning]);

  useLayoutEffect(() => {
    refreshNavState();
  }, [hasEarlierMessages, refreshNavState]);

  useLayoutEffect(() => {
    if (messageCount > 0) {
      if (pendingScrollToUserRef.current) {
        pendingScrollToUserRef.current = false;
        initialScrollDoneRef.current = true;
        scrollUserMsgToTop();
      } else if (!initialScrollDoneRef.current) {
        initialScrollDoneRef.current = true;
        scrollToBottom("instant");
      } else if (!agentRunningRef.current && isNearBottomRef.current) {
        scrollToBottom("auto");
      }
    }
    refreshNavState();
  }, [messageCount, agentRunning, agentRunningRef, refreshNavState, scrollToBottom, scrollUserMsgToTop]);

  // A follow still waiting for its frame, or a scroll animation still running, when the chat closes.
  useEffect(() => () => {
    cancelLiveFollow();
    cancelScrollAnimation();
  }, [cancelLiveFollow, cancelScrollAnimation]);

  return {
    scrollContainerRef,
    lastUserMsgRef,
    navState,
    promptAnchorActive,
    scrollToBottom,
    detachLiveFollow,
    scrollToTop,
    scrollToLatest,
    refreshNavState,
    scrollByPage,
    scrollToMessage,
    scrollUserMsgToTop,
    anchorPrompt,
    followLiveOutput,
    isReadingHistory,
  };
}
