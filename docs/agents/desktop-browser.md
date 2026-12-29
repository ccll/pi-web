# Desktop sidebar browser (fork-only)

Right-panel browser tabs: a shared live page the person can drive by hand and
the agent can drive with `sidebar_browser` and `sidebar_page`. The browser
carrier is resolved once per page load (`resolveBrowserCarrier`):

- **Electron wrapper** (`desktop/`): a native `<webview>` guest. Manual
  toolbar control, history, zoom, viewport sizing, dialog recording, screenshots
  and all page actions.
- **CDP stream** (plain Web with a Chrome/Chromium binary on the server): the
  Pi Web server launches one headless Chrome and drives one page target per
  sidebar tab over CDP. The browser panel draws that page as a live JPEG
  screencast on a canvas, and manual mouse, wheel, keyboard and IME input are
  forwarded to the same page the agent drives. Raw iframe framing rules
  (`X-Frame-Options`, CSP `frame-ancestors`) do not apply, because the page is
  a real top-level browser page. Back/forward, viewport sizing, snapshots,
  reads, input, dialogs and screenshots all work; zoom is not implemented yet.
  The browser profile persists on the server (`PI_WEB_BROWSER_PROFILE_DIR`,
  default `~/.pi-web-browser`).
- **Web iframe** (plain Web when no Chrome binary is found, or
  `PI_WEB_BROWSER_CDP=off`): a sandboxed cross-origin `<iframe>` with
  `sandbox="allow-scripts allow-forms allow-same-origin"`. Manual browsing, tab
  management, open/navigate/reload and URL updates work; page content control,
  back/forward, zoom and viewport throw `[unsupported]`. When Pi Web itself is
  opened from a non-loopback origin, an HTTP(S) loopback target (`localhost`,
  `127.0.0.0/8`, `::1`, `0.0.0.0`) is instead loaded through the server's
  token-scoped dev preview proxy inside an opaque-origin sandbox
  (`sandbox="allow-scripts allow-forms allow-modals"`); relative and
  root-relative URLs, fetch/XHR/EventSource, DOM URL properties and HMR
  WebSockets are mapped into the proxy prefix at runtime.

## Architecture

- **CDP browser host** — `lib/browser-cdp-connection.ts`,
  `lib/browser-cdp-page.ts`, `lib/browser-cdp-service.ts`,
  `lib/browser-cdp-protocol.ts`, `lib/browser-cdp-input.ts`,
  `lib/browser-cursor.ts`, client `lib/browser-cdp-client.ts`,
  `lib/browser-cdp-controller.ts`. The connection
  finds Chrome (`PI_WEB_BROWSER_CHROME`, then platform paths/PATH), launches it
  once (`--headless=new --remote-debugging-port=0`,
  `--disable-blink-features=AutomationControlled`, persistent user-data-dir,
  `--no-sandbox` only for root or `PI_WEB_BROWSER_NO_SANDBOX=1`), and
  multiplexes page targets over one browser WebSocket. With
  `PI_WEB_BROWSER_HEADFUL=1` (and a desktop `DISPLAY`, e.g. `:0` on this
  server, plus GDM `XAUTHORITY` when unset) the host launches a real GUI Chrome
  instead: no `--headless=new`, `--no-startup-window --keep-alive-for-test`,
  background-throttling/occlusion switches, and software compositing by
  default. On this server the GPU/Vulkan flags (`--enable-gpu
  --ignore-gpu-blocklist` plus `--use-gl=angle --use-angle=vulkan
  --enable-features=Vulkan` when `/dev/nvidiactl` and the NVIDIA Vulkan ICD
  exist) cut the headful screencast to about 21 fps and made CDP input take
  about 45 ms per event (about 40 fps / 16 ms without them), so they are
  opt-in with `PI_WEB_BROWSER_GPU=on` (generic GPU) or
  `PI_WEB_BROWSER_GPU=vulkan` (adds the NVIDIA Vulkan flags). Headful pages
  keep Chrome's real UA/UA-CH, so no
  `Emulation.setUserAgentOverride` or identity probe is applied. The
  AutomationControlled switch makes `navigator.webdriver` false. Before each
  page's first navigation, `CdpPage` overrides its identity with
  `Emulation.setUserAgentOverride`: the UA replaces `HeadlessChrome/` with
  `Chrome/`, and the UA-CH metadata (`brands`, `fullVersionList`, `platform`,
  `platformVersion`, `architecture`, `bitness`, `wow64`, `fullVersion`) is
  probed once at connection start from Chrome's own secure `chrome://version`
  context in a temporary target, so the client hints stay consistent instead
  of becoming empty. `CdpPage` keeps one
  target's URL/title/loading/history/viewport/error and implements the
  Electron-`<webview>`-shaped surface (`executeJavaScript`, `sendInputEvent`,
  `capturePage`, navigation events) that `lib/browser-page-actions.ts` already
  uses, so snapshots, reads, input, waits, dialogs and screenshots reuse the
  page runtime and action layer; `captureScreenshot` awaits image resize and
  restores a temporary full-page viewport after capture. CDP clip coordinates
  are document coordinates, so the adapter adds the page scroll offset to the
  viewport-relative `capturePage(rect)` rect; `resize` re-captures with a clip
  scale. The app origin derived from the API request is blocked in every page
  through `Network.setBlockedURLs`, and server-side navigation validation runs
  `parseBrowserAddress` with that origin. Pages are keyed by the client's
  `browser:<id>` tab id, are swept after 10 idle minutes with no viewer (max 32
  pages), and downloads are denied; popups are closed and reported as
  `{type:"popup"}` so the panel opens them as a new sidebar tab. Manager state
  lives on a `globalThis` symbol so dev HMR keeps one Chrome process.
- **Headful GUI mode** — each sidebar tab is its own real Chrome window
  (`Target.createTarget({newWindow: true})`). `CdpPage` measures
  `outerWidth - innerWidth` / `outerHeight - innerHeight` per window and uses
  `Browser.setWindowBounds` to make the real window's inner viewport match the
  sidebar container (agent `viewport` resizes the window; `reset` restores the
  layout size). It does not call `Emulation.setFocusEmulationEnabled` in GUI
  mode; it applies `Emulation.setDeviceMetricsOverride` only to render the page
  at the client's device pixel ratio (see the CDP routes entry), pinning
  `innerWidth`/`innerHeight` to the layout size. `windowMetrics` then derives
  the real inner size from `outerWidth`/`outerHeight` minus the window chrome
  delta so `Page.frameResized` plus navigation/load events still report manual
  window resizes. Chrome restores stale metrics on
  `Emulation.clearDeviceMetricsOverride` in GUI mode, so once emulation is used
  the page stays emulated at scale 1 instead of clearing it. Full-page
  screenshots use `captureBeyondViewport` with the style clip instead of
  emulating a taller viewport. The first viewer
  subscription calls `Target.activateTarget` to raise that window, and
  `--disable-backgrounding-occluded-windows` / `--disable-renderer-backgrounding`
  / `--disable-background-timer-throttling` keep unfocused windows painting and
  streaming. `BrowserPanel` fits the frame into the panel with
  `fitRemoteCanvas` (letterboxing when a real window is clamped or resized) and
  maps pointer coordinates through the fitted canvas box and reported viewport.
  On this server the systemd drop-in sets `PI_WEB_BROWSER_HEADFUL=1`,
  `DISPLAY=:0`, `XAUTHORITY=/run/user/1000/gdm/Xauthority`; the GNOME desktop
  is on `:0` (VNC/NoVNC on 5900/6080). GUI Chrome is still a Linux Chrome on
  the server (1920×1080, 32 cores, server IP), not the user's laptop identity;
  Vulkan rendering is available only with the GPU opt-in above. A locked
  desktop hides the window for manual desktop takeover while the sidebar
  stream and CDP control keep working.
- **CDP routes** — `app/api/browser/cdp/route.ts`: GET returns
  `{available, browser?, reason?}` without launching Chrome; POST validates one
  strict `CdpRequest` (ensure/release/navigate/reload/back/forward/zoom/
  viewport/layout/facts/pageInfo/pageAction/input) and executes it. Stream:
  `app/api/browser/cdp/stream/route.ts` (GET `?tabId=`) returns NDJSON
  `frame` (JPEG base64 + metadata), `state` (facts/viewport/error), `popup` and
  `error` messages; a viewer starts `Page.startScreencast` (quality 80,
  `maxWidth`/`maxHeight` from the viewport up to 4096 px) plus one initial
  screenshot frame, and the last viewer leaving stops it. `CdpPage` runs every
  `Page.captureScreenshot` and `Emulation.setDeviceMetricsOverride` through one
  serial queue: Chrome restores the metrics captured when a screenshot started
  once it finishes, which otherwise wipes an override issued while a screenshot
  is in flight (for example the initial frame racing the first layout change).
  The identity probe's temporary target and unmanaged page targets are closed
  and awaited before a page target is created; Chrome refuses
  emulation/screencast on a page created while another tab still closes
  ("not attached to an active page"). The screencast
  restarts after a debounced viewport change while a viewer is attached:
  Chrome fixes the frame cap per call and only scales frames down, so a panel
  resized or maximized mid-stream otherwise stays capped at its old width and
  the canvas stretches blurry frames. The stream conflates frames to the
  newest one while backpressured (and coalesces consecutive `state` messages),
  so a slow client does not receive a queue of stale screenshots. Chrome's
  screencast frames always stay at CSS-pixel resolution (the call ignores
  `deviceScaleFactor`), so the panel sends the client's `devicePixelRatio` with
  `ensure` and `layout` (bounded 1–4). `CdpPage` renders the page at that
  device scale factor (capped so a frame stays within 4096 px on each side) and,
  above 1, uses each screencast frame only as a repaint signal: it captures the
  streamed JPEG with `Page.captureScreenshot` at the device resolution, keeping
  up to two captures in flight and sending the newest frame. Identical
  screencast JPEGs (including the frame Chrome emits for our own capture) are
  ignored so a static page does not capture in a loop; identical scaled frames
  are not resent. Screenshot sizes and `resize` scale account for the device
  scale factor. `BrowserPanel` reports the ratio on the initial `ensure`,
  debounced `layout` updates and window `resize` events (browser zoom and
  moving to another display). Both routes sit behind `isApiRequestAllowed`.
- **CDP client** — `lib/browser-cdp-controller.ts` is the tab's
  `BrowserTabHandle` on the client: it caches facts from stream `state` and
  command responses, forwards `loadUrl`/`reload`/`goBack`/`goForward`/
  `setViewport`/`executePageAction` to the command route, serializes manual input
  POSTs with consecutive mouse moves coalesced to the newest position, and
  debounces container-size `layout` updates. `BrowserPanel` resolves the carrier
  asynchronously, mounts a canvas plus an invisible textarea for IME/paste,
  draws frames (latest pending frame wins), maps pointer coordinates through
  the server-reported CSS viewport, forwards mouse down/up/move/click and wheel
  from canvas/window listeners with the pressed button on drag moves (so
  scrollbar and text-selection dragging work), keyboard presses (printable keys
  carry `text`, `Ctrl/Cmd+V` lets the textarea paste event insert text) and
  composition end as `Input.insertText`, and streams only while `active &&
  document.visibilityState === "visible"`. The input command returns the page
  cursor at the pointer (`lib/browser-cursor.ts` probes computed style through
  shadow roots and same-origin iframes, sanitizes custom cursor URLs away, and
  maps `auto` over selectable text to `text`), and the panel sets the canvas
  cursor from it.
  `useBrowserSidebar` resolves the carrier once (`resolveBrowserCarrier`, cached
  GET probe), enables page actions/back/forward/viewport on both native
  carriers, updates the dialog policy from a `dialog` action result, and reports
  `carrier=cdp-stream` with native page control in `sidebar_browser status`.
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
  client polls again, and delivers commands preferentially to a waiter that
  owns `command.sessionId` (its parked poll lists the sessions whose browser
  tabs that page holds as `ownedSessionId`), then to a waiter showing that
  session, then to any waiter. It queues when no waiter is parked, settles
  pending calls from the result route, clears stale clients after 120 s, waits
  5 s for a waiter on dispatch, and defaults to a 30 s result timeout (330 s for
  batch). Cues and queued commands are removed on timeout/abort. Routes:
  `app/api/browser/poll/route.ts` (GET, thin) and
  `app/api/browser/result/route.ts` (POST, JSON, bounded body, thin); both use
  `getBrowserBridge()` and `isApiRequestAllowed`.
- **Client hook** — `hooks/useBrowserSidebar.ts`: owns `tabs` with a ref mirror,
  mounted guest handles, dialog policies and each session's active browser tab;
  exposes `openTab`, `closeTab`, `closeTabsForSession`, `updateTab`,
  `registerHandle`. The host API is session-scoped (`openPanel`, `hidePanel`,
  `isPanelOpen`, `getActiveTabId`, `closeTabFromHost`): the selected session's
  panel state is live, another session's is saved in the shell without
  touching the visible panel. Tabs and panel actions are never gated on the
  calling session being on screen; hidden sessions keep getting operations and
  an offscreen note, and screenshots run on their own page. It keeps an
  always-on poll/result loop with backoff (400 ms growing to 5 s) and
  `AbortController` cleanup, re-polls when the selected session or owned
  sessions change, runs commands concurrently across sessions while
  serializing one session's commands (`lib/browser-session-queue.ts`), and
  rejects page-control actions in the Web iframe carrier.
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
  limit), dialog policy, and sequential batch (no nesting/screenshots, 25
  steps, 300 s budget). Drag, upload and download are intentionally not
  exposed.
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
- **Chat links** — `lib/external-links.ts`, `components/OpenExternalLinkContext.ts`:
  a plain primary click on an HTTP(S) link in chat Markdown (`MarkdownBody`)
  and ANSI OSC 8 hyperlinks (`AnsiText`) opens it in the active conversation's
  sidebar browser tab (`AppShell.handleOpenBrowserLink`, returning false lets
  native handling run). Modified clicks and the middle button keep the
  anchor's `target="_blank"` browser/Electron new-tab behavior; non-HTTP(S)
  links and document-reader/file-preview links are untouched. `AppShell`
  supplies the handler under `OpenExternalLinkContext` around `ChatWindow` and
  `SessionChatPanel`.
- **Remote dev preview proxy** — `lib/browser-proxy-shared.ts` (`needsBrowserProxy`,
  `browserProxyUrl`, `browserProxyOriginalUrl`, `BROWSER_PROXY_ROOT_SEGMENT`),
  `lib/browser-proxy-client.ts` (`resolveBrowserFrameUrl`, cached token base
  per target origin), `lib/browser-proxy-server.ts` and
  `lib/browser-proxy-rewrite.ts`. `POST /api/browser/proxy-target`
  (`app/api/browser/proxy-target/route.ts`) is behind the normal API auth/CSRF
  boundary, accepts one HTTP(S) origin with no credentials, allows only
  loopback/private/link-local IPs, `.local` and bare local hostnames, rejects
  the Pi Web origin and its own server port, and mints/reuses a random token
  (8 h sliding TTL, max 128 origins). `app/browser-proxy/[token]/[[...path]]/route.ts`
  forwards all HTTP methods through `handleBrowserProxyRequest`, strips
  cookies/authorization, hop-by-hop headers, `Set-Cookie`, CSP and frame
  headers, sets `Access-Control-Allow-Origin: *`, `Cache-Control: no-store`
  and `Referrer-Policy: no-referrer`, answers CORS preflight, rewrites
  same-target `Location` headers, and rewrites HTML/CSS/JS responses up to
  `MAX_BROWSER_PROXY_REWRITE_BYTES` (8 MB; larger/streamed bodies such as SSE
  or media pass through). A trailing-slash target path gets a
  `__pi_web_proxy_root__` marker segment so relative URLs stay under the prefix
  while Next's trailing-slash redirect never strips the document's base path.
  `lib/browser-proxy-rewrite.ts` injects the storage polyfill and a serialized
  runtime (`installBrowserProxyRuntime`) that maps same-origin and target-origin
  URLs for fetch/XHR/EventSource/Worker/sendBeacon, `Element.setAttribute` and
  URL properties, CSS properties, WebSocket (relayed below), anchor clicks,
  history/title reporting, and parent `postMessage` popup/location messages;
  the proxy iframe reports its target title to the tab label, and popup links
  become new sidebar browser tabs.
- **HMR WebSocket relay** — `app/browser-proxy-ws/[token]/route.ts`
  (`handleBrowserProxyWsStream` / `handleBrowserProxyWsPost`): a GET NDJSON
  stream (`{t:"o",sid}` then text/binary messages) opens a Node WebSocket to
  the token's target origin, POSTs with `op=send`/`op=close` carry client
  frames; bounded to 64 connections and 4 MB messages. This relay is what lets
  Next's dev preview hydrate (Next dev waits on its HMR socket).
- **UI wiring** — `components/AppShell.tsx` uses the hook, adds the selected
  session's browser tabs to `panelTabs` with `kind: "browser"` (other sessions'
  tabs stay mounted hidden for their page state, and their strip order is kept),
  mounts every browser tab hidden, handles close/replacement and session
  deletion, opens blank tabs from the sidebar, and opens chat links in a browser
  tab. The right panel belongs to the session: its file tabs, git history tab,
  terminal tabs, subagent tabs, browser tabs, active tab and open state follow
  the selected session or fresh composer (`components/session-panel-state.ts`).
  Switching owners parks the whole workspace in page memory and restores the
  target's; a promoted fresh composer or an in-place fork rekeys the live
  workspace. Browser panel actions for a session that is not selected update
  that session's parked workspace entry instead of the live panel, so the
  visible panel and the shown session never change. A restored active tab that
  vanished falls back to the session's restored side tab, last browser tab,
  last file tab or last terminal, and closes the panel when nothing is left.
 `BrowserPanel` resolves the frame
  URL through `resolveBrowserFrameUrl` for Web and Electron carriers, keeps
  the tab record's opened address (not the proxy URL), and normalizes observed
  webview URLs/executePageAction snapshot URLs back to the original address
  for Electron. `desktop/main.cjs` blocks guest requests to the Pi Web origin
  outside `/browser-proxy/` and `/browser-proxy-ws/` so a proxied Electron
  guest cannot call the app's same-origin APIs.
  `components/TabBar.tsx` knows the browser kind and globe icon;
  `components/SessionSidebar.tsx` adds a browser key with `onOpenBrowser`;
  `components/SidebarIcons.tsx` adds `GlobeIcon`; `app/browser-panel.css` holds
  the compact mobile-safe toolbar and content styles; `app/layout.tsx` imports
  it. Browser strings live in all five locale packs under `browser.*`.

## Rules and traps

- Browser URLs never target the Pi Web application origin; `parseBrowserAddress`
  rejects it on both the toolbar and command paths.
- Every session owns its browser tabs, active browser tab and right-panel
  state (open/hidden, active tab). Tool actions (including `open`, `show`,
  `hide`, `focus`, `close`, `finalize` and screenshots) run for the calling
  session on its own hidden browser page while another session is on screen;
  the visible panel and the other session's state are untouched. Switching to
  a session restores its saved panel state and browser tabs. The panel strip
  never shows another session's browser tabs, and hiding the panel never closes
  or unloads its browser page.
- All sessions' CDP pages share the server Chrome process and persistent
  profile (`~/.pi-web-browser` by default), so cookies and logins carry across
  sessions, while each tab is its own page target/window and its own browser
  instance state.
- The Web iframe carrier never attempts page content control; page actions
  return a message pointing to the Electron wrapper or the server CDP browser.
  Tab management and navigation still work so the agent can drive the iframe's
  URL.
- The CDP carrier renders untrusted pages in a server-side Chrome process that
  keeps a persistent profile and can reach server-local networks, so it keeps
  Chrome's sandbox by default, denies downloads, blocks the Pi Web application
  origin, and rejects app-origin navigation server-side. `PI_WEB_BROWSER_CDP=off`
  or a missing Chrome binary falls back to the iframe carrier. Screenshots on
  the CDP carrier are captured server-side from the real page and work for a
  hidden session without mounting that session's panel; `view` stays
  informational. Zoom is not implemented on the CDP carrier yet.
- The CDP identity normalization removes the decisive headless markers Baidu's
  risk control checks: with `HeadlessChrome` in the UA or
  `navigator.webdriver === true`, a homepage search was redirected to Baidu's
  `bioc-static.cdn.bcebos.com` security page; with both removed (the
  `--disable-blink-features=AutomationControlled` flag and the UA/UA-CH override)
  the same search returns normal results. It is not a general anti-bot
  guarantee: IP reputation, cookie/history state, behavior/timing, software
  WebGL (`SwiftShader`), and Baidu's direct `/s?wd=...` redirect (which can
  challenge even a normal browser) are outside this normalization. Keep agents
  on the site's own search form (snapshot -> type -> click/press) rather than
  navigating straight to result URLs.
- Page content is untrusted; snapshot/read are the source of truth and eval is a
  last resort. Renderers label observations and view flags on every result.
- The preview proxy is a capability URL, not an open forwarder: tokens are
  minted only through the authenticated `/api/browser/proxy-target` route for
  local/private targets, never forwarded cookies or credentials, and the Web
  iframe is opaque-origin (no `allow-same-origin`), so proxied script cannot
  reach Pi Web's own API. In Electron, the guest partition's webRequest filter
  blocks app-origin paths outside the proxy prefixes.
- A proxied dev preview has no persistent browser cookies or real storage (the
  injected storage shim is in-memory), and client-side router apps that read
  `location.pathname` see the token-scoped proxy path; relative/root-relative
  assets, API calls, HMR and simple navigation work. Local Pi Web pages
  (loopback origin) keep loading loopback targets directly and do not use the
  proxy.
- The Electron wrapper was smoke-tested live with Electron 45.8.0 under Xvfb:
  lease attach, navigation/history, popup tab forwarding, snapshot/read/input
  actions, dialogs, zoom/viewport, screenshots and lease release on tab close
  and app reload all ran against a real `<webview>` guest. Plain Web was tested
  separately for the sandboxed iframe carrier and tab/navigation commands.
- Tests: `lib/browser-url.test.mjs`, `lib/browser-protocol.test.mjs`,
  `lib/browser-bridge.test.mjs`, `lib/browser-extension.test.mjs`,
  `lib/browser-tab-state.test.mjs`, `lib/browser-proxy.test.mjs`,
  `lib/browser-cdp-protocol.test.mjs`, `lib/browser-cdp.test.mjs` (real Chrome
  integration: navigation, page actions, full-page/clip screenshots, manual
  input, cursor responses, scrollbar drag, frame stream, failed navigation,
  app-origin rejection, plus a headful `DISPLAY` case that checks window sizing
  and real viewport reporting; headful case skipped when `DISPLAY` is unset),
  `lib/browser-cursor.test.mjs`, `lib/external-links.test.mjs`.
