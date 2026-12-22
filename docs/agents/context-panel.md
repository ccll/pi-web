# Context insight panel (fork-only)

A native right-panel tab that answers what a session's context window is made of right now, how it
grew request by request, and what changed it (a compaction, a model switch, a thinking level, a
context edit). It replaces the sandboxed web card that the `pi-web-context` extension drew through
`pi-web/v1/claim-ui` (ADR 0008), which could not carry more than the newest 64 requests (64 KiB
message cap), could not read pi-web's locale or theme tokens, and had to re-send the whole payload
on every redraw.

Upstream will not take it: `CONTRIBUTING.md` lists "IDE or Git client features" and new subsystems
as out of scope, so the panel lives on the fork's `main` line like the git history panel.

## Files

- `lib/context-panel/analysis.ts`: the data layer, ported whole from `pi-web-context/src/analysis.ts`.
  One replay of the active branch produces the stats, steps, timeline, composition, events, files
  and commands. Measured = provider usage; estimated = chars/4 and 4800 chars per image, always
  marked ≈. Limits were lifted for the native payload (no step cap, 200 events/files/commands,
  512 KB browser budget) since nothing crosses a 64 KiB message boundary any more.
- `lib/context-panel/copy.ts`: the panel's own strings for the five pi-web locales. The panel follows
  pi-web's locale; the card's in-panel `中文/EN` toggle is gone.
- `lib/context-panel/format.ts`: number/duration/money formatting shared by the cards.
- `app/api/sessions/[id]/context-panel/route.ts`: answers `PanelProps` for one session. A live RPC
  session reads its own wrapper (`getContextUsage`, active tools, model limits); a session nobody
  started reads the file manager, the model runtime and the tool loadout pi wrote into the session's
  system message (`toolsAdded`).
- `components/ContextPanel.tsx` and `components/context-panel/*`: the React panel. It keeps the
  card's `data-ci` hooks so the browser verification can assert the same elements.
- `app/context-panel.css`: theme-token stylesheet for the dashboard grid, with container queries for 390 px phones and narrow cards.
- `components/ContextPanel.test.mjs`, `lib/context-panel/analysis.test.mjs`,
  `lib/context-panel/format.test.mjs`, `app/api/sessions/context-panel-route.test.mjs`.

## Where it lives

Inside pi-web's native session panel: the top-bar stats button opens the popover that already lists
Session info, Project info, Messages and Tokens, and `components/AppShell.tsx` renders
`<ContextPanel sessionId={sessionStats.sessionId} …>` under those rows (`.session-info-context` in
`app/context-panel.css` separates it and lets the dashboard use the popover width). There is no
`/context` command, no dedicated right-panel tab, and no link row: the session panel is the entry,
and the popover's existing placeholder stays for a fresh composer with no session yet. The
top-bar stats button shows the session's compaction count as an inward-arrows icon and the number
(zero included) next to the context gauge, from `SessionFileStats.compactions`, so it is visible
without opening the panel.

Category colours are dsh-context's Tailwind-v4 palette converted to sRGB (`CAT_COLOR`: indigo-500
system, amber-500 tools, orange-500 skills, purple-500 injected, green-500 user, blue-500
assistant, teal-500 tool results, violet-500 for our split tool-call bucket, slate-400 images);
Token Stats follows its own dsh hues (Tool Calls teal, Answers pink, Reasoning violet) and Timing
Stats uses blue / teal / slate-400 for model, tool runs and overhead.

Layout: the cards sit in a dsh-context-aligned dashboard grid — full-width stats, tokens + timing,
current + timeline beside the tall browser, events + files, and the full-width commands card. Cards
use icon title rows, KPI tiles, donut rings with legends, segmented pill controls, chip filters,
fixed-height scroll lists (320 px events/files, 560 px commands with a rail and run list), and wrap
to a single column on narrow panes and phones.

Browser meta: Estimated is the whole snapshot's chars/4 estimate (`current.total` for the live
window, the step's cats sum for a pinned step), Actual is the provider-reported token count
(`usage.tokens` or the step's prompt). The gap is the fixed-density heuristic itself — CJK text,
code and JSON tokenize denser than 4 chars/token — the same caveat dsh-context prints. The browser
lists up to 1,000 window rows so typical sessions sum all of them; beyond that the truncated note
says how many are listed (`{n} of {total}`).

Browser rows share a 512 KB body budget: system prompt, skills and tool schemas take their text
first (up to 4,000 chars each), the rest share what is left evenly so every row opens with a
preview, and leftover grows the cut ones. A request whose provider usage was all zeros draws its
timeline bar at the estimated cat sum instead of a zero-height gap.

Overview (`overview` button) is selected by default when the panel opens. It scales the timeline
chart itself into the card width, as dsh-context does: `fitAreas` turns the columns into stacked
vector polygons (`ci-fit-svg`, total or delta) with a hover cursor/readout, a pin for the selected
step, keyboard arrows and click-to-select; compaction chips and drop lines stay visible. There is
no separate ribbon strip.

Compaction events draw on the timeline itself: the column that follows a compaction carries a
`⤓ Compact ±delta` pill above the bar and a dashed drop line through the plot (`compaction-flag` /
`compaction-line`), and selecting that column adds a `⤓ Compact · before ≈X · ±delta` chip to the
step brief (`compaction-detail`); other flags stay small glyphs.

The sticky head uses `var(--bg-panel)` to blend with the popover, and
`.session-info-popover:has(.session-info-context)` clears the persisted `filter: blur(0)` /
`will-change` left by the popover's entrance animation (it rasterized the whole panel as one
soft layer).

Refresh: on mount, on `explorerRefreshKey`, on ↻, and every 2 s while the session runs and the page
is visible.

## Checks

`node_modules/.bin/tsc --noEmit` and the four test files under `npm test`. `openspec/changes/context-panel`
pins the behavior with SCN scenarios whose `VERIFY` lines run one test point each.
