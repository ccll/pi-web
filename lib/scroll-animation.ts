/** A short enough jump that long transcripts still feel snappy. */
export const FAST_SCROLL_DURATION_MS = 200;

export interface ScrollBox {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface ScrollAnimation {
  cancel(): void;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Scrolls `box` to `targetTop` over a fixed, short ease-out animation. The
 * browser's smooth scroll has no duration control and feels slow on long
 * jumps. A manual or other programmatic scroll cancels the animation, and
 * reduced-motion users get an immediate jump.
 */
export function animateScrollTo(box: ScrollBox, targetTop: number): ScrollAnimation {
  const maxTop = Math.max(0, box.scrollHeight - box.clientHeight);
  const target = Math.min(Math.max(targetTop, 0), maxTop);
  const start = box.scrollTop;
  if (
    Math.abs(target - start) < 1
    || prefersReducedMotion()
    || typeof requestAnimationFrame !== "function"
    || typeof cancelAnimationFrame !== "function"
  ) {
    box.scrollTop = target;
    return { cancel() {} };
  }

  const startedAt = performance.now();
  let frameId = 0;
  let cancelled = false;
  // What the previous frame wrote. Anything else in `scrollTop` means the
  // reader or another scroll took over.
  let expected: number | null = null;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (frameId !== 0) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
  };

  const step = (timestamp?: number) => {
    frameId = 0;
    if (cancelled) return;
    if (expected !== null && Math.abs(box.scrollTop - expected) > 1) {
      cancel();
      return;
    }
    const elapsed = (timestamp ?? performance.now()) - startedAt;
    const progress = Math.min(1, Math.max(0, elapsed / FAST_SCROLL_DURATION_MS));
    const eased = 1 - (1 - progress) ** 3;
    box.scrollTop = start + (target - start) * eased;
    expected = box.scrollTop;
    if (progress >= 1) {
      cancelled = true;
      return;
    }
    frameId = requestAnimationFrame(step);
  };

  frameId = requestAnimationFrame(step);
  return { cancel };
}
