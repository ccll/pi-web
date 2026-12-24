import { useEffect, type RefObject } from "react";

export const HIDE_DELAY_MS = 500;

export function useScrollbarVisibility(ref: RefObject<HTMLElement | null>, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;

    let element: HTMLElement | null = null;
    let attachFrame: number | null = null;
    let disposed = false;
    // A wheel scroll must not hide the thumb while the pointer still sits over the
    // box: moving onto the scrollbar fires no second pointerenter, so it could not
    // be brought back without another scroll.
    let pointerInside = false;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const clearHideTimer = () => {
      if (hideTimer !== null) {
        clearTimeout(hideTimer);
        hideTimer = null;
      }
    };
    const show = () => {
      if (!element) return;
      clearHideTimer();
      element.classList.add("scrollbar-visible");
    };
    const hideSoon = () => {
      if (!element) return;
      clearHideTimer();
      hideTimer = setTimeout(() => {
        hideTimer = null;
        if (!pointerInside) element?.classList.remove("scrollbar-visible");
      }, HIDE_DELAY_MS);
    };
    const onPointerEnter = () => {
      pointerInside = true;
      show();
    };
    const onPointerLeave = () => {
      pointerInside = false;
      hideSoon();
    };
    const onScroll = () => {
      show();
      if (!pointerInside) hideSoon();
    };

    const attach = () => {
      if (disposed) return;
      element = ref.current;
      if (!element) {
        attachFrame = requestAnimationFrame(attach);
        return;
      }
      element.addEventListener("pointerenter", onPointerEnter);
      element.addEventListener("pointerleave", onPointerLeave);
      element.addEventListener("scroll", onScroll);
    };
    attach();

    return () => {
      disposed = true;
      if (attachFrame !== null) cancelAnimationFrame(attachFrame);
      element?.removeEventListener("pointerenter", onPointerEnter);
      element?.removeEventListener("pointerleave", onPointerLeave);
      element?.removeEventListener("scroll", onScroll);
      clearHideTimer();
      element?.classList.remove("scrollbar-visible");
    };
  }, [enabled, ref]);
}
