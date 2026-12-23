import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatWindow = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const css = await readFile(new URL("../app/progress-panel.css", import.meta.url), "utf8");

test("desktop docks the progress panel beside the messages and mobile keeps the floating dock", () => {
  const scrollStart = chatWindow.indexOf("ref={scrollContainerRef}");
  const scrollClose = chatWindow.indexOf("</div>", chatWindow.indexOf("ref={messageContentRef}", scrollStart));
  assert.ok(scrollStart >= 0 && scrollClose > scrollStart, "the message content lives inside the scroll container");
  assert.match(chatWindow.slice(scrollStart, scrollClose), /flexBasis: `calc\(var\(--chat-content-max-width, 820px\) \+ \$\{CHAT_COLUMN_PADDING \* 2\}px\)`,\s*\}\}/);

  // Desktop: a sibling flex rail right of the scroll box, at the transcript's top-right.
  const railStart = chatWindow.indexOf('<div ref={progressRailRef} className="progress-panel-rail">');
  const spacerStart = chatWindow.indexOf("{isMobile ? null : <div aria-hidden=\"true\" style={{ width: CHAT_MINIMAP_WIDTH, flexShrink: 0 }} />}");
  assert.ok(railStart > scrollStart && spacerStart > railStart, "the desktop rail sits beside the transcript, before the minimap spacer");
  assert.match(chatWindow, /const showsProgressRail = !panel && transcriptShown && progress !== null && !isMobile;/);
  assert.match(chatWindow.slice(railStart, spacerStart), /<div ref=\{progressRailRef\} className="progress-panel-rail">\s*<ProgressPanel progress=\{progress\} \/>\s*<\/div>/);
  // The composer column follows the rail's measured width so it keeps aligning
  // with the message column while the panel is shown and when it resizes.
  assert.match(chatWindow, /root\.style\.setProperty\("--chat-progress-rail", `\$\{rail\.getBoundingClientRect\(\)\.width\}px`\);/);
  assert.match(chatWindow, /className="relative flex min-h-0 flex-col" style=\{\{ marginRight: "var\(--chat-progress-rail, 0px\)" \}\}/);
  assert.doesNotMatch(chatWindow.slice(scrollStart, railStart), /progress-panel-inline/);

  // Mobile keeps the floating dock above the notices.
  const dockStart = chatWindow.indexOf('className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"');
  assert.ok(dockStart >= 0 && scrollStart > dockStart);
  const dock = chatWindow.slice(dockStart, scrollStart);
  assert.match(dock, /\{!panel && transcriptShown && progress && isMobile && \(/);
  assert.match(dock, /<ProgressPanel progress=\{progress\} \/>/);
  assert.match(dock, /gap: !panel && transcriptShown && progress && isMobile \? 10 : 0,/);

  // The desktop rail caps the panel at 280px, gives way first as space tightens,
  // collapses to the minimized circle, and wraps task titles.
  assert.match(css, /\.progress-panel-rail \{[^}]*flex: 0 100 292px;[^}]*min-width: 192px;[^}]*max-width: 292px;/);
  assert.match(css, /\.progress-panel-rail:has\(\.progress-panel\.is-minimized\) \{\s*flex: 0 0 42px;/);
  assert.match(css, /\.progress-panel-rail \.progress-panel \{\s*width: min\(280px, 100%\);\s*max-width: 100%;/);
  assert.match(css, /\.progress-task-title \{[^}]*overflow-wrap: anywhere;[^}]*word-break: break-word;/);
  assert.match(css, /@media \(max-width: 640px\) \{\s*\.progress-panel \{\s*width: min\(280px, 50vw\);/);
});
