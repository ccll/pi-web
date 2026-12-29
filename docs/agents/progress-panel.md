# Native progress panel (fork-only)

A native progress panel that shows a session's current main task with its subtasks (in progress,
upcoming and completed), plus the completed main tasks kept as history rows, and the
`update_progress` tool that agents call to maintain it. On desktop it docks in its own top-right
rail beside the messages (never overlaying them); on phones it floats at the transcript's
top-right. It replaces the cramped `rpiv-todo` status widget with a native React card over
pi-web's theme tokens, with the plan persisted on the session branch.

Upstream will not take it: `CONTRIBUTING.md` lists new subsystems and IDE-like features as out of
scope, so it lives on the fork's `main` line like the context and git history panels.

## Files

- `lib/progress.ts`: shared browser-safe data model (version 2). `PROGRESS_TOOL_NAME` /
  `PROGRESS_ENTRY_TYPE`, `validateProgressInput` (`mainTask` is the task title string and is required whenever subtasks are
  present, empty `tasks` without `mainTask` clears), `progressMainTaskStatus` (derives the main task's
  open/completed status from its subtasks; a plan without subtasks keeps its stored status), `nextProgressState` (derives the stored main task status from the subtasks and folds a completed
  previous main task into `history` when the new title differs, treats a renamed open main task
  as an edit, keeps history to `PROGRESS_MAX_HISTORY = 100` rows of
  `{ title, status: "completed", completed, total }` with no subtasks), `createClearedProgressState`,
  `parseProgressState` (version 2 plus version 1 migration: a flat `tasks` list with optional
  `summary` becomes one current main task whose title is `summary`, else the in-progress or first
  subtask title), `readSessionProgress` (active branch walk from a leaf or last entry),
  `readSessionProgressWithAnchors` (same state plus wire-only `anchors`: the triggering user
  message entry id for the current main task and each history row, and the execution interval
  start entry id for each task, derived by replaying the branch's progress snapshots and their
  assistant `update_progress` markers; `parseProgressState` preserves valid wire `anchors` and
  ignores malformed ones),
  `progressCounts` (current subtasks only), `progressIsComplete` (the derived main task status is
  completed: all subtasks completed when there are subtasks, otherwise the persisted status for a
  subtask-less plan; a stored `completed` main task with unfinished subtasks renders incomplete),
  `completeProgressOnSettle` (settle-time completion: closes
  `in_progress` subtasks and the main task when no subtask is `pending`, or closes stale subtasks
  under a main task already marked completed), `progressInProgressTasks`, `progressPreviewText`
  (count and the current main task title), `progressResultText`, `progressTaskListText` (main task
  line plus numbered subtasks) and the reminder/resync text helpers, including
  `progressCompletedPlanReminderText` for a new turn after a completed main task,
  `progressSubagentStartedReminderText` and `progressSubagentFinishedReminderText` for targeted
  subagent reminders. Subtasks keep the submitted plan order.
- `lib/progress-extension.ts`: hidden inline extension `pi-web-progress` registering
  `update_progress` with TypeBox schema (`mainTask?: string`, `tasks: [...]`; the title
  field descriptions carry the short one-line title rule (in the user's language, not a sentence),
  while the 200-character maximum lives only in validation, and the `mainTask` and `tasks`
  descriptions carry the rename/archive, whole-list and clear contract) plus a description
  and prompt guidelines split by pi's channels. The description is the tool contract with a
  one-line summary as its first line, the complete-list/plan-order rule, parallel `in_progress`
  allowance, archive/rename and clear semantics, a one-shot JSON argument example (a string `mainTask`
  title, `{ title, status }` task items, and the `{"tasks":[]}` clear call), and the concrete triggers (3+ distinct tool
  actions or more than a few minutes, even for a single goal with only first steps known) and skip
  rules (one-shot questions, a single trivial edit, purely conversational replies). The prompt
  guidelines are behavioral rules that each name `update_progress` (or the `Agent` tool): create
  before the first tool call with the current subtask `in_progress`, revise partial plans, send the
  complete list every call (the main task is its title string, never a status object), keep titles
  short one-line phrases rather than sentences, complete immediately without batching, prefer one
  `in_progress` (several only for genuine parallelism),
  the new-main-task archive rule (including starting a new main task with its own subtasks when a
  new user turn begins new multi-step work after the previous main task completed), and the
  Agent-subagent delegation rule (mark the delegated
  subtask `in_progress` before the call, update immediately when the subagent finishes/reports,
  never leave delegated subtasks pending for one final batch).
  `execute` validates, reads the previous active-branch state through
  `ctx.sessionManager.getBranch()`, builds the next state with `nextProgressState`, and appends a
  `pi-web:progress` custom entry (`version: 2`, `mainTask`, `tasks`, `history`, `updatedAt`) or a
  cleared entry (no `mainTask`, empty `tasks`/`history`). `validateProgressInput` rejects a non-string,
  empty or too-long `mainTask` title, invalid subtask statuses, and missing `mainTask` with subtasks;
  the agent never supplies the main task status. An empty task array without `mainTask` clears the
  panel.
  With `reminders` on (default; off for side chats) the same factory installs runtime hooks:
  `agent_before_settle` with outcome `completed` reads the active branch's progress and, through
  boundary entries, appends a completed progress entry when a plan is open without `pending`
  subtasks (or when a completed main task still carries open subtasks), so the page receives
  `progress_update` as the run settles; aborted/error settlements, pending plans and
  `reminders: false` (side chats) leave the plan untouched. `tool_result` counts top-level
  non-`update_progress` calls and after 8 appends a
  `<progress-reminder>` block to that result's content (preserving `structuredContent`): a nudge to
  create the list (with a main task title) when the branch has none, the current
  main task line plus complete subtask list when a plan has open subtasks, or a new-main-task nudge
  when a turn started after the current main task was already complete (never during the same
  turn's wrap-up after the model completed it). `agent_start` and non-extension `input` track
  whether the plan was already complete when the turn/input began
  (`completedPlanAtTurnStart`); a successful `update_progress` clears that flag, resets the count
  and lets the same-turn wrap-up stay quiet. Successful `update_progress` and `agent_start` reset
  the count; nested calls (`parentToolCallId`) are not counted. On a top-level `tool_result` whose
  `details.kind === "pi-web-subagent"`, appends a targeted `<progress-reminder>` to an open plan:
  terminal results ask to update progress immediately and echo the full list; a non-terminal
  `Agent` start asks to mark the delegated subtask `in_progress`; when the plan was already
  complete at turn start, a subagent start/finish gets the new-main-task nudge; nested calls,
  complete plans completed during the same turn and `reminders: false` get none; the normal call
  counter resets and `structuredContent` is preserved. `session_compact` sets a one-shot flag
  consumed by `context`, which appends the current main task and subtask list as a transient
  user-role reminder to the next LLM request (not persisted; a completed plan gets the
  new-main-task wording instead); `session_compact_failed` clears the flag.
- `lib/progress-copy.ts`: the panel's own five-locale copy table (`title`, `count`, `allDone`,
  `collapse`, `expand`, `minimize`), like the context panel's table so upstream message packs stay
  untouched. `allDone` fills the header count area once the current main task is complete; the
  header title stays the main task title.
- `components/ProgressPanel.tsx`: `ProgressPanel` renders expanded, title bar (`collapsed`) and
  the minimized progress circle (`minimized`, a 38px circle around the same 21px ring as the header
  ring button, its edges tangent to the panel's top and right edges); default expanded. The header
  toggle area switches expanded <-> title bar, the header's rightmost progress ring button jumps
  straight to the circle, and the circle restores the visible mode it came from
  (`nextProgressPanelModeState` carries this reducer). State and restore target are remembered in
  `localStorage` `pi-web:progress-panel-mode` + `pi-web:progress-panel-restore-mode` (legacy
  `pi-web:progress-panel-collapsed` "1" reads as collapsed). `ProgressPanelView` (controlled shell
  for tests) renders all three states; `ProgressTaskList` (shared by the panel and an
  `update_progress` tool card) renders a main-task timeline: archived main tasks first in history
  order (oldest first), each a single row with the green circular check and title only, then the
  current main task last as an expanded row (a solid hollow circle while open, green circular
  check once complete) with its plan-ordered subtask rows
  indented beneath it. Subtask rows use a green circular check for completed, an eight-dot rotating
  ring for in-progress (no closed spinner circle), and a motionless, dimmed eight-dot static frame
  for pending on a 12px 1:1 CSS-pixel grid (`viewBox="0 0 12 12"`) with integer dot centres and
  radius 1.25, so all eight dots share one raster footprint and stay legible with the spinner's
  weight, with every dot at equal brightness (the running spinner keeps its opacity gradient tail).
  The running spinner and pending frame are back at the original 12px outer span/SVG size (the
  spinner's 11.5px outer diameter matches the 11.475px check; the pending frame is about 11.0px),
  filling the
  12px icon
  column with `margin-top: 1px` so the x=6 and y=7 centres stay aligned with the other icons. Rotation runs on the outer HTML span with `transform-origin: 50% 50%`
  rather than on the SVG root, whose CSS transform-origin can drift off-centre on mobile WebKit
  and zoomed pages.
  The main task's open hollow circle keeps the desktop CSS 2px solid border that thickens inward
  on a 12px integer box (`margin-top: 1px`, 12px outer diameter, 8px inner hole, centre x=6/y=7)
  so device-pixel snapping stays symmetric at fractional DPRs instead of rasterizing an 11.5px
  fractional box lopsidedly, and swaps to the mobile-only 12px solid SVG ring at
  `max-width: 640px` (`r=5`, `stroke-width: 1.5`; 11.5px outer diameter, 8.5px inner hole,
  centre y=7px). The header always shows the current main task title
  (never the active subtask title, never `allDone`); the count is the current main task's subtask
  count. `ProgressTaskList` and the panel accept an optional `onOpenAnchor`: when an anchor exists
  and the callback is provided, history rows, completed/in-progress subtasks and the current main
  row wrap their icon and title in a `.progress-row-link` button carrying `data-progress-anchor`;
  pending rows and the tool card stay plain.
- `app/progress-panel.css`: theme-token styles matching the transcript navigation rail (plain
  `--bg-panel` surface, no gradient, no shadow/glow, and completed adds no success-coloured
  border halo); expanded and title-bar states are fully opaque everywhere (phones included,
  so transcript text underneath never bleeds through); only the minimized circle is `opacity: 0.7`
  at rest and `1` on hover/focus-within, while desktop keeps all states fully opaque with no fade
  transition. Compact single-line 36px
  header (the current main task title is the heading; the count sits at the right; no fixed panel
  name and subtitle row, no expand/collapse chevron and no separate shrink icon) is a toggle button
  (`padding: 0 35px 0 9px`) plus an absolute 38px corner hit target at `top: -1px; right: -1px`
  (flush to the panel's outer top/right edges, symmetric 19px around the ring centre) holding the
  21px status ring itself; the whole 38x38 top-right corner region clicks the ring button, while
  the original 26px hover/focus halo stays centered via `::before { inset: 6px }`. There is no
  extra corner highlight line. With the 1px panel border, half the 36px header and the hit
  target's centre both sit 19px from the panel's top and right edges. Minimized is a 38px
  circular button (plain 1px border and panel surface, no shadow/glow) anchored flush to the
  panel's top/right, so its outer circle is tangent to those edges and its centre (19px from each)
  still coincides with the header ring button's centre; the 21px ring inside keeps the header
  ring's exact size and position. Smaller type and a 21px ring. The ring draws completed progress
  as a solid green (`--success`, the same green as the circular checks) arc and the active
  subtasks' combined share as a blue (`--progress-active`: `#245bce` on light themes, `#60a5fa`
  on dark themes) breathing slice that starts at the completed edge; when the active share is below `PROGRESS_RING_MIN_ACTIVE_SHARE` (0.1), the
  active arc is too short to read and the whole ring breathes instead (no corner pulse dot). The
  meter draws the completed share as a solid green (`--success`) fill and the active share as a
  blue (`--progress-active`) pulsing segment, so a
  tiny share stays visible across the 1px horizontal track. The completed arc and meter fill
  transition only while a task is active, so completing a task without starting the next one lands
  the arc on its new share at once instead of snapping back to the old completed edge. Completed
  subtask titles fade to 80% with no strike-through and keep the original green circular check
  (success-filled circle with a check); history main task rows are faded rows with the same green circular check above the current main row,
  spaced exactly like the other main task rows (2px 5px row padding, gap 0, no extra gap or divider line), and the current main row keeps its text color while work is open with a solid hollow circle in the 12px icon column (pending subtasks use the spinner's frozen eight-dot frame with thinner dots, dimmed and motionless); once the derived main task status is completed (all subtasks completed, or a subtask-less plan settled completed) it carries `data-progress-main-complete="true"`, swaps the solid hollow circle for the green circular check, and its title fades to 80% like the completed subtasks and history rows. Main task titles (history
  included) use regular weight (`font-weight: 400`), subtask titles are one size smaller (10.5px, line-height
  1.3), and rows sit tight (2px 5px padding, zero list gap). The in-progress subtask is neither
  bold nor boxed: no background tint, no highlighted border, only the blue `--progress-active`
  spinner (`#245bce` light, `#60a5fa` dark, independent of the theme accent) and body text color. Pending subtasks render a pixel-aligned eight-dot static frame
  (`progress-spinner-static` span wrapping the SVG), dimmed with `--text-dim` 40% mix, equal dot
  opacity and no animation. Subtasks are indented under the current main task (18px) with no vertical guide line;
  the indent lines each subtask icon's left edge up with the parent main task title's left edge.
  Desktop main-task hollow circles are `span.progress-task-dot` (12px integer border-box, 2px solid
  CSS border thickening inward to an 8px inner hole, `margin-top: 1px`, no side margins, filling
  the 12px icon column so the x=6/y=7 centre matches the other icons and the edges snap to
  integer device pixels at fractional DPRs instead of making an 11.5px fractional box look
  lopsided). Mobile-only
  `svg.progress-task-dot-mobile` stays `display: none` until `@media (max-width: 640px)`, where the
  CSS dot hides and the solid SVG ring shows; it is a 12px ring in a 1:1 CSS pixel viewBox
  (`viewBox="0 0 12 12"`, `cx=6`, `cy=6`, `r=5`, CSS `stroke-width: 1.5`), giving an
  11.5px outer diameter (8.5px inner hole) and y=7px centre while mobile stays at the original
  1.5px line weight. Pending
  subtasks render `span.progress-spinner-static` around a 12px SVG in a 1:1 CSS-pixel viewBox
  (`viewBox="0 0 12 12"`) with eight integer-positioned dots of radius 1.25, so every dot shares one
  raster footprint at DPR 1 and the pending ring's outer diameter is about 11.0px, with uniform
  opacity 1 (`margin-top: 1px`, no negative margins); it shares the geometry rule with `.progress-spinner`
  (outer span `transform-origin: 50% 50%`) but has no animation and uses the dim pending color. No mount animation (the panel appears immediately when switching
  sessions), reduced-motion handling stops both ring animations, the meter active pulse and the
  spinner, and keeps the active slice and meter visible at their static 0.55 opacity so they stay
  distinct from the solid completed arc. Clickable rows keep their 2px 5px row padding and 6px gap;
  `.progress-row-link` is an unstyled full-row flex button (reset padding/border/background/font,
  `color: inherit`), with the title underlined on hover and a `:focus-visible` accent outline.
  The panel's height cap is half the transcript scroll box's height (measured by ChatWindow into
  `--chat-scroll-height`): `max-height: min(420px, calc(var(--chat-scroll-height, 100dvh) / 2))` on
  desktop and `min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))` on phones. Its single
  `.progress-panel-body` scrolls (`min-height: 0; overflow-y: auto`) whenever the current subtasks
  plus history outgrow it, and scrolls to the bottom newest task area on every task-state change
  and when reopening expanded. The panel body and the expanded tool card list set no
  `scrollbar-width` / `scrollbar-color`, so Chromium keeps the global themed scrollbar thumb
  (`::-webkit-scrollbar`) instead of switching to a brighter native one.
  Desktop puts the panel in `.progress-panel-rail`, a right rail inside the transcript's scroll
  layer beside `.progress-panel-messages`: the rail is spaced by the wrapper's 16px padding, the
  rail's 20px left padding (a 20px gap from the message column) and the panel's sticky
  `top: 16px`, is `flex: 0 100 300px` (max panel 280px) with `min-width: 200px` (180px panel),
  shrinks before the message column when space tightens so task titles wrap, and collapses to
  58px via `:has()` when minimized. Phones keep the floating dock capped at
  `width: min(280px, 75vw)` and `max-height: min(340px, calc(var(--chat-scroll-height, 100dvh) / 2))`; the minimized state is the 38px
  circle with a 21px progress ring. Imported from `app/layout.tsx`.
- `hooks/useAgentSession.ts`: `progress` state; applies `context.progress` from session/context
  reads, `state.progress` from `get_state`, and the live `progress_update` event. Re-parses at the
  boundary with `parseProgressState` (`null` for cleared or malformed becomes no panel).
- `components/ChatWindow.tsx`: renders the panel only in the main chat (`!panel`) while
  `transcriptShown` and `progress` is present. Desktop (`!isMobile`) wraps the scroll content in
  `.progress-panel-layout`: `.progress-panel-messages` (the message column) and an optional
  `.progress-panel-rail` right beside it inside the scroll container. The scroll container keeps
  its original full width (`flex-1`, no width-stealing basis), so the transcript scrollbar stays
  at its old position; the rail's sticky panel stays at the top-right while messages scroll. The
  rail's measured width is written to the chat root as `--chat-progress-rail` and used as the
  composer column's right margin, keeping the composer and message column centred together while
  the rail shrinks or minimizes. Mobile (`isMobile`) keeps it inside the transcript's top-right
  dock above toasts; `NoticeShelf` in floating mode takes the remaining flex height
  (`flex: 1 1 auto; min-height: 0`) so the two stack instead of overlapping.
  `components/SessionChatPanel.tsx`'s right-panel chats pass `panel`, so side chats/subagents
  never render the panel. Both panel placements receive `onOpenAnchor={jumpToProgressAnchor}`:
  a loaded anchor widens `visibleCount` and sets `pendingProgressJump`; an unloaded anchor in an
  idle session pages older history sequentially with `loadOlderPage` under `loadingOlderRef` and
  an `AbortController` (cancelled on session change/unmount) until a page holds the entry. The
  layout effect waits for `entryIds` to include the target, widens the window or reveals the
  folded `ProcessDetailsGroup` holding it, then calls `scrollToMessage` and flashes
  `--bg-selected` for 2500ms; a target that never renders ends the pending state without moving
  the view.
- `components/MessageView.tsx`: `update_progress` cards preview `completed/total · current main task
  title` and expanded view renders `ProgressTaskList` (current main task row + subtask rows; tool
  arguments carry no history) in place of JSON / generic field rows.
- `lib/agent-session-wrapper.ts`: relays a `progress_update` event when an `entry_appended` entry
  is a progress custom entry (`progressStateFromCustomEntry` returns `null` for a cleared entry;
  otherwise the event state is enriched with anchors from the branch ending at that entry),
  includes `progress` in `get_state` from the active branch via `readSessionProgressWithAnchors`
  (with a `getEntries()` fallback for tests' fake session managers), and carries `update_progress`
  in `SESSION_TOOL_NAMES` across `navigateTree`.
- `lib/rpc-manager.ts`: loads `createProgressExtension({ reminders: !isSideChat })` in the
  normal/side-chat extension factory list (after the sidebar browser extension, so tool order in
  side-chat cached requests matches the parent). Chat-only sessions and subagents' own loaders do
  not get it; side chats register the tool for prompt-cache parity but never get reminders.
- `app/api/sessions/[id]/route.ts` and `app/api/sessions/[id]/context/route.ts`: add
  `context.progress` from `readSessionProgressWithAnchors`, using `sideOwnEntries()` for a side chat
  so it does not inherit the parent's plan. `lib/types.ts`'s `SessionContext` declares the optional
  field.
- `lib/agent-events.ts`: `progress_update` is a `PiWebAgentEvent`; `toClientAgentEvent()` passes it
  through unchanged.

## Behavior and traps

- The plan is a custom entry, not derived from transcript tool calls: it survives reloads,
  forks and branch switches and is not affected by history pagination. A cleared entry (no
  `mainTask`, empty tasks) hides older plans on the branch; malformed entries are skipped.
  Version 1 entries (flat tasks + optional summary) still parse into one current main task.
- Jump anchors are wire-only: no progress custom entry stores them. The current main task and
  each archived history row point at the user message that triggered that main task: replay finds
  the nearest user-role message entry before the snapshot that created it on the active branch.
  Mid-run user messages and renames keep the original trigger; a new main task archives the
  previous trigger and takes the nearest user message before its own snapshot; a snapshot with no
  preceding user message falls back to the creation interval start (first rendered message after
  the creating `update_progress` call, else the assistant marker). Subtask anchors are execution
  interval starts: replay walks the active branch's valid progress snapshots in order. A
  snapshot's marker is its immediate parent when that is an assistant message containing an
  `update_progress` tool call (settle completion entries have no marker). A marker snapshot's
  interval start is the first rendered message after the progress entry on the branch
  (assistant/user message, compaction or branch_summary), falling back to the marker message
  when none follows yet. `in_progress` carries its start while it stays in progress; `completed`
  carries the last in-progress start. For a batch-completed task never seen `in_progress`, the
  completing marker wins when that assistant message also carries another tool call (the work
  happened in the same message, as with a bash commit beside `update_progress`); otherwise it
  falls back to the previous snapshot's interval start (the first rendered message after the
  previous progress call, i.e. the work window's start), using the completing marker only when
  there is no previous snapshot or it has no marker; pending is `null`. A different title after
  a complete plan archives the previous main trigger and clears old subtask anchors; renaming an
  open main task keeps the main trigger; a cleared entry resets everything. History anchors are
  matched to the final history titles from the end; unmatched synthetic/legacy rows are `null`.
  Because live `progress_update` arrives at tool execution before any following message exists,
  a subtask anchor may still be the marker until the next progress event or state read recomputes
  it.
- The state is the current main task plus its subtasks and history. `history` keeps only
  `{ title, status, completed, total }` of completed main tasks (never their subtasks); older
  session entries on the branch still preserve every full snapshot. `progressIsComplete` owns the
  completion rule via `progressMainTaskStatus`: a plan with subtasks is complete only when every
  subtask is completed; a plan without subtasks is complete when its persisted status is
  completed (a zero-subtask plan stays open until settle completion writes that status). A stored
  main task marked `completed` while subtasks are unfinished still parses but renders incomplete,
  and new calls cannot submit a main task status at all because `mainTask` is a title string.
  `nextProgressState` owns the rollover rule: a different title after the previous plan was
  complete archives it; a different title while the previous main task is open (including a
  legacy completed main task with unfinished subtasks) edits the current main task and adds no
  history row; a same-title update never archives. History is capped at 100 rows, oldest dropped.
  One session spans many user turns: each new multi-step block of work starts a new main task
  with its own subtasks, and the completed previous main task folds into the panel history so the
  panel stays a reviewable record of the session's work. The reminder after completion only fires
  when a turn or user input started after the completion, not while the same turn wraps up.
- Subtasks render in the submitted plan order, never regrouped by status, so the list reads as the
  plan's progression. Several subtasks may be `in_progress` at once: every one gets its own
  spinner, and the result text joins all their titles with `, `. The header's single-line title is
  always `mainTask.title`; the count is the current subtasks' `done/total`, replaced by `allDone`
  when the main task is complete. `copy.title` remains only for the panel's `aria-label` and
  toggle tooltip.
- A cleared plan leaves the component returning `null`; the header disappears as soon as the
  cleared entry (or snapshot) arrives. A main task with zero subtasks still renders its header and
  main task row.
- The expanded body runs in history order: archived main tasks (green-check rows) first,
  oldest first, then the current main task (solid hollow circle while open) with its nested subtask list
  last; a long list scrolls inside the single `.progress-panel-body` capped by the panel's max
  height, and each progress change (or reopening expanded) scrolls that body to the bottom newest
  task area. The `update_progress` tool card shows only the current main task and its subtasks
  (arguments carry no history).
- The header's toggle area (everywhere but the rightmost progress ring button) flips expanded
  <-> title bar. The ring button jumps to the circle in one click, and the circle restores the
  mode it came from — expanded stays expanded, title bar stays title bar; its restored target is
  persisted alongside the mode. The minimized circle renders only the ring (no header, count,
  meter or task rows) in a 38px circle (1px border + panel surface, no shadow) flush to the
  panel's top/right edges, so the outer circle is tangent to those edges; its centre coincides
  with the header ring button and the 21px ring/complete check inside matches the header ring's
  size and position exactly on both desktop and mobile.
- Desktop placement is a flex rail inside the transcript's scroll layer beside the messages, not
  an overlay: it sticks at the transcript's top-right while messages scroll, never covers message
  content or moves the transcript scrollbar, stays opaque and spaced from the top/right/side, caps
  the panel at 280px on wide screens, and shrinks the rail (down to a 180px panel) before the
  message column loses width; task titles wrap as it narrows.
- Side chats request the parent's full tool list for prompt-cache reuse (ADR 0007), so they load
  the extension too; side chat's tool policy blocks calls, so their own branch never gets progress
  entries. `SideChat`/subagent panel chats hide the panel with the `panel` prop.
- The `update_progress` tool stays active under any tool preset via `resolveActiveToolNames`'s
  carry of extension tools.
- The mobile dock is a column: progress panel first (`flex: 0 0 auto`), notices fill the rest. On
  desktop the floating notices stop at `CHAT_MINIMAP_WIDTH + var(--chat-progress-rail)`, matching
  the transcript navigation rail's room plus the progress panel's own rail, so a toast never
  covers the panel or intercepts its controls; the desktop panel lives inside the scroll layer's
  right rail instead, leaving the scrollbar where it was.
- Reminders are text-only: they add no progress entry and never change the panel state. The
  `<progress-reminder>` block rides in the tool result message (so it stays in the transcript until
  the next compaction), while the post-compaction resync is a transient user message injected by
  `context` for one request only; `readSessionProgress` reads `ctx.sessionManager.getBranch()` so
  compacted progress entries stay reachable (custom entries are state, not LLM context).
- Settle completion closes the gap when the model finishes its work without the final
  `update_progress` call: `agent_before_settle` outcome `completed` appends a completed entry when
  no subtask is `pending` (or the main task was already marked completed with open subtasks), so
  the idle session shows the panel complete instead of spinning on the last `in_progress` task.
  Plans with a `pending` subtask stay open because the run stopped before the plan was finished;
  aborted or errored runs do not rewrite the plan. The boundary entry is persisted in the session
  file and reaches the page through `entry_appended` and `progress_update`, so reloads and branch
  reads agree with the live panel. Side chats load the extension with `reminders: false` and never
  run this completion.

## Checks

`node_modules/.bin/tsc --noEmit`, `npm run lint`, `npm test`, and
`openspec/changes/progress-panel` scenarios (`fork/verify-scenarios.sh progress-panel`) plus
`ledger.py --change progress-panel --check`. Unit tests:
`lib/progress.test.mjs`, `lib/progress-extension.test.mjs`, `components/ProgressPanel.test.mjs`,
`components/ChatWindow.progress-panel.test.mjs`, `components/MessageView.test.mjs`'s progress card
test; integration:
`lib/progress-extension.integration.test.mjs` and `app/api/sessions/progress-route.test.mjs`.
The activation/reminder scenarios are SCN-PROGRESS-018–022 (guidance wording, no-plan nudge at 8
calls, stale-plan echo and reset, compaction resync and failed compaction, reminders disabled), and
settle completion is SCN-PROGRESS-032 (completed run closes an open plan, pending plans stay open,
aborted/error and side-chat reminders-off skip it).
`lib/rpc-manager-side-codemode.integration.test.mjs` pins the new tool in a Code mode parent's
declared tool list. The hierarchy/history scenarios are SCN-PROGRESS-025–031 (header always the
main task title, nested subtasks and history rows, rollover keeping counts only, history folded
from the branch without resending, body scrolling, version 1 migration, timeline order with
collapse arrows and indented subtasks without a guide line). Task jump links are SCN-PROGRESS-035–038:
`lib/progress.test.mjs` (`derives execution interval anchors from the branch's progress calls`,
`parses wire anchors and ignores malformed anchors without rejecting the plan`),
`app/api/sessions/progress-route.test.mjs` (`snapshot and context routes attach progress interval
anchors`), `lib/progress-extension.integration.test.mjs` (the `update_progress persists...` test's
live/get_state anchor assertions), `components/ProgressPanel.test.mjs` (`completed and running task
rows link to their interval start anchors`), and `components/ChatWindow.progress-panel.test.mjs`
(`progress task links jump the transcript to their anchor entry`). Main-task trigger anchors are
SCN-PROGRESS-041: `lib/progress.test.mjs` (`main task and history anchors point at the
triggering user message`). Batch-completion fallback
and subagent guidance/reminders are SCN-PROGRESS-039–040: `lib/progress.test.mjs` (`batched
completions anchor at the work window or the completing marker`),
`app/api/sessions/progress-route.test.mjs` (the batch anchor assertion in `snapshot and context
routes attach progress interval anchors`), and `lib/progress-extension.test.mjs` (`subagent
guidance asks for progress updates around delegation`, `a subagent result reminds the model to
update an open plan`).
