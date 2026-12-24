# Pi Web Desktop wrapper

An Electron shell around Pi Web that gives the right-panel browser tab its
native `<webview>` carrier: a real Chromium guest with live page state, manual
toolbar control and agent control through `sidebar_browser` / `sidebar_page`.
The plain Web app still shows browser tabs. With a Chrome/Chromium binary on
the Pi Web server it hosts a headless Chrome and streams each page into the
panel as a live view with manual input and agent page control; without one it
falls back to sandboxed iframes for manual browsing and tab management only.

## Run

```bash
npm --prefix desktop install
npm run dev
npm --prefix desktop start -- --url http://127.0.0.1:30141
```

`--url` (or `PI_WEB_URL`) overrides the default `http://127.0.0.1:30141`.
Electron is a dev dependency and is not installed by the root project.

## What works

- **Electron wrapper**: open, navigate, reload, back/forward, zoom, viewport
  sizing, snapshots, reads, clicks/typing/keys, dialogs and screenshots through
  the native guest. Popup links open as new browser tabs.
- **Plain Web**: with Chrome on the server, browser tabs are live CDP-streamed
  pages with manual mouse/keyboard/IME input and full agent page control (zoom
  is not available yet). Without Chrome the tab is a sandboxed cross-origin
  iframe: manual browsing, navigation and reload work; page content control,
  history back/forward, zoom, viewport and screenshots need the wrapper or a
  server Chrome binary.

## Security model

- Main approves every guest lease per app window and validates it again when
  the `<webview>` attaches. Unknown or foreign leases are refused.
- Guests always run with `nodeIntegration: false`, `contextIsolation: true`,
  `sandbox: true`, `webSecurity: true`, no preload, no plugins, no nested
  webviews, and the main-sanctioned partition. Requests for Node or preload
  options from the renderer are overwritten, not trusted.
- Guest partitions are in-memory (`pi-web-browser-<workspace hash>`, no
  `persist:`) and shared only by canonical workspace key (`cwd:<cwd>` or
  `session:<id>`). Cookies and Web storage do not survive an app restart.
- All permission requests and checks are denied; downloads are cancelled;
  popups are denied and approved HTTP(S) URLs are handed back to the owning
  window as `pi-web-browser:open-requested`.
- Guest main-frame navigation is limited to HTTP(S) and the `about:blank`
  bootstrap; `file:`, `data:` and `javascript:` are blocked. The app window
  itself stays on the app origin and opens external HTTP(S) links in the system
  browser.
- Leases are released on guest destroy, app-window close, and main-frame
  reload/navigation; open leases are capped.
