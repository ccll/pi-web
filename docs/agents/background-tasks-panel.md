# Native background-tasks panel (fork-only)

A top-bar dropdown panel that lists, inspects, tails logs, stops, reruns and reads results of
background tasks when a pi-web session has `pi-background-tasks` loaded. It speaks the extension's public
EventBus host API v1 (`pi-background-tasks:host:request:v1` /
`pi-background-tasks:host:response:v1`, schemas `pi-background-tasks.host-request.v1` /
`pi-background-tasks.host-response.v1`); pi-background-tasks is unchanged and no pi-web-only
extension API is added.

## Files

- `lib/background-tasks-types.ts`: browser-safe wire types mirroring the host v1 snapshots,
  task views, counts, logs, result views and stop/stop-all/rerun/mark-seen results, plus pure
  helpers for the extension TUI's sorting, display names, duration/bytes/telemetry formatting
  and the `/tasks` / `/bg-tasks` interception predicate.
- `lib/background-tasks-host.ts`: server host client over one session's `createEventBus()`.
  It subscribes with a stable client id and lease, sends one request id per call, serializes
  operations through a promise queue with strictly increasing per-lease sequence numbers, renews
  the lease on `ACTIVATION_MISMATCH` / `LEASE_INVALID` / `CLOSED` and retries once with a fresh
  sequence, uses a 1.5 s subscribe timeout so a session without the extension fails fast with
  `UNAVAILABLE`, uses a 30 s operation timeout, bounds error messages, and disposes its bus
  listener and pending requests without throwing.
- `lib/rpc-manager.ts` and `lib/agent-session-wrapper.ts`: one `BackgroundTasksHost` is created
  right after the session event bus and web plugin host and passed to the main wrapper as its
  public `backgroundTasksHost`; `destroy()` calls `dispose()`. Subagent wrappers made by the
  subagent controller have no event bus and no host field.
- `app/api/sessions/[id]/background-tasks/route.ts`: the session route. `GET` handles `view=list`
  (default, cursor and clamped limit 1..50), `detail`, `logs` (clamped maxBytes 1..65536, tail)
  and `result`; `POST` handles `stop`, `stop_all`, `rerun` and `mark_seen` with id validation.
  A missing live session or wrapper host answers `{ available: false }`. Host errors return
  `{ error, code }` with 400 for invalid request / not rerunnable / no result / log unavailable,
  404 for not found, 503 for unavailable / closed / busy / lease / timeout, 500 otherwise. It
  never starts a session.
- `lib/background-tasks-copy.ts`: the panel's own short-copy table for en, zh-CN, zh-TW, ko, ru
  and ar (English fallback), like the context and progress tables, including the bar's
  `toolbarLabel`, the stop/all confirmations and `cancel`.
- `components/BackgroundTasksPanel.tsx`: pure `BackgroundTasksPanelView` plus hook-driven
  `BackgroundTasksPanel({ sessionId, active, onCountsChange })`. Each session mounts its own state. Functional
  buttons are icon-only (`title`/`aria-label`, `data-bgtasks-action`); Stop and Stop all use the
  danger color and open an `alertdialog` confirmation (`openStackedDialog` for focus and Escape)
  before acting. Each session fetches the list on activation and polls every 1 s only while
  active and the page is visible, never overlapping cycles; when a task is selected it also
  refreshes detail, logs (tail 65536 bytes) and, for delegate/fusion tasks, fetches the verified
  result on open and status change. Terminal unseen detail opens POST `mark_seen` once per task
  id and updates the local seen bit; running tasks are never marked. Actions guard double clicks
  and show inline status/error text. Detail facts use a compact responsive grid with long path
  facts spanning the row; the detail is a non-scrolling flex column whose output section fills
  the panel and only its `<pre>` scrolls, following the tail at the bottom, pausing when scrolled
  up, and resuming at the bottom or with Follow. While the task runs, the output's last line
  cycles a 0–3 dot ellipsis; `LOG_UNAVAILABLE` is a calm no-output/not-found message. An
  unavailable list stops polling and offers Retry. While the panel is open it reports its running
  and total counts through `onCountsChange` so the top-bar badge follows the same list without a
  second poller.
- `hooks/useBackgroundTasksCounts.ts`: the selected session's running and total counts for the
  top-bar Tasks badge. Polls `?view=list&limit=1` every second only while the panel is closed, the
  page is visible and the selected session exists; stops on `unavailable`/`available: false`, keeps
  the last counts on transient errors, clears immediately on session change, and accepts the open
  panel's counts through `reportCounts`.
- `app/background-tasks.css`: theme-token-only styles for the panel, its `.bg-tasks-popover`
  wrapper, list rows, compact detail facts, the flex-filled output tail, result view, icon
  buttons, danger/confirm styles, running-dot animation and phone/narrow-container layouts;
  imported in `app/layout.tsx`.
- `components/AppShell.tsx` and `lib/top-panel-dismiss.ts`: the top-bar Tasks button
  (`data-top-panel-button="tasks"`, localized `backgroundTasksCopy(locale).title` for its title
  and aria-label, `toolbarLabel` for the desktop label), disabled without a selected session, in
  the desktop toolbar group directly after Agents (before Branches and System). On a narrow phone
  it stays in the bar beside Agents, left of the More button, like Agents; wider phones render it
  directly in the bar and the More menu excludes both. It toggles the `tasks` top panel. Its badge follows the Agents badge's rule
  (`getBackgroundTasksBadge` in `lib/background-tasks-types.ts`): while any task runs it shows the
  running count with the accent tint and spinner ring; otherwise it shows the session's task total
  on the selected background; when there are no tasks it is absent. `useBackgroundTasksCounts`
  feeds it while the panel is closed and the panel reports its own counts while open. The shared
  top-panel wrapper bounds that dropdown to `min(620px, calc(100dvh - top))` with internal
  scrolling; the `.bg-tasks-popover` wrapper supplies the panel background, bottom border and
  session-info shadow. The panel is lazy-loaded through `dynamic` and `loadPagePart` and rendered
  only while `activeTopPanel === "tasks"` and a selected session exists; an effect closes it when
  the selected session becomes null.
- `components/ChatWindow.tsx` and `components/ExtensionStatusBar.tsx`: the main chat wraps the
  composer send handler so an exact trimmed `/tasks` or `/bg-tasks` with no arguments, when the
  slash command list has an extension command of that name whose description mentions background
  tasks, opens the panel instead of invoking the TUI dock; the wrapped sender goes to `ChatInput`
  `onSend` and `ExtensionStatusBar` `onCommand`. The status cell whose key is exactly
  `background-tasks` becomes a button cell (same `extension-status-item extension-status-command`
  styling, ANSI text inside, plain `title`/`aria-label`) only when the main chat supplies
  `onOpenBackgroundTasks`, stays visible under a custom footer, and keeps its earlier plain-text
  markup without the handler.
- `docs/agents/background-tasks-panel.md`: this note.

## Entry points and behavior

Click the `bg …` extension status cell, the top-bar Tasks button, or type `/tasks` or `/bg-tasks`
with no arguments in a session's main composer. All open the top-bar dropdown for the selected
session. The status cell exists only while the session wrapper has statuses; the slash
interception needs an extension command matching the name and a description mentioning background
tasks. Panel chats (subagent and side-chat tabs) do not receive the handler. The dropdown closes
on Escape, on a press outside the bar, or when the selected session becomes null. The route never
starts a session.

Polling stops when the panel is inactive, the page is hidden (`usePageHidden`), or the route says
the host is unavailable (or answers `{ available: false }`). A later activation or Retry starts
one fetch again; other list errors show a retryable banner while subsequent polls may recover.

## Checks

`node_modules/.bin/tsc --noEmit`, `npm run lint`, `npm test`.

- `lib/background-tasks-host.test.mjs`: fake EventBus and fake host v1 service covering lease and
  sequence order, every operation's payload/result, resubscribe after `ACTIVATION_MISMATCH`,
  `LEASE_INVALID` and `CLOSED`, single retry, bounded errors, subscribe/operation timeouts, and
  dispose.
- `lib/background-tasks-types.test.mjs`: sorting, display name fallback, duration/bytes formatting,
  badge running/total rule, slash-command predicate and fusion failure text.
- `components/BackgroundTasksPanel.test.mjs`: list/detail/unavailable/result states, unread dots,
  output tail metadata, CSS theme tokens/import, and the AppShell top-bar button and dropdown
  wiring.
- `app/api/sessions/background-tasks-route.test.mjs`: available false, query clamps, POST actions,
  validation and host error status mapping.
- `hooks/useBackgroundTasksCounts.test.mjs`: list URL, running and total updates, pausing for the
  open panel and hidden page, session-change clearing, transient-error retention and unavailable stop.
- `components/ExtensionStatusBar.test.mjs`: background-tasks button with/without handler, custom
  footer and click behavior.
