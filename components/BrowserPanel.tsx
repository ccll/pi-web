"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CompositionEvent as ReactCompositionEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useI18n } from "@/hooks/useI18n";
import { parseBrowserAddress, type BrowserAddressFailure } from "@/lib/browser-url";
import { browserProxyOriginalUrl, needsBrowserProxy } from "@/lib/browser-proxy-shared";
import { clearBrowserProxyBaseCache, resolveBrowserFrameUrl } from "@/lib/browser-proxy-client";
import type { BrowserTabPatch, BrowserTabRecord } from "@/lib/browser-tab-state";
import type {
  BrowserCarrier,
  BrowserPageInfo,
  BrowserTabHandle,
  BrowserTabRuntimeFacts,
  BrowserViewportResult,
  BrowserZoomResult,
  PageActionContext,
} from "@/lib/browser-protocol";
import { detectBrowserCarrier, getDesktopBrowserBridge, type DesktopBrowserLeaseId, type WebviewElement } from "@/lib/desktop-bridge";
import { ensureBrowserRuntime, executePageAction, readPageInfo } from "@/lib/browser-page-actions";
import { cancelScheduledCdpRelease, resolveBrowserCarrier, scheduleCdpRelease } from "@/lib/browser-cdp-client";
import { CdpTabController } from "@/lib/browser-cdp-controller";
import type { CdpInputEvent } from "@/lib/browser-cdp-protocol";

interface BrowserPanelProps {
  tab: BrowserTabRecord;
  active: boolean;
  onUpdate: (tabId: string, patch: BrowserTabPatch) => void;
  registerHandle: (tabId: string, handle: BrowserTabHandle | null) => () => void;
  onOpenRequested: (url: string) => void;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isAbortedLoadError(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    const code = Reflect.get(error, "code");
    if (code === "ERR_ABORTED") return true;
  }
  const message = errorText(error);
  return message.includes("ERR_ABORTED") || message.includes("(-3)");
}

function eventField(event: Event, key: string): unknown {
  return Reflect.get(event, key);
}

function eventText(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  return value;
}

function webviewUrl(webview: WebviewElement): string {
  try {
    const url = webview.getURL();
    if (url === "" || url === "about:blank" || url.startsWith("about:blank#")) return "";
    return url;
  } catch {
    return "";
  }
}

function webviewZoom(webview: WebviewElement): number {
  try {
    const zoom = Number(webview.getZoomFactor());
    return Number.isFinite(zoom) && zoom > 0 ? Math.round(zoom * 1000) / 1000 : 1;
  } catch {
    return 1;
  }
}

function elementFrame(element: HTMLElement | null): { width: number; height: number } | null {
  if (element === null) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { width: Math.round(rect.width), height: Math.round(rect.height) };
}

function inputModifierMask(event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0);
}

function mouseButtonName(button: number): "left" | "middle" | "right" | null {
  if (button === 0) return "left";
  if (button === 1) return "middle";
  if (button === 2) return "right";
  return null;
}

function mouseButtonFromButtons(buttons: number): "left" | "middle" | "right" | null {
  if ((buttons & 1) !== 0) return "left";
  if ((buttons & 4) !== 0) return "middle";
  if ((buttons & 2) !== 0) return "right";
  return null;
}

function canvasPagePoint(
  canvas: HTMLCanvasElement,
  controller: CdpTabController,
  clientX: number,
  clientY: number,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const viewport = controller.viewportSize();
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  const x = ((clientX - rect.left) / rect.width) * viewport.width;
  const y = ((clientY - rect.top) / rect.height) * viewport.height;
  return {
    x: Math.max(0, Math.min(viewport.width, x)),
    y: Math.max(0, Math.min(viewport.height, y)),
  };
}

function base64ToBytes(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function currentDevicePixelRatio(): number {
  if (typeof window === "undefined") return 1;
  const ratio = window.devicePixelRatio;
  if (!Number.isFinite(ratio)) return 1;
  return Math.max(1, Math.min(4, Math.round(ratio * 100) / 100));
}

function fitRemoteCanvas(canvas: HTMLCanvasElement | null, container: HTMLElement | null): void {
  if (canvas === null || container === null) return;
  if (canvas.width <= 0 || canvas.height <= 0) return;
  const rect = container.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  // Frames are captured at the client's device pixel ratio. Display them at
  // their natural CSS size (bitmap pixels / ratio) so every frame pixel lands on
  // a device pixel, and only shrink when the frame is larger than the panel;
  // upscaling a smaller frame is what makes text blurry.
  const ratio = currentDevicePixelRatio();
  const naturalWidth = canvas.width / ratio;
  const naturalHeight = canvas.height / ratio;
  const scale = Math.min(1, rect.width / naturalWidth, rect.height / naturalHeight);
  const width = Math.max(1, naturalWidth * scale);
  const height = Math.max(1, naturalHeight * scale);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.style.left = `${Math.round((rect.width - width) / 2)}px`;
  canvas.style.top = `${Math.round((rect.height - height) / 2)}px`;
}

async function drawJpegFrame(canvas: HTMLCanvasElement, base64: string): Promise<void> {
  const bytes = base64ToBytes(base64);
  const context = canvas.getContext("2d");
  if (context === null) return;
  if (typeof createImageBitmap === "function") {
    const blob = new Blob([bytes], { type: "image/jpeg" });
    const bitmap = await createImageBitmap(blob);
    try {
      if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
      if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
      context.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      context.drawImage(image, 0, 0);
      resolve();
    };
    image.onerror = () => reject(new Error("frame decode failed"));
    image.src = `data:image/jpeg;base64,${base64}`;
  });
}

function waitForMainFrameNavigation(webview: WebviewElement, timeoutMs = 8000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const done = (error?: Error) => {
      clearTimeout(timer);
      webview.removeEventListener("did-navigate", onNavigate);
      webview.removeEventListener("did-navigate-in-page", onNavigate);
      webview.removeEventListener("did-fail-load", onFail);
      if (error !== undefined) reject(error);
      else resolve();
    };
    const onNavigate: EventListener = (event) => {
      if (eventField(event, "isMainFrame") === false) return;
      done();
    };
    const onFail: EventListener = (event) => {
      const code = eventField(event, "errorCode");
      if (code === -3) return;
      done();
    };
    const timer = setTimeout(() => {
      done(new Error("[navigation-timeout] Could not confirm the navigation before the deadline. Check the page before repeating the action."));
    }, timeoutMs);
    webview.addEventListener("did-navigate", onNavigate);
    webview.addEventListener("did-navigate-in-page", onNavigate);
    webview.addEventListener("did-fail-load", onFail);
  });
}

export function BrowserPanel({ tab, active, onUpdate, registerHandle, onOpenRequested }: BrowserPanelProps) {
  const { t } = useI18n();
  const [carrier, setCarrier] = useState<BrowserCarrier | null>(() => {
    if (typeof window === "undefined") return null;
    return detectBrowserCarrier() === "electron-webview" ? "electron-webview" : null;
  });
  useEffect(() => {
    if (carrier !== null) return;
    let cancelled = false;
    void resolveBrowserCarrier().then((resolved) => {
      if (!cancelled) setCarrier(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [carrier]);
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imeInputRef = useRef<HTMLTextAreaElement>(null);
  const cdpControllerRef = useRef<CdpTabController | null>(null);
  const frameDrawRef = useRef<{ busy: boolean; pending: string | null }>({ busy: false, pending: null });
  const frameDrawnRef = useRef(false);
  const composingRef = useRef(false);
  const pressedButtonRef = useRef<"left" | "middle" | "right" | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" ? true : document.visibilityState !== "hidden");
  const readyRef = useRef(false);
  const handleRef = useRef<BrowserTabHandle | null>(null);
  const latestTabRef = useRef(tab);
  latestTabRef.current = tab;
  const callbacksRef = useRef({ onUpdate, registerHandle, onOpenRequested });
  callbacksRef.current = { onUpdate, registerHandle, onOpenRequested };
  const [addressError, setAddressError] = useState<BrowserAddressFailure | null>(null);
  const [draft, setDraft] = useState(tab.url);
  const [webFrameEpoch, setWebFrameEpoch] = useState(0);
  const [frameSrc, setFrameSrc] = useState<string | null>(() => {
    if (tab.url === "") return "about:blank";
    return needsBrowserProxy(tab.url, typeof window !== "undefined" ? window.location.origin : undefined) ? null : tab.url;
  });
  const [frameProxied, setFrameProxied] = useState(() => needsBrowserProxy(tab.url, typeof window !== "undefined" ? window.location.origin : undefined));
  const frameProxiedRef = useRef(frameProxied);
  frameProxiedRef.current = frameProxied;
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [proxyResolveEpoch, setProxyResolveEpoch] = useState(0);
  const freshlyEnsuredRef = useRef<CdpTabController | null>(null);
  const proxyFreshRef = useRef(false);
  const proxyBasesRef = useRef(new Map<string, string>());

  useEffect(() => {
    setDraft(tab.url);
    setAddressError(null);
  }, [tab.url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas !== null) canvas.style.cursor = "";
  }, [tab.url]);

  const normalizeObservedUrl = useCallback((url: string): string => {
    if (url === "") return url;
    const fallbackOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
    for (const [basePath, targetOrigin] of proxyBasesRef.current) {
      const original = browserProxyOriginalUrl(url, basePath, targetOrigin, fallbackOrigin);
      if (original !== null) return original;
    }
    return url;
  }, []);

  const drawFrame = useCallback((data: string) => {
    const state = frameDrawRef.current;
    if (state.busy) {
      state.pending = data;
      return;
    }
    state.busy = true;
    void (async () => {
      try {
        let current: string | null = data;
        while (current !== null) {
          state.pending = null;
          const canvas = canvasRef.current;
          if (canvas !== null) {
            await drawJpegFrame(canvas, current);
            fitRemoteCanvas(canvas, containerRef.current);
            if (!frameDrawnRef.current) {
              frameDrawnRef.current = true;
              setHasFrame(true);
            }
          }
          current = state.pending;
        }
      } catch {
        /* ignore one undecodable frame */
      } finally {
        state.busy = false;
      }
    })();
  }, []);

  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Server-hosted CDP browser: the panel draws screencast frames and forwards
  // manual input; the tool bridge drives the same controller handle.
  useEffect(() => {
    if (carrier !== "cdp-stream") return;
    const tabId = tab.id;
    cancelScheduledCdpRelease(tabId);
    const controller = new CdpTabController({
      tabId,
      initialFacts: {
        url: latestTabRef.current.url,
        title: latestTabRef.current.title,
        loading: latestTabRef.current.loading,
        canGoBack: latestTabRef.current.canGoBack,
        canGoForward: latestTabRef.current.canGoForward,
      },
      onUpdate: (patch) => callbacksRef.current.onUpdate(tabId, patch),
      onOpenRequested: (url) => callbacksRef.current.onOpenRequested(url),
      onFrame: (data) => drawFrame(data),
      onCursor: (cursor) => {
        const canvas = canvasRef.current;
        if (canvas !== null && canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
      },
      getFrame: () => elementFrame(containerRef.current),
    });
    cdpControllerRef.current = controller;
    freshlyEnsuredRef.current = controller;
    handleRef.current = controller.handle;
    const unregister = callbacksRef.current.registerHandle(tabId, controller.handle);
    const rect = containerRef.current?.getBoundingClientRect();
    const width = rect !== undefined && rect.width >= 120 ? Math.round(rect.width) : undefined;
    const height = rect !== undefined && rect.height >= 120 ? Math.round(rect.height) : undefined;
    void controller.ensure(latestTabRef.current.url, width, height, currentDevicePixelRatio()).catch((error: unknown) => {
      callbacksRef.current.onUpdate(tabId, { loading: false, error: errorText(error) });
    });
    return () => {
      unregister();
      if (handleRef.current === controller.handle) handleRef.current = null;
      controller.dispose();
      if (freshlyEnsuredRef.current === controller) freshlyEnsuredRef.current = null;
      if (cdpControllerRef.current === controller) cdpControllerRef.current = null;
      scheduleCdpRelease(tabId);
    };
  }, [carrier, drawFrame, tab.id]);

  useEffect(() => {
    if (carrier !== "cdp-stream") return;
    const controller = cdpControllerRef.current;
    if (controller === null) return;
    const streaming = active && pageVisible;
    const freshlyEnsured = freshlyEnsuredRef.current === controller;
    if (freshlyEnsured) freshlyEnsuredRef.current = null;
    if (streaming && !freshlyEnsured) {
      // Re-ensure on activation: an idle sweep may have dropped the server page.
      // The creation effect already ensured the freshly mounted controller.
      const rect = containerRef.current?.getBoundingClientRect();
      const width = rect !== undefined && rect.width >= 120 ? Math.round(rect.width) : undefined;
      const height = rect !== undefined && rect.height >= 120 ? Math.round(rect.height) : undefined;
      void controller.ensure(latestTabRef.current.url, width, height, currentDevicePixelRatio()).catch(() => {});
    }
    controller.setStreaming(streaming);
  }, [carrier, active, pageVisible]);

  useEffect(() => {
    if (carrier !== "cdp-stream" || !active) return;
    const element = containerRef.current;
    if (element === null) return;
    const report = () => {
      const rect = element.getBoundingClientRect();
      fitRemoteCanvas(canvasRef.current, element);
      if (rect.width >= 120 && rect.height >= 120) {
        cdpControllerRef.current?.setLayout(rect.width, rect.height, currentDevicePixelRatio());
      }
    };
    report();
    // Browser zoom and moving the window to another display change the
    // device pixel ratio without resizing the panel element.
    window.addEventListener("resize", report);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(report);
    observer?.observe(element);
    return () => {
      window.removeEventListener("resize", report);
      observer?.disconnect();
    };
  }, [carrier, active, tab.id]);

  useEffect(() => {
    if (carrier !== "cdp-stream") return;
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent) => {
      const controller = cdpControllerRef.current;
      if (controller === null) return;
      event.preventDefault();
      const point = canvasPagePoint(canvas, controller, event.clientX, event.clientY);
      const viewport = controller.viewportSize();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.height : 1;
      const input: CdpInputEvent = {
        kind: "wheel",
        x: point.x,
        y: point.y,
        deltaX: event.deltaX * unit,
        deltaY: event.deltaY * unit,
        modifiers: inputModifierMask(event),
      };
      controller.sendInput(input);
    };
    const onMouseMove = (event: MouseEvent) => {
      const controller = cdpControllerRef.current;
      if (controller === null) return;
      const pressed = pressedButtonRef.current;
      if (pressed === null && event.target !== canvas) return;
      const point = canvasPagePoint(canvas, controller, event.clientX, event.clientY);
      controller.sendInput({
        kind: "mouse",
        type: "move",
        x: point.x,
        y: point.y,
        button: pressed ?? mouseButtonFromButtons(event.buttons) ?? "none",
        buttons: event.buttons,
        clickCount: 0,
        modifiers: inputModifierMask(event),
      });
    };
    const onMouseUp = (event: MouseEvent) => {
      const pressed = pressedButtonRef.current;
      if (pressed === null) return;
      pressedButtonRef.current = null;
      const controller = cdpControllerRef.current;
      if (controller === null) return;
      const button = mouseButtonName(event.button) ?? pressed;
      const point = canvasPagePoint(canvas, controller, event.clientX, event.clientY);
      controller.sendInput({
        kind: "mouse",
        type: "up",
        x: point.x,
        y: point.y,
        button,
        buttons: event.buttons,
        clickCount: event.detail || 1,
        modifiers: inputModifierMask(event),
      });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      pressedButtonRef.current = null;
    };
  }, [carrier, tab.id]);

  const focusRemoteInput = useCallback(() => {
    const input = imeInputRef.current;
    if (input === null) return;
    try {
      input.focus({ preventScroll: true });
    } catch {
      input.focus();
    }
  }, []);

  const handleCanvasMouseDown = useCallback((event: ReactMouseEvent<HTMLCanvasElement>) => {
    const controller = cdpControllerRef.current;
    if (controller === null) return;
    const button = mouseButtonName(event.button);
    if (button === null) return;
    event.preventDefault();
    focusRemoteInput();
    pressedButtonRef.current = button;
    const point = canvasPagePoint(event.currentTarget, controller, event.clientX, event.clientY);
    controller.sendInput({
      kind: "mouse",
      type: "down",
      x: point.x,
      y: point.y,
      button,
      buttons: event.buttons,
      clickCount: event.detail || 1,
      modifiers: inputModifierMask(event),
    });
  }, [focusRemoteInput]);

  const handleRemoteKeyDown = useCallback((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    const controller = cdpControllerRef.current;
    if (controller === null) return;
    if (composingRef.current || event.nativeEvent.isComposing) return;
    const lowerKey = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && lowerKey === "v") return;
    event.preventDefault();
    let text: string | undefined;
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      text = event.key;
    } else if (event.key === "Enter") {
      text = "\r";
    }
    controller.sendInput({
      kind: "key",
      type: "press",
      key: event.key,
      code: event.code,
      keyCode: event.keyCode || 0,
      ...(text === undefined ? {} : { text }),
      modifiers: inputModifierMask(event),
      ...(event.repeat ? { autoRepeat: true } : {}),
    });
  }, []);

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
    if (imeInputRef.current !== null) imeInputRef.current.value = "";
  }, []);

  const handleCompositionEnd = useCallback((event: ReactCompositionEvent<HTMLTextAreaElement>) => {
    composingRef.current = false;
    const controller = cdpControllerRef.current;
    const text = event.data !== "" ? event.data : event.currentTarget.value;
    if (controller !== null && text !== "") {
      controller.sendInput({ kind: "text", text: text.slice(0, 10_000) });
    }
    event.currentTarget.value = "";
  }, []);

  const handleRemotePaste = useCallback((event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    const controller = cdpControllerRef.current;
    const text = event.clipboardData?.getData("text/plain") ?? "";
    if (controller !== null && text !== "") {
      controller.sendInput({ kind: "text", text: text.slice(0, 10_000) });
    }
    event.currentTarget.value = "";
  }, []);

  useEffect(() => {
    if (carrier !== "web-iframe") return;
    let cancelled = false;
    if (tab.url === "") {
      setFrameSrc("about:blank");
      setFrameProxied(false);
      setProxyError(null);
      return;
    }
    const pageOrigin = typeof window !== "undefined" ? window.location.origin : undefined;
    if (!needsBrowserProxy(tab.url, pageOrigin)) {
      setFrameSrc(tab.url);
      setFrameProxied(false);
      setProxyError(null);
      return;
    }
    setFrameSrc(null);
    setFrameProxied(true);
    setProxyError(null);
    const fresh = proxyFreshRef.current;
    proxyFreshRef.current = false;
    resolveBrowserFrameUrl(tab.url, pageOrigin, {
      fresh,
      onProxyBase: (basePath, targetOrigin) => {
        proxyBasesRef.current.set(basePath, targetOrigin);
      },
    }).then(({ src }) => {
      if (cancelled) return;
      setFrameSrc(src);
    }, (error: unknown) => {
      if (cancelled) return;
      setProxyError(errorText(error));
      setFrameSrc(null);
      callbacksRef.current.onUpdate(tab.id, { loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, [carrier, proxyResolveEpoch, tab.id, tab.url]);

  useEffect(() => {
    if (carrier !== "web-iframe") return;
    const onMessage = (event: MessageEvent) => {
      const frame = iframeRef.current;
      if (frame === null || event.source !== frame.contentWindow || !frameProxiedRef.current) return;
      const data = event.data as Record<string, unknown> | null;
      if (data === null || typeof data !== "object") return;
      if (data.type === "pi-web-browser-proxy-location") {
        const title = typeof data.title === "string" ? data.title : "";
        if (title !== "" && title !== latestTabRef.current.title) {
          callbacksRef.current.onUpdate(tab.id, { title });
        }
        return;
      }
      if (data.type === "pi-web-browser-open" && typeof data.url === "string") {
        const parsed = parseBrowserAddress(data.url, typeof window !== "undefined" ? window.location.origin : undefined);
        if (parsed.ok) callbacksRef.current.onOpenRequested(parsed.target.url);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [carrier, tab.id]);

  const reloadPanel = useCallback(() => {
    callbacksRef.current.onUpdate(tab.id, { loading: true, error: null });
    const handle = handleRef.current;
    if (handle !== null) {
      void handle.reload().catch((error: unknown) => {
        callbacksRef.current.onUpdate(tab.id, { loading: false, error: errorText(error) });
      });
      return;
    }
    if (carrier === "web-iframe") {
      if (tab.url !== "" && needsBrowserProxy(tab.url, typeof window !== "undefined" ? window.location.origin : undefined)) {
        try {
          clearBrowserProxyBaseCache(new URL(tab.url).origin);
        } catch {
          /* keep the cached base */
        }
        proxyFreshRef.current = true;
        setProxyResolveEpoch((epoch) => epoch + 1);
      }
      setWebFrameEpoch((epoch) => epoch + 1);
    }
  }, [carrier, tab.id, tab.url]);

  const submitAddress = useCallback((event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseBrowserAddress(draft, typeof window !== "undefined" ? window.location.origin : undefined);
    if (!parsed.ok) {
      setAddressError(parsed.reason);
      return;
    }
    setAddressError(null);
    const target = parsed.target;
    setDraft(target.url);
    callbacksRef.current.onUpdate(tab.id, { url: target.url, title: target.title, loading: true, error: null });
    const handle = handleRef.current;
    if (handle !== null) {
      void handle.loadUrl(target.url).catch((error: unknown) => {
        if (isAbortedLoadError(error)) return;
        callbacksRef.current.onUpdate(tab.id, { loading: false, error: errorText(error) });
      });
      return;
    }
    if (carrier === "web-iframe") setWebFrameEpoch((epoch) => epoch + 1);
  }, [carrier, draft, tab.id]);

  useEffect(() => {
    const tabId = tab.id;
    const workspace = tab.workspace;
    const update = (patch: BrowserTabPatch) => callbacksRef.current.onUpdate(tabId, patch);

    if (carrier === "web-iframe") {
      const handle: BrowserTabHandle = {
        getFacts: (): BrowserTabRuntimeFacts => {
          const current = latestTabRef.current;
          return {
            url: current.url,
            title: current.title,
            loading: current.loading,
            canGoBack: false,
            canGoForward: false,
            zoom: 1,
            frame: elementFrame(iframeRef.current),
          };
        },
        getPageInfo: async (): Promise<BrowserPageInfo | null> => null,
        loadUrl: async (): Promise<void> => {
          setWebFrameEpoch((epoch) => epoch + 1);
        },
        reload: async (): Promise<void> => {
          setWebFrameEpoch((epoch) => epoch + 1);
        },
        goBack: async (): Promise<void> => {
          throw new Error("[unsupported] back needs the desktop Electron browser wrapper; the sandboxed Web iframe cannot drive page history");
        },
        goForward: async (): Promise<void> => {
          throw new Error("[unsupported] forward needs the desktop Electron browser wrapper; the sandboxed Web iframe cannot drive page history");
        },
        setZoom: async (): Promise<BrowserZoomResult> => {
          throw new Error("[unsupported] zoom needs the desktop Electron browser wrapper; the Web iframe fallback has no guest zoom control");
        },
        setViewport: async (): Promise<BrowserViewportResult> => {
          throw new Error("[unsupported] viewport sizing needs the desktop Electron browser wrapper; the Web iframe fallback cannot resize the page viewport");
        },
        executePageAction: async (): Promise<Record<string, unknown>> => {
          throw new Error("Page content control needs the desktop Electron browser wrapper; this page uses a sandboxed cross-origin iframe that page script cannot inspect. Tab management and navigation still work.");
        },
      };
      handleRef.current = handle;
      return callbacksRef.current.registerHandle(tabId, handle);
    }

    if (carrier !== "electron-webview") return;
    const bridge = getDesktopBrowserBridge();
    if (bridge === null) return;
    const controller = new AbortController();
    let cancelled = false;
    let webview: WebviewElement | null = null;
    let lease: DesktopBrowserLeaseId | null = null;
    let unsubscribeOpen: (() => void) | null = null;
    let unregister: (() => void) | null = null;
    let resolveReady: (() => void) | null = null;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    let readySettled = false;
    const markReady = () => {
      if (readySettled) return;
      readySettled = true;
      resolveReady?.();
    };
    const normalizePageResult = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(normalizePageResult);
      if (value !== null && typeof value === "object") {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
          if ((key === "url" || key === "href") && typeof item === "string") out[key] = normalizeObservedUrl(item);
          else out[key] = normalizePageResult(item);
        }
        return out;
      }
      return value;
    };
    const loadTargetUrl = async (el: WebviewElement, url: string, fresh = false): Promise<void> => {
      const resolved = await resolveBrowserFrameUrl(url, typeof window !== "undefined" ? window.location.origin : undefined, {
        fresh,
        onProxyBase: (basePath, targetOrigin) => {
          proxyBasesRef.current.set(basePath, targetOrigin);
        },
      });
      const observed = webviewUrl(el);
      if (observed !== "" && observed === resolved.src) {
        el.reload();
        return;
      }
      await el.loadURL(resolved.src);
    };
    let autoLoadStarted = false;
    let savedViewport: {
      width: string;
      height: string;
      flex: string;
      minWidth: string;
      minHeight: string;
      maxWidth: string;
      maxHeight: string;
    } | null = null;

    const syncFacts = (el: WebviewElement, patch?: BrowserTabPatch) => {
      const current = latestTabRef.current;
      let url = current.url;
      let title = current.title;
      let loading = current.loading;
      let canGoBack = current.canGoBack;
      let canGoForward = current.canGoForward;
      try {
        const observed = normalizeObservedUrl(webviewUrl(el));
        if (observed !== "") url = observed;
      } catch {
        /* keep */
      }
      try {
        const observedTitle = el.getTitle();
        if (observedTitle !== "") title = observedTitle;
      } catch {
        /* keep */
      }
      try {
        loading = el.isLoading();
      } catch {
        /* keep */
      }
      try {
        canGoBack = el.canGoBack();
      } catch {
        /* keep */
      }
      try {
        canGoForward = el.canGoForward();
      } catch {
        /* keep */
      }
      update({
        ...(url !== "" ? { url } : {}),
        ...(title !== "" ? { title } : {}),
        loading,
        canGoBack,
        canGoForward,
        zoom: webviewZoom(el),
        frame: elementFrame(el),
        ...patch,
      });
    };

    const createHandle = (el: WebviewElement): BrowserTabHandle => {
      const facts = (): BrowserTabRuntimeFacts => {
        if (webview === null || cancelled) {
          const current = latestTabRef.current;
          return {
            url: current.url,
            title: current.title,
            loading: current.loading,
            canGoBack: current.canGoBack,
            canGoForward: current.canGoForward,
            zoom: current.zoom,
            frame: current.frame,
          };
        }
        try {
          return {
            url: normalizeObservedUrl(webviewUrl(el)) || latestTabRef.current.url,
            title: el.getTitle() || latestTabRef.current.title,
            loading: el.isLoading(),
            canGoBack: el.canGoBack(),
            canGoForward: el.canGoForward(),
            zoom: webviewZoom(el),
            frame: elementFrame(el),
          };
        } catch {
          const current = latestTabRef.current;
          return {
            url: current.url,
            title: current.title,
            loading: current.loading,
            canGoBack: current.canGoBack,
            canGoForward: current.canGoForward,
            zoom: current.zoom,
            frame: current.frame,
          };
        }
      };
      return {
        getFacts: facts,
        getPageInfo: async (): Promise<BrowserPageInfo | null> => {
          if (webview === null || cancelled || !readyRef.current) return null;
          const info = await readPageInfo(el);
          return info === null ? null : { ...info, url: normalizeObservedUrl(info.url) };
        },
        loadUrl: async (url: string): Promise<void> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          if (autoLoadStarted && latestTabRef.current.url === url) return;
          const observed = normalizeObservedUrl(webviewUrl(el));
          if (observed !== "" && observed === url) {
            el.reload();
            return;
          }
          await loadTargetUrl(el, url);
        },
        reload: async (): Promise<void> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          el.reload();
        },
        goBack: async (): Promise<void> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          if (!el.canGoBack()) throw new Error("[no-history] the tab has no back history");
          const navigation = waitForMainFrameNavigation(el);
          el.goBack();
          await navigation;
        },
        goForward: async (): Promise<void> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          if (!el.canGoForward()) throw new Error("[no-history] the tab has no forward history");
          const navigation = waitForMainFrameNavigation(el);
          el.goForward();
          await navigation;
        },
        setZoom: async (zoomFactor?: number): Promise<BrowserZoomResult> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          if (zoomFactor !== undefined) el.setZoomFactor(zoomFactor);
          await new Promise((resolve) => setTimeout(resolve, 80));
          const result: BrowserZoomResult = {
            zoom: webviewZoom(el),
            frame: elementFrame(el),
          };
          update({ zoom: result.zoom, ...(result.frame === null ? {} : { frame: result.frame }) });
          return result;
        },
        setViewport: async (options: { width?: number; height?: number; reset?: boolean }): Promise<BrowserViewportResult> => {
          await ready;
          if (cancelled || !readyRef.current) throw new Error("The browser tab is no longer available.");
          if (options.reset === true) {
            if (savedViewport !== null) {
              el.style.width = savedViewport.width;
              el.style.height = savedViewport.height;
              el.style.flex = savedViewport.flex;
              el.style.minWidth = savedViewport.minWidth;
              el.style.minHeight = savedViewport.minHeight;
              el.style.maxWidth = savedViewport.maxWidth;
              el.style.maxHeight = savedViewport.maxHeight;
              savedViewport = null;
            }
          } else {
            if (savedViewport === null) {
              savedViewport = {
                width: el.style.width,
                height: el.style.height,
                flex: el.style.flex,
                minWidth: el.style.minWidth,
                minHeight: el.style.minHeight,
                maxWidth: el.style.maxWidth,
                maxHeight: el.style.maxHeight,
              };
            }
            if (options.width !== undefined) el.style.width = `${Math.round(options.width)}px`;
            if (options.height !== undefined) el.style.height = `${Math.round(options.height)}px`;
            el.style.flex = "0 0 auto";
            el.style.minWidth = "0";
            el.style.minHeight = "0";
            el.style.maxWidth = "none";
            el.style.maxHeight = "none";
          }
          await new Promise((resolve) => setTimeout(resolve, 160));
          syncFacts(el);
          const info = await readPageInfo(el).catch(() => null);
          return {
            ...(info === null ? { frame: elementFrame(el), zoom: webviewZoom(el) } : {
              viewport: info.viewport,
              scroll: info.scroll,
              frame: elementFrame(el),
              zoom: webviewZoom(el),
              url: normalizeObservedUrl(info.url),
              title: info.title,
              ...(info.devicePixelRatio === undefined ? {} : { devicePixelRatio: info.devicePixelRatio }),
            }),
          };
        },
        executePageAction: async (command, context: PageActionContext): Promise<Record<string, unknown>> => {
          await ready;
          if (cancelled) throw new Error("The browser tab is no longer available.");
          return normalizePageResult(await executePageAction(el, command, context)) as Record<string, unknown>;
        },
      };
    };

    const setup = async () => {
      let reservation;
      try {
        reservation = await bridge.acquire(workspace);
      } catch (error) {
        if (!cancelled) update({ loading: false, error: errorText(error) });
        return;
      }
      if (cancelled) {
        await bridge.release(reservation.lease).catch(() => {});
        return;
      }
      lease = reservation.lease;
      const el = document.createElement("webview") as WebviewElement;
      el.dataset.piWebBrowserFrame = "webview";
      el.setAttribute("name", reservation.lease);
      el.setAttribute("partition", reservation.partition);
      el.setAttribute("allowpopups", "");
      el.setAttribute("src", `about:blank#${reservation.lease}`);
      el.style.width = "100%";
      el.style.height = "100%";
      el.style.display = "flex";
      webview = el;

      let firstDocument = true;
      el.addEventListener("dom-ready", () => {
        if (cancelled) return;
        readyRef.current = true;
        markReady();
        void ensureBrowserRuntime(el).catch(() => {});
        const current = latestTabRef.current;
        if (current.url !== "" && webviewUrl(el) === "") {
          autoLoadStarted = true;
          update({ loading: true, error: null });
          void loadTargetUrl(el, current.url).then(() => {
            if (!cancelled) syncFacts(el);
          }, (error: unknown) => {
            if (cancelled || isAbortedLoadError(error)) return;
            update({ loading: false, error: errorText(error) });
          });
        } else {
          syncFacts(el);
        }
      }, { signal: controller.signal });
      el.addEventListener("did-navigate", () => {
        if (cancelled) return;
        autoLoadStarted = false;
        if (firstDocument && webviewUrl(el) !== "" && typeof el.clearHistory === "function") {
          try {
            el.clearHistory();
          } catch {
            /* ignore */
          }
          firstDocument = false;
        }
        syncFacts(el, { error: null });
      }, { signal: controller.signal });
      el.addEventListener("did-navigate-in-page", (event) => {
        if (cancelled || eventField(event, "isMainFrame") === false) return;
        syncFacts(el, { error: null });
      }, { signal: controller.signal });
      el.addEventListener("did-start-loading", () => {
        if (cancelled) return;
        update({ loading: true, error: null });
      }, { signal: controller.signal });
      el.addEventListener("did-stop-loading", () => {
        if (cancelled) return;
        syncFacts(el, { loading: false });
      }, { signal: controller.signal });
      el.addEventListener("page-title-updated", () => {
        if (cancelled) return;
        try {
          const title = el.getTitle();
          if (title !== "") update({ title });
        } catch {
          /* ignore */
        }
      }, { signal: controller.signal });
      el.addEventListener("did-fail-load", (event) => {
        if (cancelled) return;
        if (eventField(event, "isMainFrame") === false) return;
        autoLoadStarted = false;
        const errorCode = eventField(event, "errorCode");
        if (errorCode === -3) return;
        const description = eventText(eventField(event, "errorDescription")) ?? `navigation failed (${String(errorCode ?? "unknown")})`;
        update({ loading: false, error: description });
      }, { signal: controller.signal });
      for (const name of ["render-process-gone", "destroyed"]) {
        el.addEventListener(name, () => {
          if (cancelled) return;
          update({ loading: false, error: "The page process stopped; reload the tab." });
        }, { signal: controller.signal });
      }

      unsubscribeOpen = bridge.onOpenRequested(reservation.lease, (url) => {
        if (cancelled) return;
        const parsed = parseBrowserAddress(normalizeObservedUrl(url), typeof window !== "undefined" ? window.location.origin : undefined);
        if (!parsed.ok) return;
        callbacksRef.current.onOpenRequested(parsed.target.url);
      });

      const handle = createHandle(el);
      handleRef.current = handle;
      unregister = callbacksRef.current.registerHandle(tabId, handle);
      containerRef.current?.append(el);
    };
    void setup();

    return () => {
      cancelled = true;
      controller.abort();
      readyRef.current = false;
      markReady();
      unsubscribeOpen?.();
      unsubscribeOpen = null;
      unregister?.();
      unregister = null;
      if (handleRef.current !== null) handleRef.current = null;
      if (webview !== null) {
        try {
          webview.remove();
        } catch {
          /* already removed */
        }
        webview = null;
      }
      if (lease !== null) void bridge.release(lease).catch(() => {});
    };
  }, [carrier, normalizeObservedUrl, tab.id, tab.workspace]);

  const label = tab.title || tab.url || t("browser.newTab");
  const errorTextLine = addressError !== null
    ? t(`browser.error.${addressError}`)
    : proxyError !== null
      ? t("browser.loadFailed", { error: proxyError })
      : tab.error !== null && tab.error !== undefined
        ? t("browser.loadFailed", { error: tab.error })
        : null;

  return (
    <div className="browser-panel" data-active={active ? "true" : undefined}>
      <form className="browser-toolbar" onSubmit={submitAddress}>
        <button
          type="button"
          className="browser-tool"
          aria-label={t("browser.back")}
          title={t("browser.back")}
          disabled={(carrier !== "electron-webview" && carrier !== "cdp-stream") || !tab.canGoBack}
          onClick={() => {
            const handle = handleRef.current;
            if (handle === null) return;
            void handle.goBack().catch((error: unknown) => {
              callbacksRef.current.onUpdate(tab.id, { loading: false, error: errorText(error) });
            });
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label={t("browser.forward")}
          title={t("browser.forward")}
          disabled={(carrier !== "electron-webview" && carrier !== "cdp-stream") || !tab.canGoForward}
          onClick={() => {
            const handle = handleRef.current;
            if (handle === null) return;
            void handle.goForward().catch((error: unknown) => {
              callbacksRef.current.onUpdate(tab.id, { loading: false, error: errorText(error) });
            });
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label={t("browser.reload")}
          title={t("browser.reload")}
          disabled={tab.url === ""}
          onClick={reloadPanel}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        <input
          className="browser-address"
          value={draft}
          aria-label={t("browser.addressPlaceholder")}
          placeholder={t("browser.addressPlaceholder")}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            if (addressError !== null) setAddressError(null);
          }}
        />
        <button type="submit" className="browser-tool browser-go" aria-label={t("browser.go")} title={t("browser.go")}>
          {t("browser.go")}
        </button>
        <button
          type="button"
          className="browser-tool"
          aria-label={t("browser.external")}
          title={t("browser.external")}
          disabled={tab.url === ""}
          onClick={() => {
            if (tab.url === "") return;
            window.open(tab.url, "_blank", "noopener,noreferrer");
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 4h6v6" />
            <path d="M20 4 11 13" />
            <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
          </svg>
        </button>
      </form>
      {errorTextLine !== null && (
        <div className="browser-error" role="alert">{errorTextLine}</div>
      )}
      <div className="browser-content" aria-busy={tab.loading} aria-label={label}>
        {carrier === "electron-webview" ? (
          <div ref={containerRef} className="browser-viewport" />
        ) : carrier === "cdp-stream" ? (
          <div ref={containerRef} className="browser-cdp-view">
            <canvas
              ref={canvasRef}
              className="browser-cdp-canvas"
              aria-label={label}
              onMouseDown={handleCanvasMouseDown}
              onContextMenu={(event) => event.preventDefault()}
            />
            <textarea
              ref={imeInputRef}
              className="browser-cdp-ime"
              aria-hidden="true"
              tabIndex={-1}
              spellCheck={false}
              autoComplete="off"
              onKeyDown={handleRemoteKeyDown}
              onCompositionStart={handleCompositionStart}
              onCompositionEnd={handleCompositionEnd}
              onPaste={handleRemotePaste}
              onBlur={() => {
                composingRef.current = false;
              }}
            />
          </div>
        ) : carrier === "web-iframe" && frameSrc !== null ? (
          <iframe
            key={`${tab.id}:${webFrameEpoch}:${frameProxied ? "proxy" : "direct"}`}
            ref={iframeRef}
            className="browser-frame"
            data-pi-web-browser-frame="iframe"
            data-pi-web-browser-proxy={frameProxied ? "true" : undefined}
            src={frameSrc}
            title={label}
            sandbox={frameProxied
              ? "allow-scripts allow-forms allow-modals"
              : "allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"}
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              const frame = elementFrame(event.currentTarget);
              callbacksRef.current.onUpdate(tab.id, {
                loading: false,
                error: null,
                ...(frame === null ? {} : { frame }),
              });
            }}
            onError={() => {
              callbacksRef.current.onUpdate(tab.id, { loading: false, error: "failed to load page" });
            }}
          />
        ) : null}
        {(tab.loading || (carrier === "cdp-stream" && active && !hasFrame)) && (
          <span className="browser-loading-pill" role="status">{t("browser.loading")}</span>
        )}
      </div>
    </div>
  );
}
