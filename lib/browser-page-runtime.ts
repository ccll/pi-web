/**
 * In-guest page runtime for the sidebar browser.
 *
 * Adapted from dsh-sidebar-browser-agent (MIT), lib/client.js guestSnapshot,
 * guestResolveTarget, guestDialogs, the deep shadow/iframe walker, reads,
 * waits and observation helpers. `installBrowserRuntime` is serialized with
 * Function.prototype.toString() and must close over nothing from module scope.
 */

export function installBrowserRuntime(): void {
  const host = globalThis as unknown as { __piWebBrowser?: { version?: number } };
  if (host.__piWebBrowser !== undefined && host.__piWebBrowser !== null && host.__piWebBrowser.version === 1) return;

  const win = window;
  const doc = document;
  const MAX_DEPTH = 8;
  const MAX_SHADOW_DEPTH = 8;
  const MAX_FRAME_DEPTH = 8;

  const asRecord = (value: unknown): Record<string, unknown> => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
    return value as Record<string, unknown>;
  };
  const field = (el: object, key: string): unknown => Reflect.get(el, key);
  const tagOf = (el: Element): string => String(el.tagName || "").toLowerCase();
  const fieldBool = (el: Element, key: string): boolean => field(el, key) === true;

  const styleOf = (el: Element): CSSStyleDeclaration | Record<string, string> => {
    try {
      const view = el.ownerDocument !== null && el.ownerDocument.defaultView !== null
        ? el.ownerDocument.defaultView
        : win;
      return typeof view.getComputedStyle === "function" ? view.getComputedStyle(el) : win.getComputedStyle(el);
    } catch {
      return { display: "block", visibility: "visible", opacity: "1" };
    }
  };

  const isShadow = (el: Element): boolean => {
    try {
      if (typeof el.getRootNode !== "function") return false;
      const root = el.getRootNode();
      return root instanceof ShadowRoot && root.host !== undefined;
    } catch {
      return false;
    }
  };

  const shadowHostOf = (el: Element): Element | null => {
    try {
      if (typeof el.getRootNode !== "function") return null;
      const root = el.getRootNode();
      return root instanceof ShadowRoot ? root.host : null;
    } catch {
      return null;
    }
  };

  const elementsOf = (root: Node): Element[] => {
    if (typeof (root as Document | ShadowRoot).querySelectorAll !== "function") return [];
    try {
      const list = (root as Document | ShadowRoot).querySelectorAll("*");
      const out: Element[] = [];
      for (const el of list) out.push(el);
      return out;
    } catch {
      return [];
    }
  };

  const walkRoots = (
    visitor: (root: Document | ShadowRoot, info: { shadow: boolean; frame: boolean; shadowDepth: number; frameDepth: number }) => boolean | void,
    includeTop = true,
  ): boolean => {
    const visited = new Set<Node>();
    const visit = (root: Document | ShadowRoot, shadowDepth: number, frameDepth: number, inShadow: boolean, inFrame: boolean): boolean => {
      if (visited.has(root)) return false;
      visited.add(root);
      if (includeTop || root !== doc) {
        if (visitor(root, { shadow: inShadow, frame: inFrame, shadowDepth, frameDepth }) === true) return true;
      }
      for (const el of elementsOf(root)) {
        if (shadowDepth < MAX_DEPTH) {
          let shadow: ShadowRoot | null = null;
          try {
            shadow = el.shadowRoot;
          } catch {
            shadow = null;
          }
          if (shadow !== null && visit(shadow, shadowDepth + 1, frameDepth, true, inFrame)) return true;
        }
        if (frameDepth < MAX_DEPTH && tagOf(el) === "iframe" && el instanceof HTMLIFrameElement) {
          let inner: Document | null = null;
          try {
            inner = el.contentDocument;
          } catch {
            inner = null;
          }
          if (inner !== null && inner !== undefined && visit(inner, shadowDepth, frameDepth + 1, inShadow, true)) return true;
        }
      }
      return false;
    };
    return visit(doc, 0, 0, false, false);
  };

  const queryAll = (selector: string): Element[] => {
    const top: Element[] = [];
    for (const hit of doc.querySelectorAll(selector)) top.push(hit);
    if (top.length > 0) return top;
    const out: Element[] = [];
    const seen = new Set<Element>();
    walkRoots((root) => {
      try {
        for (const hit of root.querySelectorAll(selector)) {
          if (!seen.has(hit)) {
            seen.add(hit);
            out.push(hit);
          }
        }
      } catch {
        /* skip a root whose selector engine refuses */
      }
      return false;
    }, false);
    return out;
  };

  const query = (selector: string): Element | null => {
    const first = doc.querySelector(selector);
    if (first !== null) return first;
    let found: Element | null = null;
    walkRoots((root) => {
      try {
        const hit = root.querySelector(selector);
        if (hit !== null) {
          found = hit;
          return true;
        }
      } catch {
        /* skip */
      }
      return false;
    }, false);
    return found;
  };

  const queryWithin = (rootEl: Element, selector: string): Element[] => {
    const out: Element[] = [];
    const seen = new Set<Element>();
    const visited = new Set<Node>();
    const addHits = (container: Element | Document | ShadowRoot) => {
      try {
        for (const hit of container.querySelectorAll(selector)) {
          if (!seen.has(hit)) {
            seen.add(hit);
            out.push(hit);
          }
        }
      } catch {
        /* skip */
      }
    };
    const scan = (container: Element | Document | ShadowRoot, shadowDepth: number, frameDepth: number) => {
      if (visited.has(container)) return;
      visited.add(container);
      addHits(container);
      if (shadowDepth < MAX_DEPTH && container instanceof Element && container.shadowRoot !== null) {
        scan(container.shadowRoot, shadowDepth + 1, frameDepth);
      }
      if (frameDepth < MAX_DEPTH && container instanceof HTMLIFrameElement) {
        try {
          if (container.contentDocument !== null) scan(container.contentDocument, shadowDepth, frameDepth + 1);
        } catch {
          /* cross-origin frame */
        }
      }
      for (const el of elementsOf(container)) {
        if (shadowDepth < MAX_DEPTH && el.shadowRoot !== null) scan(el.shadowRoot, shadowDepth + 1, frameDepth);
        if (frameDepth < MAX_DEPTH && el instanceof HTMLIFrameElement) {
          try {
            if (el.contentDocument !== null) scan(el.contentDocument, shadowDepth, frameDepth + 1);
          } catch {
            /* cross-origin frame */
          }
        }
      }
    };
    scan(rootEl, 0, 0);
    return out;
  };

  const innerTextOf = (el: Element): string => el instanceof HTMLElement ? el.innerText : String(el.textContent ?? "");

  const flatText = (node: Node | string | null | undefined, seen: Set<Node> = new Set<Node>(), depth = 0): string => {
    if (node === null || node === undefined || depth > 24) return "";
    if (typeof node === "string") return node;
    if (node.nodeType === 3) return String(node.nodeValue ?? node.textContent ?? "");
    if (node.nodeType !== 1 && node.nodeType !== 11) return "";
    if (seen.has(node)) return "";
    seen.add(node);
    const tag = node instanceof Element ? tagOf(node) : "";
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") return "";
    if (depth > 0 && node instanceof Element) {
      const style = styleOf(node);
      if (style.display === "none") return "";
      if (node.getAttribute("aria-hidden") === "true") return "";
    }
    if (node instanceof HTMLSlotElement) {
      let assigned: Node[] = [];
      try {
        assigned = node.assignedNodes({ flatten: true });
        if (assigned.length === 0) assigned = node.assignedElements({ flatten: true });
      } catch {
        assigned = [];
      }
      const list = assigned.length > 0 ? assigned : Array.from(node.childNodes);
      const parts: string[] = [];
      for (const child of list) {
        const part = flatText(child, seen, depth + 1).trim();
        if (part !== "") parts.push(part);
      }
      return parts.join(" ");
    }
    if (node instanceof Element) {
      let shadow: ShadowRoot | null = null;
      try {
        shadow = node.shadowRoot;
      } catch {
        shadow = null;
      }
      if (shadow !== null) {
        const shadowKids = shadow.childNodes.length > 0 ? shadow.childNodes : shadow.children;
        const parts: string[] = [];
        for (const child of shadowKids) {
          const part = flatText(child, seen, depth + 1).trim();
          if (part !== "") parts.push(part);
        }
        const text = parts.join(" ").trim();
        if (text !== "") return text;
      }
    }
    const fallbackKids: ArrayLike<Node> = node instanceof Element || node instanceof Document || node instanceof DocumentFragment
      ? node.children
      : [];
    const kids: ArrayLike<Node> = node.childNodes.length > 0 ? node.childNodes : fallbackKids;
    if (kids.length > 0) {
      const parts: string[] = [];
      for (let index = 0; index < kids.length; index += 1) {
        const part = flatText(kids[index], seen, depth + 1).trim();
        if (part !== "") parts.push(part);
      }
      const text = parts.join(" ").trim();
      if (text !== "") return text;
    }
    if (node instanceof Element) {
      const inner = innerTextOf(node).trim();
      if (inner !== "") return inner;
      if (kids.length === 0) return String(node.textContent ?? "").trim();
    }
    return "";
  };

  const hostName = (el: Element, hostHint?: Element | null): string => {
    const host = shadowHostOf(el) ?? (hostHint !== undefined && hostHint !== null ? hostHint : null);
    if (host === null || typeof host.getAttribute !== "function") return "";
    const direct = host.getAttribute("aria-label") || host.getAttribute("title") || host.getAttribute("accessible-name") || "";
    if (direct.trim() !== "") return direct.trim();
    const childNodes = host.childNodes;
    if (childNodes.length > 0) {
      const parts: string[] = [];
      const inlineTags: Record<string, number> = { span: 1, b: 1, i: 1, em: 1, strong: 1, small: 1, u: 1, "ui5-label": 1 };
      for (const child of childNodes) {
        if (child.nodeType === 3) {
          const t = String(child.nodeValue ?? child.textContent ?? "").trim();
          if (t !== "") parts.push(t);
        } else if (child instanceof Element && inlineTags[tagOf(child)] === 1) {
          const t = flatText(child).trim();
          if (t !== "") parts.push(t);
        }
      }
      if (parts.length > 0) return parts.join(" ").trim();
    }
    if (host.children.length === 0) return innerTextOf(host).trim() || String(host.textContent ?? "").trim();
    return "";
  };

  const coincides = (a: Element, b: Element): boolean => {
    try {
      const r1 = a.getBoundingClientRect();
      const r2 = b.getBoundingClientRect();
      if (r1.width <= 0 || r1.height <= 0 || r2.width <= 0 || r2.height <= 0) return false;
      if (Math.abs(r1.left - r2.left) <= 4 && Math.abs(r1.top - r2.top) <= 4
        && Math.abs(r1.right - r2.right) <= 4 && Math.abs(r1.bottom - r2.bottom) <= 4) return true;
      const ix = Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left));
      const iy = Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top));
      const inter = ix * iy;
      if (inter <= 0) return false;
      const union = r1.width * r1.height + r2.width * r2.height - inter;
      return union > 0 && inter / union >= 0.75;
    } catch {
      return false;
    }
  };

  const isShadowAncestor = (ancestor: Element, el: Element): boolean => {
    let cur: Element | null = el;
    let guard = 0;
    while (cur !== null && guard < 16) {
      const host = shadowHostOf(cur);
      if (host === null) break;
      if (host === ancestor) return true;
      cur = host;
      guard += 1;
    }
    return false;
  };

  const activeElement = (): Element | null => {
    let cur: Element | null = doc.activeElement;
    const seen = new Set<Element>();
    let guard = 0;
    while (cur !== null && !seen.has(cur) && guard < 16) {
      seen.add(cur);
      guard += 1;
      let next: Element | null = null;
      try {
        if (cur.shadowRoot !== null && cur.shadowRoot.activeElement !== null) next = cur.shadowRoot.activeElement;
        else if (cur instanceof HTMLIFrameElement && cur.contentDocument !== null && cur.contentDocument.activeElement !== null) {
          next = cur.contentDocument.activeElement;
        }
      } catch {
        next = null;
      }
      if (next === null || next === cur) break;
      cur = next;
    }
    return cur;
  };

  const frameOffsetOf = (el: Element): { x: number; y: number } => {
    let x = 0;
    let y = 0;
    try {
      let view = el.ownerDocument !== null ? el.ownerDocument.defaultView : null;
      let guard = 0;
      while (view !== null && view !== win && guard < 8) {
        const frame = view.frameElement;
        if (frame === null || frame === undefined) break;
        const rect = frame.getBoundingClientRect();
        x += rect.left;
        y += rect.top;
        view = frame.ownerDocument !== null ? frame.ownerDocument.defaultView : null;
        guard += 1;
      }
    } catch {
      /* ignore cross-origin frame parents */
    }
    return { x, y };
  };

  const visible = (el: Element | null): boolean => {
    if (el === null) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = styleOf(el);
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
  };

  const labelOf = (el: Element): string => {
    let raw = el.getAttribute("aria-label")
      || el.getAttribute("alt")
      || el.getAttribute("title")
      || el.getAttribute("placeholder")
      || "";
    if (!raw && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      raw = typeof el.value === "string" ? el.value : "";
    }
    if (!raw) raw = flatText(el) || innerTextOf(el);
    if (!raw) raw = hostName(el);
    return String(raw || "").trim().replace(/\s+/g, " ").slice(0, 160);
  };

  const cssPath = (el: Element): string => {
    if (typeof el.id === "string" && el.id !== "") {
      const byId = "#" + CSS.escape(el.id);
      try {
        if (doc.querySelectorAll(byId).length === 1) return byId;
      } catch {
        /* ignore */
      }
    }
    const parts: string[] = [];
    let node: Element | null = el;
    while (node !== null && node !== doc.documentElement && parts.length < 8) {
      let part = tagOf(node);
      if (part === "") break;
      const parent: Element | null = node.parentElement;
      if (parent !== null) {
        const sameTag: Element[] = [];
        for (const child of parent.children) if (child.tagName === node.tagName) sameTag.push(child);
        const index = sameTag.indexOf(node);
        if (sameTag.length > 1 && index >= 0) part += `:nth-of-type(${index + 1})`;
      }
      parts.unshift(part);
      const candidate = parts.join(" > ");
      try {
        if (doc.querySelectorAll(candidate).length === 1) return candidate;
      } catch {
        /* ignore */
      }
      node = parent;
    }
    return parts.join(" > ");
  };

  // ---------------------------------------------------------------------
  // Dialog override and observation state
  // ---------------------------------------------------------------------

  const dialogState = { seq: 0, entries: [] as Array<{ seq: number; kind: string; message: string }>, policy: "dismiss", text: "" };
  const recordDialog = (kind: string, message: unknown): void => {
    dialogState.seq += 1;
    dialogState.entries.push({ seq: dialogState.seq, kind, message: String(message === undefined || message === null ? "" : message).slice(0, 500) });
    if (dialogState.entries.length > 50) dialogState.entries.shift();
  };
  try {
    win.alert = (message?: unknown) => { recordDialog("alert", message); };
    win.confirm = (message?: unknown) => { recordDialog("confirm", message); return dialogState.policy === "accept"; };
    win.prompt = (message?: unknown, fallback?: string) => {
      recordDialog("prompt", message);
      if (dialogState.policy !== "answer") return null;
      return String(dialogState.text === "" ? (fallback === undefined ? "" : fallback) : dialogState.text);
    };
    win.print = () => { recordDialog("print", "window.print()"); };
  } catch {
    /* the page or carrier froze the dialog functions */
  }

  const state = {
    refSeq: 0,
    snapshot: null as null | {
      generation: number;
      elements: Element[];
      refs: string[];
      byRef: Record<string, Element>;
      url: string;
      title: string;
      takenAt: number;
    },
    observation: null as null | {
      observationId: string;
      url: string;
      title: string;
      scrollX: number;
      scrollY: number;
      mutations: { added: number; removed: number; attributes: number; characterData: number };
      observer: MutationObserver | null;
      dialogs: number;
    },
    resolved: Object.create(null) as Record<string, Element>,
    resolvedSeq: 0,
  };

  const stashTarget = (el: Element): string => {
    state.resolvedSeq += 1;
    const token = `@target:${state.resolvedSeq}`;
    state.resolved[token] = el;
    if (state.resolvedSeq > 32) delete state.resolved[`@target:${state.resolvedSeq - 32}`];
    return token;
  };

  const resolveAny = (selector: unknown): Element | null => {
    if (typeof selector !== "string") return null;
    if (selector.startsWith("@ref:")) {
      const snapshot = state.snapshot;
      if (snapshot === null) return null;
      const el = snapshot.byRef[selector.slice(5)];
      return el !== undefined && el.isConnected !== false ? el : null;
    }
    if (selector.startsWith("@target:")) {
      const el = state.resolved[selector];
      return el !== undefined && el.isConnected !== false ? el : null;
    }
    try {
      return query(selector);
    } catch {
      return null;
    }
  };

  // ---------------------------------------------------------------------
  // Page facts and reads
  // ---------------------------------------------------------------------

  const pageInfo = () => ({
    url: win.location.href,
    title: doc.title,
    readyState: doc.readyState,
    viewport: { width: win.innerWidth, height: win.innerHeight },
    scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY), height: doc.documentElement.scrollHeight },
    devicePixelRatio: typeof win.devicePixelRatio === "number" ? win.devicePixelRatio : 1,
  });

  const readText = (arg: unknown) => {
    const options = asRecord(arg);
    let target: Element | null = doc.body;
    if (typeof options.selector === "string" && options.selector !== "") {
      try {
        target = query(options.selector);
      } catch (error) {
        return { ok: false, error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
      }
      if (target === null) return { ok: false, error: `selector not found: ${options.selector}` };
    }
    if (target === null) return { ok: false, error: "document has no body" };
    let text = innerTextOf(target).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (text === "") text = flatText(target).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    const max = typeof options.maxChars === "number" ? options.maxChars : 12000;
    return {
      ok: true,
      url: win.location.href,
      title: doc.title,
      text: text.slice(0, max),
      totalChars: text.length,
      truncated: text.length > max,
    };
  };

  const readHtml = (arg: unknown) => {
    const options = asRecord(arg);
    let target: Element | null = doc.documentElement;
    if (typeof options.selector === "string" && options.selector !== "") {
      try {
        target = query(options.selector);
      } catch (error) {
        return { ok: false, error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
      }
      if (target === null) return { ok: false, error: `selector not found: ${options.selector}` };
    }
    if (target === null) return { ok: false, error: "document has no root element" };
    const html = String(target.outerHTML ?? "");
    const max = typeof options.maxChars === "number" ? options.maxChars : 30000;
    return {
      ok: true,
      url: win.location.href,
      title: doc.title,
      html: html.slice(0, max),
      totalChars: html.length,
      truncated: html.length > max,
    };
  };

  const interactiveSelector = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],[role="switch"],[contenteditable="true"],[onclick]';

  const readInteractive = (arg: unknown) => {
    const options = asRecord(arg);
    const max = typeof options.maxElements === "number" ? options.maxElements : 200;
    const elements: Array<Record<string, unknown>> = [];
    const seen = new Set<Element>();
    const collect = (el: Element, where?: { shadow?: boolean; frame?: boolean }) => {
      if (seen.has(el)) return false;
      seen.add(el);
      if (!visible(el)) return false;
      const rect = el.getBoundingClientRect();
      const offset = frameOffsetOf(el);
      const tag = tagOf(el);
      const type = el.getAttribute("type") || "";
      const label = labelOf(el);
      const nested = where !== undefined && (where.shadow === true || where.frame === true);
      const selectorText = nested ? deepIdSelector(el) : cssPath(el);
      const centerX = rect.left + rect.width / 2 + offset.x;
      const centerY = rect.top + rect.height / 2 + offset.y;
      const entry: Record<string, unknown> = {
        index: elements.length,
        tag,
        x: Math.round(centerX),
        y: Math.round(centerY),
        inViewport: centerX >= 0 && centerX <= win.innerWidth && centerY >= 0 && centerY <= win.innerHeight,
      };
      if (type !== "") entry.type = type;
      if (label !== "") entry.label = label;
      if (selectorText !== "") entry.selector = selectorText;
      if (nested && where.shadow === true) entry.shadow = true;
      if (nested && where.frame === true) entry.frame = true;
      if (tag === "a") {
        const href = el instanceof HTMLAnchorElement ? el.href : el.getAttribute("href") || "";
        if (href !== "") entry.href = href.slice(0, 300);
      }
      if (fieldBool(el, "disabled") || el.getAttribute("aria-disabled") === "true") entry.disabled = true;
      elements.push(entry);
      return elements.length >= max;
    };
    walkRoots((root, info) => {
      if (typeof root.querySelectorAll !== "function") return false;
      try {
        for (const el of root.querySelectorAll(interactiveSelector)) {
          if (collect(el, { shadow: info.shadow, frame: info.frame })) return true;
        }
      } catch {
        /* skip */
      }
      return false;
    }, true);
    return {
      ok: true,
      url: win.location.href,
      title: doc.title,
      viewport: { width: win.innerWidth, height: win.innerHeight },
      scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY), height: doc.documentElement.scrollHeight },
      elements,
    };
  };

  const deepIdSelector = (el: Element): string => {
    if (typeof el.id !== "string" || el.id === "") return "";
    const byId = "#" + CSS.escape(el.id);
    try {
      const hits = queryAll(byId);
      return hits.length === 1 && hits[0] === el ? byId : "";
    } catch {
      return "";
    }
  };

  const readElement = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] element read needs a selector" };
    let el: Element | null = null;
    try {
      el = resolveAny(selector);
    } catch (error) {
      return { ok: false, error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
    }
    if (el === null) return { ok: false, error: `[no-match] selector not found: ${selector}` };
    const mode = typeof options.mode === "string" ? options.mode : "text";
    const max = typeof options.maxChars === "number" ? Math.min(Math.max(options.maxChars, 50), 40000) : 8000;
    const rect = el.getBoundingClientRect();
    const style = styleOf(el);
    const base = {
      ok: true,
      url: win.location.href,
      title: doc.title,
      tag: tagOf(el),
      selector,
    };
    if (mode === "text") {
      let text = innerTextOf(el).trim();
      if (text === "") text = flatText(el).trim();
      return { ...base, mode, text: text.slice(0, max), totalChars: text.length, truncated: text.length > max };
    }
    if (mode === "html") {
      const html = String(el.outerHTML ?? "");
      return { ...base, mode, html: html.slice(0, max), totalChars: html.length, truncated: html.length > max };
    }
    if (mode === "attrs") {
      const attrs: Record<string, string> = {};
      for (let index = 0; index < el.attributes.length; index += 1) {
        const attr = el.attributes.item(index);
        if (attr !== null) attrs[attr.name] = String(attr.value).slice(0, 500);
      }
      return { ...base, mode, attrs };
    }
    if (mode === "state") {
      const value = field(el, "value");
      const href = el.getAttribute("href");
      return {
        ...base,
        mode,
        visible: rect.width >= 1 && rect.height >= 1 && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0,
        enabled: !fieldBool(el, "disabled") && el.getAttribute("aria-disabled") !== "true",
        checked: fieldBool(el, "checked") || el.getAttribute("aria-checked") === "true",
        selected: fieldBool(el, "selected") || el.getAttribute("aria-selected") === "true",
        value: typeof value === "string" ? value.slice(0, 500) : undefined,
        href: href !== null ? href.slice(0, 500) : undefined,
        readOnly: fieldBool(el, "readOnly") || el.getAttribute("aria-readonly") === "true",
        required: fieldBool(el, "required") || el.getAttribute("aria-required") === "true",
        box: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
      };
    }
    if (mode === "box") {
      return {
        ...base,
        mode,
        box: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        inViewport: rect.top < win.innerHeight && rect.left < win.innerWidth && rect.bottom > 0 && rect.right > 0,
        viewport: { width: win.innerWidth, height: win.innerHeight },
        scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY) },
      };
    }
    if (mode === "interactive") {
      const elements: Array<Record<string, unknown>> = [];
      for (const child of queryWithin(el, interactiveSelector)) {
        const r = child.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const offset = frameOffsetOf(child);
        let label = String(child.getAttribute("aria-label") || child.getAttribute("title") || child.getAttribute("placeholder") || "").trim();
        if (label === "") label = flatText(child) || innerTextOf(child);
        if (label === "") label = hostName(child);
        elements.push({
          tag: tagOf(child),
          label: String(label || "").trim().replace(/\s+/g, " ").slice(0, 120),
          x: Math.round(r.left + r.width / 2 + offset.x),
          y: Math.round(r.top + r.height / 2 + offset.y),
        });
        if (elements.length >= 100) break;
      }
      return { ...base, mode, elements };
    }
    return { ok: false, error: `[bad-mode] unknown read mode "${mode}"` };
  };

  // ---------------------------------------------------------------------
  // Snapshot with generation-scoped refs
  // ---------------------------------------------------------------------

  const snapshot = (arg: unknown) => {
    const options = asRecord(arg);
    const maxElements = typeof options.maxElements === "number" ? Math.min(Math.max(options.maxElements, 1), 500) : 200;
    const maxNodes = typeof options.maxNodes === "number" ? Math.min(Math.max(options.maxNodes, 1), 2000) : 300;
    const maxChars = typeof options.maxChars === "number" ? Math.min(Math.max(options.maxChars, 200), 40000) : 12000;
    const includeHidden = options.includeHidden === true;
    const interactiveOnly = options.interactiveOnly === true;
    let refSeq = state.refSeq;
    const elements: Element[] = [];
    const refs: string[] = [];
    const byRef: Record<string, Element> = Object.create(null);
    let scope: Element | null = doc.body;
    if (typeof options.scope === "string" && options.scope !== "") {
      try {
        scope = query(options.scope);
      } catch (error) {
        return { ok: false, error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
      }
      if (scope === null) return { ok: false, error: `snapshot scope not found: ${options.scope}` };
    }
    if (scope === null) return { ok: false, error: "snapshot scope not found: document.body" };
    const generation = state.snapshot !== null ? state.snapshot.generation + 1 : 1;
    const lines: string[] = [];
    let chars = 0;
    let nodes = 0;
    let truncated = false;
    const seenVisited = new Set<Element>();
    const roleByTag: Record<string, string> = {
      a: "link", button: "button", select: "combobox", textarea: "textbox", summary: "button", label: "text",
      h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
      img: "img", canvas: "canvas", iframe: "iframe", nav: "navigation", main: "main",
      header: "banner", footer: "contentinfo", aside: "complementary", form: "form", dialog: "dialog",
      ul: "list", ol: "list", li: "listitem", table: "table", tr: "row", td: "cell", th: "columnheader",
      p: "paragraph", pre: "code", code: "code", blockquote: "blockquote", figcaption: "caption",
      dt: "term", dd: "definition",
    };
    const actionableTags: Record<string, number> = { a: 1, button: 1, input: 1, select: 1, textarea: 1, summary: 1 };
    const actionableRoles: Record<string, number> = {
      button: 1, link: 1, checkbox: 1, radio: 1, tab: 1, menuitem: 1, menuitemcheckbox: 1,
      menuitemradio: 1, switch: 1, textbox: 1, searchbox: 1, combobox: 1, option: 1, slider: 1,
      spinbutton: 1, treeitem: 1, gridcell: 1,
    };
    const textTags: Record<string, number> = {
      h1: 1, h2: 1, h3: 1, h4: 1, h5: 1, h6: 1, p: 1, li: 1, td: 1, th: 1, pre: 1, code: 1,
      blockquote: 1, figcaption: 1, dt: 1, dd: 1, caption: 1, legend: 1,
    };
    const landmarkTags: Record<string, number> = { main: 1, nav: 1, header: 1, footer: 1, aside: 1, form: 1, dialog: 1 };
    const skipTags: Record<string, number> = { script: 1, style: 1, noscript: 1, template: 1, head: 1, meta: 1, link: 1, title: 1 };

    const visibilityOf = (el: Element): { prune: boolean; visible: boolean } => {
      if (includeHidden) return { prune: false, visible: true };
      const style = styleOf(el);
      if (style.display === "none" || Number(style.opacity) === 0) return { prune: true, visible: false };
      if (style.visibility === "hidden" || style.display === "contents") return { prune: false, visible: false };
      let rect;
      try {
        rect = el.getBoundingClientRect();
      } catch {
        return { prune: false, visible: true };
      }
      if (rect.width <= 0 && rect.height <= 0) return { prune: false, visible: false };
      return { prune: false, visible: true };
    };

    const roleOf = (el: Element): string => {
      const explicit = el.getAttribute("role");
      if (explicit !== null && explicit !== "") return explicit;
      const tag = tagOf(el);
      if (tag === "input") {
        const type = String(el.getAttribute("type") || "text").toLowerCase();
        if (type === "checkbox") return "checkbox";
        if (type === "radio") return "radio";
        if (type === "button" || type === "submit" || type === "reset") return "button";
        if (type === "search") return "searchbox";
        if (type === "range") return "slider";
        if (type === "number") return "spinbutton";
        if (type === "file") return "button";
        if (type === "hidden") return "hidden";
        return "textbox";
      }
      return roleByTag[tag] || "";
    };

    const isDecorative = (el: Element, role: string): boolean => {
      if (includeHidden) return false;
      if (el.getAttribute("aria-hidden") === "true") return true;
      return role === "presentation" || role === "none";
    };

    const isActionable = (el: Element, role: string, inShadow: boolean): boolean => {
      if (role === "presentation" || role === "none") return false;
      const tag = tagOf(el);
      if (actionableTags[tag] === 1) return true;
      if (el.getAttribute("onclick") !== null) return true;
      const tabIndex = el.getAttribute("tabindex");
      if (tabIndex !== null && (!inShadow || (tabIndex.trim() !== "" && Number(tabIndex) >= 0))) return true;
      if (el.getAttribute("contenteditable") === "true") return true;
      return actionableRoles[role] === 1;
    };

    const nameOf = (el: Element, hostHint: Element | null): string => {
      const candidates = [
        el.getAttribute("aria-label"),
        el.getAttribute("alt"),
        el.getAttribute("title"),
        el.getAttribute("placeholder"),
        el.getAttribute("name"),
      ];
      let value = "";
      for (const candidate of candidates) {
        if (typeof candidate === "string" && candidate.trim() !== "") {
          value = candidate;
          break;
        }
      }
      if (value === "") {
        try {
          const labels = field(el, "labels");
          if (labels !== null && typeof labels === "object" && typeof field(labels, "length") === "number") {
            const first = Reflect.get(labels, 0);
            if (first instanceof Element) value = innerTextOf(first);
          }
        } catch {
          /* ignore */
        }
      }
      if (value === "" && el instanceof HTMLSelectElement) {
        try {
          if (el.selectedIndex >= 0 && el.options[el.selectedIndex] !== undefined) {
            value = String(el.options[el.selectedIndex].textContent ?? "");
          }
        } catch {
          /* ignore */
        }
      }
      if (value === "") value = flatText(el) || innerTextOf(el) || String(el.textContent ?? "");
      if (value.trim() === "") value = hostName(el, hostHint);
      return String(value).trim().replace(/\s+/g, " ").slice(0, 160);
    };

    const stateOf = (el: Element): string[] => {
      const bits: string[] = [];
      if (fieldBool(el, "disabled") || el.getAttribute("aria-disabled") === "true") bits.push("disabled");
      if (fieldBool(el, "checked") || el.getAttribute("aria-checked") === "true") bits.push("checked");
      if (fieldBool(el, "selected")) bits.push("selected");
      const expanded = el.getAttribute("aria-expanded");
      if (expanded === "true") bits.push("expanded");
      else if (expanded === "false") bits.push("collapsed");
      if (el.getAttribute("aria-pressed") === "true") bits.push("pressed");
      if (el.getAttribute("aria-selected") === "true") bits.push("selected");
      if (fieldBool(el, "required") || el.getAttribute("aria-required") === "true") bits.push("required");
      if (el.getAttribute("aria-invalid") === "true") bits.push("invalid");
      return bits;
    };

    const extraOf = (el: Element): string[] => {
      const bits: string[] = [];
      const tag = tagOf(el);
      if (tag === "a") {
        const href = el.getAttribute("href");
        if (href !== null && href !== "") bits.push(`href=${String(href).slice(0, 240)}`);
      }
      if (tag === "img" || tag === "iframe") {
        const src = el.getAttribute("src");
        if (src !== null && src !== "") bits.push(`src=${String(src).slice(0, 200)}`);
      }
      if (tag === "input" || tag === "textarea" || tag === "select") {
        const type = el.getAttribute("type");
        if (type !== null && type !== "" && type !== "text") bits.push(`type=${type}`);
        const role = roleOf(el);
        const showValue = tag !== "select" && role !== "checkbox" && role !== "radio" && role !== "slider" && role !== "spinbutton";
        const rawValue = field(el, "value");
        if (showValue && typeof rawValue === "string" && rawValue !== "") bits.push(`value=${JSON.stringify(rawValue.slice(0, 160))}`);
        const placeholder = el.getAttribute("placeholder");
        if (placeholder !== null && placeholder !== "" && role === "textbox") bits.push(`placeholder=${JSON.stringify(placeholder.slice(0, 80))}`);
      }
      if (el instanceof HTMLSelectElement) {
        const selected = el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
        if (selected !== null && selected !== undefined) bits.push(`selected=${JSON.stringify(String(selected.textContent ?? "").trim().slice(0, 80))}`);
      }
      return bits;
    };

    const formatLine = (ref: string, el: Element, role: string, name: string, context: { frame?: boolean; shadow?: boolean }): string => {
      const bits = [`- [${ref}] ${role}`];
      if (name !== "") bits.push(JSON.stringify(name));
      for (const flag of stateOf(el)) bits.push(flag);
      if (context.frame === true) bits.push("[frame]");
      if (context.shadow === true) bits.push("[shadow]");
      let offscreen = false;
      try {
        const rect = el.getBoundingClientRect();
        const offset = frameOffsetOf(el);
        offscreen = rect.bottom + offset.y <= 0 || rect.top + offset.y >= win.innerHeight
          || rect.right + offset.x <= 0 || rect.left + offset.x >= win.innerWidth;
      } catch {
        /* ignore */
      }
      if (offscreen) bits.push("[offscreen]");
      for (const extra of extraOf(el)) bits.push(extra);
      return bits.join(" ");
    };

    const push = (el: Element, role: string, name: string, context: { frame?: boolean; shadow?: boolean }): number => {
      if (elements.length >= maxElements) {
        truncated = true;
        return -1;
      }
      const index = elements.length;
      refSeq += 1;
      const ref = `e${refSeq}`;
      elements.push(el);
      refs.push(ref);
      byRef[ref] = el;
      const line = formatLine(ref, el, role, name, context);
      chars += line.length + 1;
      lines.push(line);
      return index;
    };

    const replaceRef = (refIndex: number, el: Element, role: string, name: string, context: { frame?: boolean; shadow?: boolean }): void => {
      const ref = refs[refIndex];
      const line = formatLine(ref, el, role, name, context);
      chars += line.length - lines[refIndex].length;
      elements[refIndex] = el;
      byRef[ref] = el;
      lines[refIndex] = line;
    };

    const hasMeaningfulText = (el: Element): string => {
      let text = innerTextOf(el).replace(/\s+/g, " ").trim();
      if (text === "") text = flatText(el).replace(/\s+/g, " ").trim();
      return text;
    };

    const shadowDepthOf = (el: Element, fallback: number): number => {
      try {
        if (typeof el.getRootNode !== "function") return fallback;
        let depth = 0;
        let root = el.getRootNode();
        while (root instanceof ShadowRoot && depth < 16) {
          depth += 1;
          root = root.host.getRootNode();
        }
        return depth;
      } catch {
        return fallback;
      }
    };

    const frameDepthOf = (el: Element): number => {
      let depth = 0;
      try {
        let view = el.ownerDocument !== null ? el.ownerDocument.defaultView : null;
        while (view !== null && view !== win && depth < 16) {
          const frame = view.frameElement;
          if (frame === null || frame === undefined) break;
          depth += 1;
          view = frame.ownerDocument !== null ? frame.ownerDocument.defaultView : null;
        }
      } catch {
        /* ignore */
      }
      return depth;
    };

    const isElementDescendant = (ancestor: Element, child: Element): boolean => {
      let cur = child.parentElement;
      let guard = 0;
      while (cur !== null && guard < 32) {
        if (cur === ancestor) return true;
        cur = cur.parentElement;
        guard += 1;
      }
      return false;
    };

    const matchesTopShadowEntry = (
      top: { host: Element; shadowRoot: ShadowRoot; shadowDepth: number; refIndex: number; replacedBy: Element | null },
      el: Element,
      shadowDepth: number,
      hostHint: Element | null,
    ): boolean => {
      if (typeof el.getRootNode === "function") {
        try {
          if (el.getRootNode() !== top.shadowRoot) return false;
        } catch {
          return false;
        }
      } else if (hostHint !== top.host || shadowDepth !== top.shadowDepth) return false;
      if (top.replacedBy !== null && !isElementDescendant(top.replacedBy, el)) return false;
      return coincides(top.host, el);
    };

    type ShadowEntry = { host: Element; shadowRoot: ShadowRoot; shadowDepth: number; refIndex: number; replacedBy: Element | null };

    const walkChildren = (children: HTMLCollection, frameDepth: number, shadowDepth: number, context: { frame: boolean; shadow: boolean }, hostHint: Element | null, shadowStack: ShadowEntry[]): void => {
      if (nodes >= maxNodes || chars >= maxChars) {
        truncated = true;
        return;
      }
      for (const el of children) {
        if (nodes >= maxNodes || chars >= maxChars) {
          truncated = true;
          return;
        }
        visitElement(el, frameDepth, shadowDepth, context, hostHint, shadowStack);
        if (truncated) return;
      }
    };

    const descendElement = (el: Element, frameDepth: number, shadowDepth: number, context: { frame: boolean; shadow: boolean }, hostHint: Element | null, shadowStack: ShadowEntry[]): void => {
      const tag = tagOf(el);
      if (tag === "iframe") {
        if (frameDepth < MAX_FRAME_DEPTH && el instanceof HTMLIFrameElement) {
          let inner: Document | null = null;
          try {
            inner = el.contentDocument;
          } catch {
            inner = null;
          }
          if (inner !== null && inner !== undefined && inner.body !== null && inner.body !== undefined) {
            descendElement(inner.body, frameDepth + 1, 0, { frame: true, shadow: false }, null, []);
          }
        }
        return;
      }
      let shadow: ShadowRoot | null = null;
      try {
        shadow = el.shadowRoot;
      } catch {
        shadow = null;
      }
      if (shadow !== null) {
        const nextDepth = shadowDepthOf(el, shadowDepth) + 1;
        if (nextDepth <= MAX_SHADOW_DEPTH) {
          walkChildren(shadow.children, frameDepth, nextDepth, { frame: context.frame, shadow: true }, el, shadowStack);
        }
        return;
      }
      if (el instanceof HTMLSlotElement) {
        let assigned: Element[] = [];
        try {
          assigned = el.assignedElements({ flatten: true });
        } catch {
          assigned = [];
        }
        if (assigned.length > 0) {
          for (const child of assigned) {
            if (nodes >= maxNodes || chars >= maxChars) {
              truncated = true;
              return;
            }
            const childShadow = isShadow(child);
            const childShadowDepth = childShadow ? shadowDepthOf(child, 0) : 0;
            const root = child.getRootNode();
            const childHostHint = childShadow && root instanceof ShadowRoot ? root.host : null;
            visitElement(child, frameDepth, childShadowDepth, { frame: context.frame, shadow: childShadow }, childHostHint, []);
            if (truncated) return;
          }
          return;
        }
      }
      walkChildren(el.children, frameDepth, shadowDepth, context, hostHint, shadowStack);
    };

    const visitElement = (el: Element, frameDepth: number, shadowDepth: number, context: { frame: boolean; shadow: boolean }, hostHint: Element | null, shadowStack: ShadowEntry[]): void => {
      if (seenVisited.has(el)) return;
      seenVisited.add(el);
      const tag = tagOf(el);
      if (skipTags[tag] === 1) return;
      nodes += 1;
      if (nodes > maxNodes || chars >= maxChars) {
        truncated = true;
        return;
      }
      const vis = visibilityOf(el);
      if (vis.prune) return;
      const inShadow = isShadow(el);
      const inFrame = context.frame === true || (el.ownerDocument !== null && el.ownerDocument !== doc);
      const elContext = { frame: inFrame, shadow: inShadow };
      const role = roleOf(el);
      let emittedRefIndex = -1;
      if (vis.visible && !isDecorative(el, role)) {
        if (isActionable(el, role, inShadow) && role !== "hidden") {
          const label = nameOf(el, hostHint);
          const top = shadowStack.length > 0 ? shadowStack[shadowStack.length - 1] : null;
          if (top !== null && matchesTopShadowEntry(top, el, shadowDepth, hostHint)) {
            replaceRef(top.refIndex, el, role !== "" ? role : tag, label, elContext);
            top.replacedBy = el;
          } else {
            emittedRefIndex = push(el, role !== "" ? role : tag, label, elContext);
          }
        } else if (!interactiveOnly && textTags[tag] === 1) {
          const text = hasMeaningfulText(el);
          if (text !== "") push(el, role !== "" ? role : "text", text.slice(0, 400), elContext);
        } else if (!interactiveOnly && landmarkTags[tag] === 1) {
          push(el, role !== "" ? role : "landmark", nameOf(el, hostHint), elContext);
        } else if (!interactiveOnly && tag === "iframe") {
          const src = el.getAttribute("src");
          push(el, "iframe", src !== null && src !== "" ? String(src).slice(0, 200) : nameOf(el, hostHint), elContext);
        }
      }
      let nextStack = shadowStack;
      let shadow: ShadowRoot | null = null;
      try {
        shadow = el.shadowRoot;
      } catch {
        shadow = null;
      }
      if (shadow !== null && emittedRefIndex >= 0) {
        nextStack = shadowStack.concat({
          host: el,
          shadowRoot: shadow,
          shadowDepth: shadowDepthOf(el, shadowDepth) + 1,
          refIndex: emittedRefIndex,
          replacedBy: null,
        });
      }
      descendElement(el, frameDepth, shadowDepth, elContext, hostHint, nextStack);
    };

    const initFrame = scope.ownerDocument !== null && scope.ownerDocument !== doc;
    const initFrameDepth = frameDepthOf(scope);
    const initShadow = isShadow(scope);
    const initShadowDepth = shadowDepthOf(scope, 0);
    const initHostHint = shadowHostOf(scope);
    if (!visibilityOf(scope).prune) {
      if (skipTags[tagOf(scope)] !== 1) {
        visitElement(scope, initFrameDepth, initShadowDepth, { frame: initFrame, shadow: initShadow }, initHostHint, []);
      } else {
        walkChildren(scope.children, initFrameDepth, initShadowDepth, { frame: initFrame, shadow: initShadow }, initHostHint, []);
      }
    }

    const header = `# snapshot gen=${generation} ${win.location.href} ${JSON.stringify(String(doc.title || "").slice(0, 120))} viewport=${win.innerWidth}x${win.innerHeight} scroll=${Math.round(win.scrollY)}/${doc.documentElement.scrollHeight} dpr=${typeof win.devicePixelRatio === "number" ? win.devicePixelRatio : 1}`;
    const footer = truncated ? `# truncated: limit reached (${nodes} nodes, ${elements.length} refs; pass "scope" to narrow or raise "maxNodes")` : "";
    const text = [header, ...lines, footer].filter((line) => line !== "").join("\n");
    state.refSeq = refSeq;
    state.snapshot = { generation, elements, refs, byRef, url: win.location.href, title: doc.title, takenAt: Date.now() };
    return {
      ok: true,
      generation,
      refs: elements.length,
      nodes,
      truncated,
      text,
      url: win.location.href,
      title: doc.title,
      viewport: { width: win.innerWidth, height: win.innerHeight },
      scroll: { x: Math.round(win.scrollX), y: Math.round(win.scrollY), height: doc.documentElement.scrollHeight },
      devicePixelRatio: typeof win.devicePixelRatio === "number" ? win.devicePixelRatio : 1,
    };
  };

  // ---------------------------------------------------------------------
  // Target resolution
  // ---------------------------------------------------------------------

  const resolveTarget = (arg: unknown): Record<string, unknown> => {
    const options = asRecord(arg);
    const snapshotState = state.snapshot;
    const bringIntoView = (el: Element): void => {
      try {
        if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "center" });
        let view = el.ownerDocument !== null ? el.ownerDocument.defaultView : null;
        let guard = 0;
        while (view !== null && view !== win && guard < 8) {
          const frame = view.frameElement;
          if (frame === null || frame === undefined) break;
          if (typeof frame.scrollIntoView === "function") frame.scrollIntoView({ block: "center" });
          view = frame.ownerDocument !== null ? frame.ownerDocument.defaultView : null;
          guard += 1;
        }
      } catch {
        /* ignore */
      }
    };
    const targetContext = (el: Element): { shadow: boolean; frame: boolean } => ({
      shadow: isShadow(el),
      frame: el.ownerDocument !== null && el.ownerDocument !== doc,
    });
    const refIndexOf = (el: Element): number => snapshotState !== null && Array.isArray(snapshotState.elements) ? snapshotState.elements.indexOf(el) : -1;
    const refOf = (el: Element): string | undefined => {
      const index = refIndexOf(el);
      if (index < 0 || snapshotState === null || !Array.isArray(snapshotState.refs)) return undefined;
      return snapshotState.refs[index];
    };
    const selectorFor = (el: Element, context: { shadow: boolean; frame: boolean }, refIndex: number): string => {
      if (!context.frame && !context.shadow) return cssPath(el);
      if (refIndex >= 0) {
        const ref = refOf(el);
        if (ref !== undefined) return `@ref:${ref}`;
      }
      const deepId = deepIdSelector(el);
      if (deepId !== "") return deepId;
      if (typeof options.selector === "string" && options.selector !== "") {
        try {
          const hits = queryAll(options.selector);
          if (hits.length === 1 && hits[0] === el) return options.selector;
        } catch {
          /* ignore */
        }
      }
      return stashTarget(el);
    };
    const describe = (el: Element): Record<string, unknown> => {
      const result: Record<string, unknown> = { tag: tagOf(el), label: labelOf(el) };
      const ref = refOf(el);
      if (ref !== undefined) result.ref = ref;
      const context = targetContext(el);
      if (context.shadow) result.shadow = true;
      if (context.frame) result.frame = true;
      return result;
    };
    const finish = (el: Element | null, matched: boolean): Record<string, unknown> => {
      if (el === null) return { ok: false, error: "target not found" };
      if (options.scroll !== false) bringIntoView(el);
      const rect = el.getBoundingClientRect();
      if (options.allowZeroBox !== true && (rect.width < 1 || rect.height < 1)) return { ok: false, error: "the target has no visible box" };
      const context = targetContext(el);
      const offset = frameOffsetOf(el);
      const refIndex = refIndexOf(el);
      const selector = selectorFor(el, context, refIndex);
      const result: Record<string, unknown> = {
        ok: true,
        matched,
        tag: tagOf(el),
        label: labelOf(el),
        selector,
        rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        x: Math.round(rect.left + rect.width / 2 + offset.x),
        y: Math.round(rect.top + rect.height / 2 + offset.y),
      };
      if (context.shadow) result.shadow = true;
      if (context.frame) result.frame = true;
      return result;
    };

    if (typeof options.ref === "string" && options.ref !== "") {
      if (snapshotState === null || !Array.isArray(snapshotState.elements)) {
        return { ok: false, error: `[stale-ref] ref ${options.ref} belongs to no current snapshot; take a fresh "snapshot" first` };
      }
      const ref = options.ref.trim();
      if (!/^e\d+$/.test(ref)) return { ok: false, error: `[bad-ref] ref must look like "e12", received "${options.ref}"` };
      const element = snapshotState.byRef[ref];
      if (element === undefined) {
        return { ok: false, error: `[stale-ref] ref ${options.ref} is not in the current snapshot (generation ${snapshotState.generation}); take a fresh "snapshot"` };
      }
      if (element.isConnected === false) {
        return { ok: false, error: `[stale-ref] the element behind ${options.ref} left the DOM; take a fresh "snapshot"` };
      }
      return finish(element, false);
    }

    if (typeof options.x === "number" && typeof options.y === "number") {
      const hit = doc.elementFromPoint(options.x, options.y);
      if (hit === null) return { ok: false, error: "nothing is rendered at those coordinates" };
      const rect = hit.getBoundingClientRect();
      return {
        ok: true,
        matched: false,
        tag: tagOf(hit),
        label: labelOf(hit),
        selector: cssPath(hit),
        rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
        x: Math.round(options.x),
        y: Math.round(options.y),
      };
    }

    let candidates: Element[] = [];
    if (typeof options.selector === "string" && options.selector !== "") {
      try {
        candidates = queryAll(options.selector);
      } catch (error) {
        return { ok: false, error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
      }
      if (candidates.length === 0) return { ok: false, error: `[no-match] selector not found: ${options.selector}` };
    } else if (typeof options.contains === "string" && options.contains !== "") {
      const needle = options.contains.trim().toLowerCase();
      const seen = new Set<Element>();
      const collect = (el: Element, matches: Element[]): void => {
        if (seen.has(el)) return;
        seen.add(el);
        if (!visible(el)) return;
        const label = labelOf(el);
        if (label !== "" && label.toLowerCase().includes(needle)) matches.push(el);
      };
      const withoutShadowHosts = (matches: Element[], innerMatches: Element[] = matches): Element[] =>
        matches.filter((el) => !innerMatches.some((other) => other !== el && isShadowAncestor(el, other) && coincides(el, other)));
      const nestedSnapshot: Element[] = [];
      if (snapshotState !== null && Array.isArray(snapshotState.elements)) {
        for (const el of snapshotState.elements) {
          const context = targetContext(el);
          collect(el, context.shadow || context.frame ? nestedSnapshot : candidates);
        }
      }
      if (candidates.length === 0) {
        const clickable = interactiveSelector;
        for (const el of doc.querySelectorAll(clickable)) collect(el, candidates);
        candidates = withoutShadowHosts(candidates, nestedSnapshot);
        if (candidates.length === 0) candidates = nestedSnapshot;
        if (candidates.length === 0) {
          walkRoots((root) => {
            try {
              for (const el of root.querySelectorAll(clickable)) collect(el, candidates);
            } catch {
              /* ignore */
            }
            return false;
          }, false);
        }
        if (candidates.length > 1) candidates = withoutShadowHosts(candidates);
      }
      if (candidates.length === 0) return { ok: false, error: `[no-match] no visible target contains "${options.contains}"` };
    } else {
      return { ok: false, error: "[bad-target] pass a ref, a selector, a contains text, or x/y coordinates" };
    }

    const index = typeof options.index === "number" ? options.index : undefined;
    if (candidates.length > 1) {
      if (index === undefined) {
        return {
          ok: false,
          error: `[ambiguous] the target matched ${candidates.length} elements; pass a ref, a tighter selector, or an explicit index`,
          matches: candidates.length,
          candidates: candidates.slice(0, 6).map((el) => describe(el)),
        };
      }
      if (index < 0 || index >= candidates.length) return { ok: false, error: `[bad-index] index ${index} is outside 0..${candidates.length - 1}` };
    }
    return finish(candidates[index === undefined ? 0 : index], false);
  };

  // ---------------------------------------------------------------------
  // Actions inside the page
  // ---------------------------------------------------------------------

  const focusEl = (el: Element): void => {
    if (el instanceof HTMLElement || el instanceof SVGElement) el.focus();
  };

  const bringTargetIntoView = (el: Element): void => {
    try {
      if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "nearest" });
      let view = el.ownerDocument !== null ? el.ownerDocument.defaultView : null;
      let guard = 0;
      while (view !== null && view !== win && guard < 8) {
        const frame = view.frameElement;
        if (frame === null || frame === undefined) break;
        if (typeof frame.scrollIntoView === "function") frame.scrollIntoView({ block: "center" });
        view = frame.ownerDocument !== null ? frame.ownerDocument.defaultView : null;
        guard += 1;
      }
    } catch {
      /* ignore */
    }
  };

  const focusElement = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] focus needs a selector" };
    const el = resolveAny(selector);
    if (el === null) return { ok: false, error: `[no-match] selector not found: ${selector}` };
    bringTargetIntoView(el);
    focusEl(el);
    return { ok: true, url: win.location.href, title: doc.title, tag: tagOf(el) };
  };

  const selectAll = () => {
    const el = activeElement();
    if (el === null || el === doc.body || el === doc.documentElement) return { ok: true, selected: false };
    const tag = tagOf(el);
    if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && typeof el.select === "function") {
      el.select();
      return { ok: true, selected: true, active: tag };
    }
    if (el instanceof HTMLElement && el.isContentEditable) {
      (el.ownerDocument || doc).execCommand("selectAll", false);
      return { ok: true, selected: true, active: "contenteditable" };
    }
    return { ok: true, selected: false, active: tag };
  };

  const clearElement = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] clear needs a selector" };
    const el = resolveAny(selector);
    if (el === null) return { ok: false, error: `[no-match] selector not found: ${selector}` };
    focusEl(el);
    const elementDoc = el.ownerDocument || doc;
    if (el instanceof HTMLElement && el.isContentEditable) {
      elementDoc.execCommand("selectAll", false);
      elementDoc.execCommand("delete", false);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      if (descriptor !== undefined && typeof descriptor.set === "function") descriptor.set.call(el, "");
      else el.value = "";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      return { ok: false, error: "[bad-target] clear needs an editable field" };
    }
    return { ok: true, url: win.location.href, title: doc.title, tag: tagOf(el) };
  };

  const focusAndType = (arg: unknown) => {
    const options = asRecord(arg);
    let el: Element | null = null;
    if (typeof options.selector === "string" && options.selector !== "") {
      el = resolveAny(options.selector);
      if (el === null) return { ok: false, error: `selector not found: ${options.selector}` };
    } else {
      el = activeElement();
      if (el === null || el === doc.body || el === doc.documentElement) {
        return { ok: false, error: "no field is focused; pass a selector" };
      }
    }
    bringTargetIntoView(el);
    focusEl(el);
    const text = String(options.text === undefined || options.text === null ? "" : options.text);
    const clear = options.clear !== false;
    const elementDoc = el.ownerDocument || doc;
    const elementWin = (el.ownerDocument !== null ? el.ownerDocument.defaultView : null) ?? win;
    if (el instanceof HTMLElement && el.isContentEditable) {
      const selection = elementWin.getSelection();
      if (selection !== null) {
        const range = elementDoc.createRange();
        range.selectNodeContents(el);
        if (!clear) range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        if (clear) elementDoc.execCommand("delete", false);
      }
      elementDoc.execCommand("insertText", false, text);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
      const next = (clear ? "" : String(el.value ?? "")) + text;
      if (descriptor !== undefined && typeof descriptor.set === "function") descriptor.set.call(el, next);
      else el.value = next;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      return { ok: false, error: "[bad-target] the target is not an editable field" };
    }
    const rawValue = field(el, "value");
    return {
      ok: true,
      tag: tagOf(el),
      valueLength: String(rawValue === undefined ? el.textContent ?? "" : rawValue).length,
      url: win.location.href,
      title: doc.title,
    };
  };

  const selectOption = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] selectOption needs a selector" };
    const el = resolveAny(selector);
    if (el === null) return { ok: false, error: `[no-match] selector not found: ${selector}` };
    if (!(el instanceof HTMLSelectElement)) return { ok: false, error: "[bad-target] selectOption needs a <select> element" };
    const choices = Array.from(el.options);
    let chosen: HTMLOptionElement | null = null;
    if (typeof options.index === "number") chosen = choices[options.index] ?? null;
    else if (typeof options.value === "string") chosen = choices.find((option) => option.value === options.value) ?? null;
    else if (typeof options.label === "string") {
      const needle = options.label.trim().toLowerCase();
      chosen = choices.find((option) => String(option.textContent || "").trim().toLowerCase() === needle) ?? null;
      if (chosen === null) chosen = choices.find((option) => String(option.textContent || "").toLowerCase().includes(needle)) ?? null;
    }
    if (chosen === null) return { ok: false, error: `[no-match] no option matched in ${selector}` };
    el.value = chosen.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, url: win.location.href, title: doc.title, value: chosen.value, label: String(chosen.textContent || "").trim().slice(0, 160) };
  };

  const setChecked = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] check/uncheck needs a selector" };
    const el = resolveAny(selector);
    if (el === null) return { ok: false, error: `[no-match] selector not found: ${selector}` };
    const checkedValue = field(el, "checked");
    if (checkedValue === undefined) return { ok: false, error: "[bad-target] the target is not a checkbox or radio" };
    const next = options.checked === true;
    const current = checkedValue === true;
    if (current !== next) {
      if (el instanceof HTMLInputElement) el.click();
      else {
        Reflect.set(el, "checked", next);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    const after = field(el, "checked") === true;
    if (after !== next) {
      return { ok: false, error: "[unfulfilled] the target did not reach the requested checked state (a selected radio cannot be unchecked; pick another radio)" };
    }
    return { ok: true, url: win.location.href, title: doc.title, checked: after, tag: tagOf(el) };
  };

  const scroll = (arg: unknown) => {
    const options = asRecord(arg);
    if (typeof options.selector === "string" && options.selector !== "") {
      const el = resolveAny(options.selector);
      if (el === null) return { ok: false, error: `selector not found: ${options.selector}` };
      bringTargetIntoView(el);
    } else {
      win.scrollBy({ left: Number(options.dx) || 0, top: Number(options.dy) || 0, behavior: "auto" });
    }
    return {
      ok: true,
      url: win.location.href,
      title: doc.title,
      scrollX: Math.round(win.scrollX),
      scrollY: Math.round(win.scrollY),
      scrollHeight: doc.documentElement.scrollHeight,
      viewportHeight: win.innerHeight,
    };
  };

  // ---------------------------------------------------------------------
  // Waits
  // ---------------------------------------------------------------------

  const wait = (arg: unknown) => {
    const options = asRecord(arg);
    const timeout = typeof options.timeoutMs === "number" ? Math.min(Math.max(options.timeoutMs, 100), 15000) : 5000;
    const started = performance.now();
    const selector = typeof options.selector === "string" ? options.selector : "";
    const contains = typeof options.contains === "string" ? options.contains.toLowerCase() : "";
    return new Promise((resolve) => {
      const check = () => {
        const elapsed = Math.round(performance.now() - started);
        if (selector !== "") {
          let found: Element | null = null;
          try {
            found = query(selector);
          } catch (error) {
            resolve({ ok: false, error: `invalid selector: ${error instanceof Error ? error.message : String(error)}` });
            return;
          }
          if (found !== null) {
            bringTargetIntoView(found);
            resolve({ ok: true, matched: true, waitedMs: elapsed, selector, url: win.location.href, title: doc.title });
            return;
          }
        } else if (contains !== "") {
          const body = doc.body;
          const text = body === null ? "" : innerTextOf(body).toLowerCase();
          let hit = text.includes(contains);
          if (!hit) {
            walkRoots((root) => {
              const target = root instanceof Document && root.body !== null ? root.body : root;
              if (flatText(target).toLowerCase().includes(contains)) {
                hit = true;
                return true;
              }
              return false;
            }, false);
          }
          if (hit) {
            resolve({ ok: true, matched: true, waitedMs: elapsed, url: win.location.href, title: doc.title });
            return;
          }
        } else {
          resolve({ ok: false, error: "wait needs a selector or contains text" });
          return;
        }
        if (performance.now() - started >= timeout) {
          resolve({ ok: true, matched: false, waitedMs: elapsed, url: win.location.href, title: doc.title });
          return;
        }
        setTimeout(check, 120);
      };
      check();
    });
  };

  const waitForSelector = (arg: unknown) => {
    const options = asRecord(arg);
    const selector = typeof options.selector === "string" ? options.selector : "";
    if (selector === "") return { ok: false, error: "[bad-target] waitForSelector needs a selector" };
    const wanted = typeof options.state === "string" ? options.state : "visible";
    const timeout = typeof options.timeoutMs === "number" ? Math.min(Math.max(options.timeoutMs, 100), 15000) : 5000;
    const started = performance.now();
    const satisfied = (): { done?: boolean; error?: string } => {
      let found: Element | null = null;
      try {
        found = query(selector);
      } catch (error) {
        return { error: `[bad-selector] ${error instanceof Error ? error.message : String(error)}` };
      }
      if (wanted === "attached") return { done: found !== null };
      if (wanted === "detached") return { done: found === null };
      if (wanted === "visible") return { done: visible(found) };
      if (wanted === "hidden") return { done: found === null || !visible(found) };
      return { error: `[bad-state] unknown selector state "${wanted}"` };
    };
    return new Promise((resolve) => {
      const check = () => {
        const result = satisfied();
        if (result.error !== undefined) {
          resolve({ ok: false, error: result.error });
          return;
        }
        const elapsed = Math.round(performance.now() - started);
        if (result.done === true) {
          resolve({ ok: true, matched: true, state: wanted, selector, waitedMs: elapsed, url: win.location.href, title: doc.title });
          return;
        }
        if (performance.now() - started >= timeout) {
          resolve({ ok: true, matched: false, state: wanted, selector, waitedMs: elapsed, url: win.location.href, title: doc.title });
          return;
        }
        setTimeout(check, 100);
      };
      check();
    });
  };

  const waitForLoadState = (arg: unknown) => {
    const options = asRecord(arg);
    const wantedState = typeof options.state === "string" ? options.state : "domcontentloaded";
    const timeout = typeof options.timeoutMs === "number" ? Math.min(Math.max(options.timeoutMs, 100), 15000) : 5000;
    const order: Record<string, number> = { loading: 0, interactive: 1, complete: 2 };
    const readyRank = order[doc.readyState] === undefined ? 0 : order[doc.readyState];
    const wanted = wantedState === "load" || wantedState === "complete" ? 2 : 1;
    const started = performance.now();
    return new Promise((resolve) => {
      const done = (matched: boolean) => {
        resolve({ ok: true, matched, state: wantedState, readyState: doc.readyState, waitedMs: Math.round(performance.now() - started), url: win.location.href, title: doc.title });
      };
      if (readyRank >= wanted) {
        done(true);
        return;
      }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        done((order[doc.readyState] ?? 0) >= wanted);
      };
      if (wanted === 2) {
        if (typeof win.addEventListener === "function") win.addEventListener("load", finish, { once: true });
      } else if (typeof doc.addEventListener === "function") {
        doc.addEventListener("DOMContentLoaded", finish, { once: true });
      }
      setTimeout(finish, timeout);
    });
  };

  const waitForURL = (arg: unknown) => {
    const options = asRecord(arg);
    const wanted = typeof options.url === "string" ? options.url : "";
    if (wanted === "") return { ok: false, error: "[bad-target] waitForURL needs url" };
    const match = typeof options.match === "string" ? options.match : "contains";
    const timeout = typeof options.timeoutMs === "number" ? Math.min(Math.max(options.timeoutMs, 100), 15000) : 5000;
    const started = performance.now();
    const hits = (): boolean => {
      const current = win.location.href;
      if (match === "exact") return current === wanted;
      if (match === "glob") {
        const pattern = "^" + wanted.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$";
        return new RegExp(pattern).test(current);
      }
      return current.includes(wanted);
    };
    return new Promise((resolve) => {
      const check = () => {
        const elapsed = Math.round(performance.now() - started);
        if (hits()) {
          resolve({ ok: true, matched: true, url: win.location.href, waitedMs: elapsed, title: doc.title });
          return;
        }
        if (performance.now() - started >= timeout) {
          resolve({ ok: true, matched: false, url: win.location.href, waitedMs: elapsed, title: doc.title });
          return;
        }
        setTimeout(check, 100);
      };
      check();
    });
  };

  const waitForNavigation = (arg: unknown) => {
    const options = asRecord(arg);
    const timeout = typeof options.timeoutMs === "number" ? Math.min(Math.max(options.timeoutMs, 100), 15000) : 5000;
    const started = performance.now();
    const startURL = win.location.href;
    return new Promise((resolve) => {
      const check = () => {
        const elapsed = Math.round(performance.now() - started);
        const changed = win.location.href !== startURL;
        if (changed && doc.readyState !== "loading") {
          resolve({ ok: true, matched: true, url: win.location.href, title: doc.title, waitedMs: elapsed, readyState: doc.readyState });
          return;
        }
        if (performance.now() - started >= timeout) {
          resolve({ ok: true, matched: changed, url: win.location.href, title: doc.title, waitedMs: elapsed, readyState: doc.readyState });
          return;
        }
        setTimeout(check, 100);
      };
      check();
    });
  };

  // ---------------------------------------------------------------------
  // Observation and dialogs
  // ---------------------------------------------------------------------

  const observeStart = (observationId: unknown) => {
    if (state.observation !== null && state.observation.observer !== null) {
      try {
        state.observation.observer.disconnect();
      } catch {
        /* ignore */
      }
    }
    const observation = {
      observationId: String(observationId),
      url: win.location.href,
      title: doc.title,
      scrollX: Math.round(win.scrollX),
      scrollY: Math.round(win.scrollY),
      mutations: { added: 0, removed: 0, attributes: 0, characterData: 0 },
      observer: null as MutationObserver | null,
      dialogs: dialogState.seq,
    };
    if (typeof MutationObserver === "function" && doc.documentElement !== null) {
      try {
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.type === "childList") {
              observation.mutations.added += record.addedNodes.length;
              observation.mutations.removed += record.removedNodes.length;
            } else if (record.type === "attributes") observation.mutations.attributes += 1;
            else if (record.type === "characterData") observation.mutations.characterData += 1;
          }
        });
        observer.observe(doc.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
        observation.observer = observer;
      } catch {
        observation.observer = null;
      }
    }
    state.observation = observation;
    return { ok: true };
  };

  const observeFinish = (observationId: unknown) => {
    const observation = state.observation;
    if (observation === null || observation.observationId !== String(observationId)) return { ok: true, available: false };
    if (observation.observer !== null) {
      try {
        observation.observer.disconnect();
      } catch {
        /* ignore */
      }
    }
    state.observation = null;
    const mutations = observation.mutations;
    const urlChanged = win.location.href !== observation.url;
    const titleChanged = doc.title !== observation.title;
    const scrollChanged = Math.round(win.scrollX) !== observation.scrollX || Math.round(win.scrollY) !== observation.scrollY;
    const focused = activeElement();
    let focus: { tag: string; label?: string } | null = null;
    if (focused !== null && focused !== doc.body && focused !== doc.documentElement) {
      focus = { tag: tagOf(focused) };
      const label = focused.getAttribute("aria-label") || focused.getAttribute("placeholder") || "";
      if (label !== "") focus.label = String(label).slice(0, 80);
    }
    const dialogs = dialogState.entries.filter((entry) => entry.seq > observation.dialogs);
    const changed = urlChanged || titleChanged || scrollChanged
      || mutations.added > 0 || mutations.removed > 0 || mutations.attributes > 0 || mutations.characterData > 0
      || dialogs.length > 0;
    const result: Record<string, unknown> = {
      ok: true,
      available: true,
      url: win.location.href,
      title: doc.title,
      urlChanged,
      titleChanged,
      scrollChanged,
      mutations,
      focus,
      dialogs,
      changed,
      readyState: doc.readyState,
    };
    if (observation.observer === null) {
      result.partial = true;
      result.missing = ["mutations"];
    }
    return result;
  };

  const dialogs = (arg: unknown) => {
    const options = asRecord(arg);
    if (typeof options.policy === "string" && ["dismiss", "accept", "answer"].includes(options.policy)) dialogState.policy = options.policy;
    if (typeof options.text === "string") dialogState.text = options.text;
    if (options.clear === true) dialogState.entries = [];
    return {
      ok: true,
      policy: dialogState.policy,
      text: dialogState.text,
      entries: dialogState.entries.slice(-20),
      count: dialogState.entries.length,
    };
  };

  const api = {
    version: 1,
    pageInfo,
    readText,
    readHtml,
    readInteractive,
    readElement,
    snapshot,
    resolveTarget,
    observeStart,
    observeFinish,
    dialogs,
    focusElement,
    selectAll,
    clearElement,
    focusAndType,
    selectOption,
    setChecked,
    scroll,
    wait,
    waitForSelector,
    waitForLoadState,
    waitForURL,
    waitForNavigation,
  };
  host.__piWebBrowser = api;
}

