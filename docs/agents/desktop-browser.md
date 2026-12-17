# Desktop sidebar browser (fork-only)

Right-panel browser tabs: a shared live page the person can drive by hand and
the agent can drive with `sidebar_browser` and `sidebar_page`. The browser
carrier is chosen once per page load:

- **Electron wrapper** (`desktop/`): a native `<webview>` guest. Manual
  toolbar control, history, zoom, viewport sizing, dialog recording, screenshots
  and all page actions.
- **Plain Web** (`desktop-detected === false`): a sandboxed cross-origin
  `<iframe>` with `sandbox="allow-scripts allow-forms allow-same-origin"`.
  Manual browsing, tab management, open/navigate/reload and URL updates work;
  page content control, back/forward, zoom and viewport throw `[unsupported]`.

## Architecture

- **URL parsing** — `lib/browser-url.ts`: `parseBrowserAddress(input, appOrigin)`
  validates length (`MAX_BROWSER_URL_LENGTH`), scheme (HTTP(S) only), rejects
  credentials and the Pi Web application origin; scheme-less input becomes
  HTTPS (except `host:port`, treated as a host and port). `browserHostname` /
  `browserTitleForUrl` give labels.
- **Shared protocol** — `lib/browser-protocol.ts`: action enums, carriers,
  command fields, batch steps, results, poll query, runtime facts, handle and
  page context interfaces, `BROWSER_PAGE_HELP`, and the boundary parsers
  `parseBrowserPollQuery`, `parseBrowserResultBody`, `parseBrowserPollResponse`.
  Commands carry `tool: "browser" | "page"` because the two tools share action
  names such as `focus`; the page-side dispatcher uses it to choose tab focus
  or element focus. Limits live here: `MAX_BROWSER_BATCH_STEPS = 25`,
  `MAX_EVAL_CHARS = 100_000`, `MAX_SCREENSHOT_BASE64 = 8_000_000`.
- **Tab state** — `lib/browser-tab-state.ts`: `BrowserTabRecord` (`id` is
  `browser:<32 hex>`, plus `sessionId`, `workspace`, URL/title/loading facts,
  zoom, frame, mark), pure `applyBrowserTabPatch`, label fallback and
  `closeBrowserTabsForSession`. Marks (`deliverable` | `handoff`) live on the
  record, not in a subset store.
- **Long-poll bridge** — `lib/browser-bridge.ts`: the process-wide `BrowserBridge`
  keeps one parked poll per client id, replaces an older poll when the same
  client polls again, delivers commands preferentially to a waiter matching
  `command.sessionId`, queues when no waiter is parked, settles pending calls
  from the result route, clears stale clients after 120 s, waits 5 s for a
  waiter on dispatch, and defaults to a 30 s result timeout (330 s for batch).
  Cues and queued commands are removed on timeout/abort. Routes:
  `app/api/browser/poll/route.ts` (GET, thin) and
  `app/api/browser/result/route.ts` (POST, JSON, bounded body, thin); both use
  `getBrowserBridge()` and `isApiRequestAllowed`.
- **Client hook** — `hooks/useBrowserSidebar.ts`: owns `tabs` with a ref mirror,
  mounted guest handles and dialog policies; exposes `openTab`, `closeTab`,
  `closeTabsForSession`, `updateTab`, `registerHandle`. It keeps an always-on
  poll/result loop with backoff (400 ms growing to 5 s) and `AbortController`
  cleanup, executes commands sequentially, validates the mounted session for
  visibility/layout actions (`open`, `focus`, `close`, `show`, `hide`,
  `finalize`), allows navigation/reload/page actions on hidden tabs with an
  offscreen note, and rejects page-control actions in the Web iframe carrier.
- **Panel** — `components/BrowserPanel.tsx`: lazy-loaded from `AppShell`.
  Electron path acquires a lease, creates the detached
  `<webview data-pi-web-browser-frame="webview" name=lease partition=partition
  allowpopups src="about:blank#lease">`, attaches event listeners before append,
  loads the tab URL at `dom-ready` (`loadURL`, clear history after the first
  document), subscribes main-approved popup URLs to `onOpenRequested`, and
  releases the lease on unmount/reload. Web path renders the controlled
  sandboxed iframe and bumps a frame epoch for reload/same-URL navigation. The
  toolbar parses addresses with the application origin and shows localized
  errors; all browser tabs stay mounted (hidden when inactive) for keep-alive.
- **Page runtime** — `lib/browser-page-runtime.ts`: MIT-attributed adaptation
  of DSH's guest runtime, installed as `globalThis.__piWebBrowser` (version 1)
  by serializing `installBrowserRuntime.toString()`. It provides bounded
  visible/interactive/text/HTML/attrs/state/box reads, generation-scoped `eN`
  refs, deep open-shadow/same-origin-iframe traversal, `[shadow]`, `[frame]`,
  `[offscreen]` markers, viewport/scroll/dpr header, target resolution by ref,
  selector, case-insensitive `contains` or coordinates, dialog interception
  with dismiss/accept/answer policies, mutation observation, and wait/fill/
  keyboard/select/check helpers.
- **Native page actions** — `lib/browser-page-actions.ts`: MIT-attributed
  adaptation of DSH's native executor: guest readiness/runtime installation,
  snapshot, reads, native click/dblclick/right click/hover/focus/clear/type/
  press/select/check/scroll, navigation waits, eval (last resort, bounded),
  screenshot (clip/fullPage, temp layout restored, downsample to fit base64
  limit, requires mounted+expanded+active or `[offscreen]`), dialog policy,
  and sequential batch (no nesting/screenshots, 25 steps, 300 s budget). Drag,
  upload and download are intentionally not exposed.
- **Extension** — `lib/browser-extension.ts`: hidden inline extension
  registering `sidebar_browser` and `sidebar_page` with TypeBox schemas and
  strict boundary validation. `help` is answered locally; everything else is
  dispatched through `getBrowserBridge()` with `ctx.sessionManager.getSessionId()`.
  Renders readable bridge/tab/page text and returns screenshots as a text block
  plus a validated PNG image block. Wired into the normal/side
  `extensionFactories` branch in `lib/rpc-manager.ts` (not Chat only or
  subagents); side chats keep the parent's tool head for request-prefix parity,
  while their tool policy extension blocks calls outside the side allow-list.
  Both names are in `SESSION_TOOL_NAMES` in `lib/agent-session-wrapper.ts`.
- **Desktop wrapper** — `desktop/package.json`, `desktop/preload.cjs`,
  `desktop/main.cjs`, `desktop/README.md`: preload exposes
  `window.piWebDesktop` protocol version 1 (`browser.acquire(workspace)`,
  `release(lease)`, `onOpenRequested(lease, listener)`). Main validates
  `event.sender`/main frame, caps leases (64), derives in-memory
  `pi-web-browser-<sha256(workspace)>` partitions, denies permissions and
  downloads, sets `will-attach-webview` options (`nodeIntegration: false`,
  `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, no preload/
  plugins/nested webviews, forced partition), validates the lease from
  `params.src` hash or `params.name`, denies non-HTTP(S) guest navigation
  (bootstrap `about:blank` allowed), routes popups through
  `pi-web-browser:open-requested`, and releases leases on guest destroy,
  window close and main-frame reload/navigation. The app window itself starts
  at `--url` / `PI_WEB_URL` (default `http://127.0.0.1:30141`), stays on the
  app origin, and opens external links in the system browser.
- **UI wiring** — `components/AppShell.tsx` uses the hook, adds browser tabs to
  `panelTabs` with `kind: "browser"`, mounts every browser tab hidden, handles
  close/replacement and session deletion, and opens blank tabs from the sidebar.
  `components/TabBar.tsx` knows the browser kind and globe icon;
  `components/SessionSidebar.tsx` adds a browser key with `onOpenBrowser`;
  `components/SidebarIcons.tsx` adds `GlobeIcon`; `app/browser-panel.css` holds
  the compact mobile-safe toolbar and content styles; `app/layout.tsx` imports
  it. Browser strings live in all five locale packs under `browser.*`.

## Rules and traps

- Browser URLs never target the Pi Web application origin; `parseBrowserAddress`
  rejects it on both the toolbar and command paths.
- `open`, `show`, `hide`, `focus`, `close` and `finalize` require the calling
  conversation to be the one on screen. Navigation/reload/page actions work on
  hidden tabs and carry a view note; screenshots require the tab visible
  (`mounted && expanded && active`).
- The Web iframe carrier never attempts page content control; page actions
  return a message pointing to the Electron wrapper. Tab management and
  navigation still work so the agent can drive the iframe's URL.
- Page content is untrusted; snapshot/read are the source of truth and eval is a
  last resort. Renderers label observations and view flags on every result.
- The Electron wrapper was smoke-tested live with Electron 45.8.0 under Xvfb:
  lease attach, navigation/history, popup tab forwarding, snapshot/read/input
  actions, dialogs, zoom/viewport, screenshots and lease release on tab close
  and app reload all ran against a real `<webview>` guest. Plain Web was tested
  separately for the sandboxed iframe carrier and tab/navigation commands.
- Tests: `lib/browser-url.test.mjs`, `lib/browser-protocol.test.mjs`,
  `lib/browser-bridge.test.mjs`, `lib/browser-extension.test.mjs`,
  `lib/browser-tab-state.test.mjs`.
