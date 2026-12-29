import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatWindow = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../app/progress-panel.css", import.meta.url), "utf8");

test("desktop docks the progress panel beside the messages and mobile keeps the floating dock", () => {
  const scrollStart = chatWindow.indexOf("ref={scrollContainerRef}");
  const railStart = chatWindow.indexOf('<div ref={progressRailRef} className="progress-panel-rail">');
  const spacerStart = chatWindow.indexOf("{isMobile ? null : <div aria-hidden=\"true\" style={{ width: CHAT_MINIMAP_WIDTH, flexShrink: 0 }} />}");
  assert.ok(scrollStart >= 0 && railStart > scrollStart && spacerStart > railStart, "the desktop rail lives inside the scroll container, before the minimap spacer");
  // The scroll box keeps its full width (flex-1, no width-stealing flex-basis), so
  // the session scrollbar stays at its original right edge.
  assert.match(chatWindow.slice(scrollStart, railStart), /className="chat-transcript-scroll min-w-0 flex-1 overflow-x-hidden overflow-y-auto pt-4 \[scrollbar-gutter:stable\]"\s*style=\{\{ visibility: pendingScrollRestore \? "hidden" : undefined \}\}/);
  assert.doesNotMatch(chatWindow.slice(scrollStart, spacerStart), /flexBasis:/);

  // Desktop: a right rail inside the scroll layer, beside the message wrapper.
  assert.match(chatWindow, /const showsProgressRail = !panel && transcriptShown && progress !== null && !isMobile;/);
  assert.match(chatWindow, /<div className="progress-panel-layout">\s*<div className="progress-panel-messages">\s*<div ref=\{messageContentRef\}/);
  assert.match(chatWindow, /<div ref=\{progressRailRef\} className="progress-panel-rail">\s*<ProgressPanel progress=\{progress\} onOpenAnchor=\{jumpToProgressAnchor\} \/>\s*<\/div>/);
  // The composer column follows the rail's measured width so it keeps aligning
  // with the message column while the panel is shown and when it resizes.
  assert.match(chatWindow, /root\.style\.setProperty\("--chat-progress-rail", `\$\{rail\.getBoundingClientRect\(\)\.width\}px`\);/);
  // The transcript scroll box height is measured into --chat-scroll-height so
  // the panel's max height never exceeds half of the scrollable area.
  assert.match(chatWindow, /root\.style\.setProperty\("--chat-scroll-height", next\);/);
  assert.match(chatWindow, /root\.style\.removeProperty\("--chat-scroll-height"\);/);
  assert.match(css, /\.progress-panel \{[^}]*max-height: min\(420px, calc\(var\(--chat-scroll-height, 100dvh\) \/ 2\)\);/);
  assert.match(css, /@media \(max-width: 640px\) \{\s*\.progress-panel \{\s*width: min\(280px, 75vw\);\s*max-height: min\(340px, calc\(var\(--chat-scroll-height, 100dvh\) \/ 2\)\);/);
  assert.match(chatWindow, /className="relative flex min-h-0 flex-col" style=\{\{ marginRight: "var\(--chat-progress-rail, 0px\)" \}\}/);
  assert.doesNotMatch(chatWindow.slice(scrollStart, spacerStart), /progress-panel-inline/);

  // Mobile keeps the floating dock above the notices.
  const dockStart = chatWindow.indexOf('className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"');
  assert.ok(dockStart >= 0 && scrollStart > dockStart);
  const dock = chatWindow.slice(dockStart, scrollStart);
  assert.match(dock, /\{!panel && transcriptShown && progress && isMobile && \(/);
  assert.match(dock, /<ProgressPanel progress=\{progress\} onOpenAnchor=\{jumpToProgressAnchor\} \/>/);
  assert.match(dock, /gap: !panel && transcriptShown && progress && isMobile \? 10 : 0,/);

  // The floating notices keep clear of the rail on desktop, so a toast never
  // covers the panel or intercepts its controls.
  assert.match(chatWindow, /right: isMobile \? 0 : `calc\(\$\{CHAT_MINIMAP_WIDTH\}px \+ var\(--chat-progress-rail, 0px\)\)`,/);

  // The desktop rail is a flex row inside the scroll content, keeps the panel
  // opaque and spaced from edges, caps at 280px, shrinks first, collapses to the
  // 58px minimized circle rail, and wraps task titles.
  assert.match(css, /\.progress-panel-layout \{\s*display: flex;\s*align-items: flex-start;\s*width: 100%;\s*min-width: 0;/);
  assert.match(css, /\.progress-panel-messages \{\s*flex: 1 1 820px;\s*min-width: 0;\s*display: flex;\s*justify-content: center;/);
  assert.match(css, /\.progress-panel-rail \{[^}]*flex: 0 100 300px;[^}]*min-width: 200px;[^}]*max-width: 300px;[^}]*padding: 0 0 0 20px;/);
  assert.match(css, /\.progress-panel-rail:has\(\.progress-panel\.is-minimized\) \{\s*flex: 0 0 58px;\s*width: 58px;\s*min-width: 58px;\s*max-width: 58px;/);
  assert.match(css, /\.progress-panel-rail \.progress-panel \{\s*position: sticky;\s*top: 16px;\s*width: min\(280px, 100%\);\s*max-width: 100%;\s*opacity: 1;\s*transition: none;/);
  // Expanded and title-bar states are always opaque; only the minimized circle
  // is translucent at rest and becomes solid on hover/focus.
  assert.match(css, /\.progress-panel \{[^}]*opacity: 1;[^}]*transition: opacity 0\.16s ease;/);
  assert.match(css, /\.progress-panel\.is-minimized \{\s*opacity: 0\.7;\s*\}/);
  assert.match(css, /\.progress-panel\.is-minimized:hover,\s*\.progress-panel\.is-minimized:focus-within \{\s*opacity: 1;\s*\}/);
  assert.doesNotMatch(css, /\.progress-panel:hover,\s*\n\.progress-panel:focus-within/);
  assert.match(css, /\.progress-task\[data-progress-status="completed"\] \{\s*color: color-mix\(in srgb, var\(--text-dim\) 80%, transparent\);/);
  assert.doesNotMatch(css, /text-decoration: line-through/);
  assert.match(css, /\.progress-task-title \{[^}]*overflow-wrap: anywhere;[^}]*word-break: break-word;/);
  assert.match(css, /@media \(max-width: 640px\) \{\s*\.progress-panel \{\s*width: min\(280px, 75vw\);/);
});

test("progress task links jump the transcript to their anchor entry", () => {
  // Both panels receive the jump callback.
  assert.equal((chatWindow.match(/<ProgressPanel progress=\{progress\} onOpenAnchor=\{jumpToProgressAnchor\} \/>/g) ?? []).length, 2);

  // Loaded entries widen the rendered window and set the pending jump target.
  assert.match(chatWindow, /const \[pendingProgressJump, setPendingProgressJump\] = useState<string \| null>\(null\);/);
  assert.match(chatWindow, /const progressJumpControllerRef = useRef<AbortController \| null>\(null\);/);
  assert.match(chatWindow, /const jumpToProgressAnchor = useCallback\(\(entryId: string\) => \{/);
  assert.match(chatWindow, /const history = searchHistoryRef\.current;\s*if \(history\.entryIds\.includes\(entryId\)\) \{\s*setVisibleCount\(\(current\) => Math\.max\(current, renderedCountRef\.current\)\);\s*setPendingProgressJump\(entryId\);\s*return;/);
  assert.match(chatWindow, /if \(sessionBusy \|\| loadingOlderRef\.current\) return;/);
  assert.match(chatWindow, /if \(!history\.hasEarlierMessages \|\| !history\.historyCursor\) return;/);

  // Unloaded entries page older history sequentially with an AbortController
  // until a returned page holds the target; not found leaves the view alone.
  assert.match(chatWindow, /const controller = new AbortController\(\);\s*progressJumpControllerRef\.current = controller;\s*loadingOlderRef\.current = true;/);
  assert.match(chatWindow, /while \(hasMore && cursor && !controller\.signal\.aborted\) \{\s*const context = await loadOlderPage\(sid, cursor, \{ signal: controller\.signal \}\);/);
  assert.match(chatWindow, /loadedCount \+= context\.entryIds\.length;\s*if \(context\.entryIds\.includes\(entryId\)\) \{\s*found = true;\s*break;\s*\}/);
  assert.match(chatWindow, /if \(!found \|\| controller\.signal\.aborted \|\| sessionIdRef\.current !== sid\) return;\s*setVisibleCount\(\(current\) => Math\.max\(current, \(loadedCount \+ 200\) \* 2\)\);\s*setPendingProgressJump\(entryId\);/);
  assert.match(chatWindow, /finally \{\s*if \(progressJumpControllerRef\.current === controller\) \{\s*progressJumpControllerRef\.current = null;\s*loadingOlderRef\.current = false;\s*\}\s*\}/);
  // Session changes and unmount abort the jump and clear the pending target.
  assert.match(chatWindow, /const controller = progressJumpControllerRef\.current;\s*progressJumpControllerRef\.current = null;\s*controller\?\.abort\(\);\s*if \(controller\) loadingOlderRef\.current = false;\s*setPendingProgressJump\(null\);\s*\}, \[session\?\.id, activeLeafId\]\);/);

  // The layout effect waits for load, widens the window when needed, scrolls to
  // the entry and flashes it, then clears the target.
  assert.match(chatWindow, /if \(!pendingProgressJump\) return;\s*if \(!entryIds\.includes\(pendingProgressJump\)\) return;\s*const selector = `\[data-entry-id="\$\{CSS\.escape\(pendingProgressJump\)\}"\]`;/);
  assert.match(chatWindow, /const element = scrollContainerRef\.current\?\.querySelector<HTMLElement>\(selector\);/);
  assert.match(chatWindow, /if \(element\) \{\s*scrollToMessage\(element\);\s*element\.animate\(\[\s*\{ backgroundColor: "var\(--bg-selected\)" \},\s*\{ backgroundColor: "transparent" \},\s*\], \{ duration: 2500 \}\);\s*setPendingProgressJump\(null\);\s*return;\s*\}/);
  assert.match(chatWindow, /const rendered = renderedCountRef\.current;\s*if \(visibleCount < rendered\) \{\s*setVisibleCount\(\(current\) => Math\.max\(current, rendered\)\);\s*return;\s*\}\s*setPendingProgressJump\(null\);/);

  // A folded process group opens when a pending progress jump targets one of its entries.
  assert.equal((chatWindow.match(/pendingProgressJump && pendingProgressJump === entryIds\[processIdx\]/g) ?? []).length, 2);
  assert.match(chatWindow, /revealProcess \|\|= Boolean\(\s*\(pendingSearchScroll && pendingSearchScroll\.entryId === entryIds\[processIdx\]\)\s*\|\| \(pendingProgressJump && pendingProgressJump === entryIds\[processIdx\]\),/);
  assert.match(chatWindow, /revealProcess \|\|= Boolean\(\s*\(pendingSearchScroll && entryIds\[processIdx\] === pendingSearchScroll\.entryId && \(!searchBlock \|\| blocks\.includes\(searchBlock\)\)\)\s*\|\| \(pendingProgressJump && pendingProgressJump === entryIds\[processIdx\]\),/);
});
