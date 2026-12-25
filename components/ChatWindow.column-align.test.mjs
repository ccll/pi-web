import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const chatWindow = await readFile(new URL("./ChatWindow.tsx", import.meta.url), "utf8");
const chatInput = await readFile(new URL("./ChatInput.tsx", import.meta.url), "utf8");

const constant = (name) => Number(chatWindow.match(new RegExp(`const ${name} = (\\d+);`))[1]);

test("the composer's column centres in the transcript's box, its scrollbar gutter included (#1991)", () => {
  // The transcript: a scroll container with a stable gutter and no side
  // padding of its own, the minimap beside it, 16px padding inside it, and
  // the column centred in what is left.
  const transcript = chatWindow.match(/ref=\{scrollContainerRef\}[\s\S]*?className="([^"]+)"/)[1].split(/\s+/);
  assert.ok(transcript.includes("[scrollbar-gutter:stable]"));
  assert.ok(!transcript.some((name) => /^(p|px|pl|pr|border|border-[lrx])(-|$)/.test(name)), "border box less content box must be the gutter alone");
  assert.match(chatWindow, /ref=\{scrollContainerRef\}[\s\S]*?<div style=\{\{ minWidth: 0, padding: `0 \$\{CHAT_COLUMN_PADDING\}px` \}\}>/);

  // The minimap's room stays while it hides, so the box does not depend on
  // whether the transcript scrolls yet: a short session's column sat 18px
  // right of the composer's.
  assert.match(chatWindow, /\{isMobile \? null : <div aria-hidden="true" style=\{\{ width: CHAT_MINIMAP_WIDTH, flexShrink: 0 \}\} \/>\}/);

  // ChatWindow measures that gutter onto its root, an ancestor of the composer.
  assert.match(chatWindow, /<div\s+ref=\{chatRootRef\}\s+className="chat-content /);
  assert.match(chatWindow, /observer\.observe\(container\);/);
  assert.match(chatWindow, /const next = `\$\{Math\.max\(0, border - content\)\}px`;/);
  assert.match(chatWindow, /root\.style\.setProperty\("--chat-scrollbar", next\);/);
  assert.match(chatWindow, /root\.style\.removeProperty\("--chat-scrollbar"\);/);

  // The composer's right padding is the transcript's whole right side: its
  // padding, the minimap on a desktop, and the gutter. Without the gutter its
  // column sat half a scrollbar right of the transcript's, or a whole one past
  // its right edge once the window is narrower than the column's max width.
  const padding = chatInput.match(/paddingRight: compact \? 0 : `calc\(\$\{isMobile \? (\d+) : (\d+)\}px \+ var\(--chat-scrollbar, 0px\)\)`/);
  assert.ok(padding, "the composer's right padding adds --chat-scrollbar");
  assert.equal(Number(padding[1]), constant("CHAT_COLUMN_PADDING"));
  assert.equal(Number(padding[2]), constant("CHAT_COLUMN_PADDING") + constant("CHAT_MINIMAP_WIDTH"));
  assert.match(chatInput, /padding: compact \? 0 : "0 16px 8px",/);

  // The transcript navigation rail overlays the transcript row's right edge, on
  // the same box: its minimap room, the scrollbar gutter and the column padding,
  // its bottom flush with the transcript scroll box's bottom.
  // A phone has no minimap and hugs its own right edge so it clears bubble text.
  const rowStart = chatWindow.indexOf('<div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">');
  const spacerStart = chatWindow.indexOf('{isMobile ? null : <div aria-hidden="true" style={{ width: CHAT_MINIMAP_WIDTH, flexShrink: 0 }} />}');
  const navStart = chatWindow.indexOf('<div className={`chat-transcript-nav');
  const composerStart = chatWindow.indexOf('<div className="relative flex min-h-0 flex-col"');
  assert.ok(rowStart >= 0 && spacerStart > rowStart && navStart > spacerStart && composerStart > navStart, "the navigation rail lives in the transcript row, after the minimap spacer");
  assert.match(
    chatWindow.slice(spacerStart, composerStart),
    /position: "absolute",\s*bottom: 0,\s*right: isMobile \? 4 : `calc\(\$\{CHAT_MINIMAP_WIDTH\}px \+ var\(--chat-scrollbar, 0px\) \+ \$\{CHAT_COLUMN_PADDING\}px\)`,\s*display: "flex",\s*flexDirection: "column",\s*alignItems: "center",\s*pointerEvents: "none",\s*zIndex: 20,/
  );
});

test("the navigation rail orders top, previous, next, bottom with dividers around the user-message pair", () => {
  const navStart = chatWindow.indexOf('<div className={`chat-transcript-nav');
  const navEnd = chatWindow.indexOf("</>}", navStart);
  assert.ok(navStart >= 0 && navEnd > navStart);
  const nav = chatWindow.slice(navStart, navEnd);
  const titles = (text) => [...text.matchAll(/title=\{\s*t\("(chat\.[^"]+)"\)\s*\}/g)].map((match) => match[1]);

  assert.deepEqual(titles(nav), ["chat.jumpToTop", "chat.previousUserMessage", "chat.nextUserMessage", "chat.jumpToBottom"]);
  const separators = nav.match(/<span\s+className="chat-transcript-nav-separator"[^>]*\/>/g) ?? [];
  assert.equal(separators.length, 2, "two dividers around the user-message pair");

  const groups = nav.split(/<span\s+className="chat-transcript-nav-separator"[^>]*\/>/).map(titles);
  assert.deepEqual(groups, [
    ["chat.jumpToTop"],
    ["chat.previousUserMessage", "chat.nextUserMessage"],
    ["chat.jumpToBottom"],
  ]);
});

test("the minimap's rail runs the chat's full height, beside the composer too (#2088)", () => {
  // On the chat's root, not in the transcript's row: it reached only down to
  // the composer, and the room the composer keeps beside it was empty.
  assert.match(chatWindow, /const showsMinimapRail = !isMobile && !isEmptyNew;/);
  assert.match(chatWindow, /\{showsMinimapRail && \(\s*<div style=\{\{ position: "absolute", top: 0, right: 0, bottom: 0, display: "flex", width: CHAT_MINIMAP_WIDTH \}\}>\s*\{pendingScrollRestore \? null : \(\s*<ChatMinimap/);
  // An extension's status shelf spans the chat's width: it stops at the rail.
  assert.match(chatWindow, /marginRight: showsMinimapRail \? CHAT_MINIMAP_WIDTH : 0 \}\}>\s*<ExtensionStatusBar/);
});
