// The panel's data layer: one session in, the whole Context-tab model out.
//
// Everything here runs in the extension's process (Node), never in the card's sandboxed frame,
// so the card stays a pure renderer of `PanelProps`. Two rules hold throughout:
//   - measured = provider usage; estimated = chars/4, images at 1200 tokens, always marked ≈.
//   - one replay of the branch produces the per-request windows, the live window, the events and
//     the browser's items, so no two cards can disagree about the same session.

import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { shortenText, sliceText } from "../text-cut";

export type Category =
  | "system"
  | "skills"
  | "tools"
  | "injected"
  | "user"
  | "assistant"
  | "toolCalls"
  | "toolResults"
  | "images";

export const CATEGORIES: readonly Category[] = [
  "system",
  "skills",
  "tools",
  "injected",
  "user",
  "assistant",
  "toolCalls",
  "toolResults",
  "images",
];

/** The billed split dsh's Token Stats shows: tool calls fold their results in at the card. */
export const BILLED: readonly Category[] = [
  "system",
  "skills",
  "tools",
  "injected",
  "user",
  "toolCalls",
  "toolResults",
  "assistant",
];

export interface Bucket {
  key: Category;
  tokens: number;
}

export interface Step {
  i: number;
  ts: number;
  turn: number;
  prompt: number;
  fresh: number;
  cache: number;
  output: number;
  reasoning: number | null;
  cost: number;
  jump: number | null;
  spanMs: number | null;
  /** ≈ tokens of this request's window, per CATEGORIES. */
  cats: number[];
  user: string | null;
  reply: string | null;
  tools: string[];
  /** What newly entered this request, one short label. */
  entered: string | null;
  flags: string[];
}

export interface Item {
  /** Position in the window; also the card's expansion key. */
  key: string;
  cat: Category;
  label: string;
  meta: string | null;
  tokens: number;
  body: string | null;
  /** The request that first carried it. */
  step: number;
}

export type EventKind = "compaction" | "model" | "thinking" | "edit" | "usage";

export interface PanelEvent {
  step: number;
  kind: EventKind;
  ts: number;
  value: string | null;
  tokensBefore: number | null;
  delta: number | null;
}

export interface CategoryDiff {
  cat: Category;
  delta: number;
  added: number;
  removed: number;
}

export interface FileOp {
  path: string;
  reads: number;
  writes: number;
  searches: number;
  added: number;
  removed: number;
  lastStep: number;
  ops: { kind: "read" | "write" | "edit" | "search"; step: number; ok: boolean; note: string }[];
}

export interface CommandRun {
  command: string;
  program: string;
  step: number;
  ok: boolean;
  exitCode: number | null;
  ms: number | null;
  note: string;
}

export interface PanelProps {
  v: 2;
  at: number;
  session: { id: string; name: string | null; cwd: string };
  model: { id: string; provider: string; contextWindow: number; maxOutput: number };
  thinking: string | null;
  usage: { tokens: number | null; percent: number | null };
  compaction: { enabled: boolean; reserve: number } | null;
  current: { buckets: Bucket[]; total: number };
  tokens: {
    prompt: number;
    fresh: number;
    cacheRead: number;
    cacheWrite: number;
    output: number;
    reasoning: number;
    total: number;
    cost: number;
    cacheHit: number | null;
    promptShares: { key: Category; share: number }[];
    outputShares: { key: "reasoning" | "answer" | "toolCalls"; share: number }[];
  };
  stats: {
    turns: number;
    steps: number;
    inputs: number;
    toolCalls: number;
    toolErrors: number;
    compactions: number;
    modelSwitches: number;
    cost: number;
    activeMs: number;
    elapsedMs: number;
  };
  timing: { modelMs: number; toolMs: number; otherMs: number; modelCalls: number; toolRuns: number };
  steps: Step[];
  droppedSteps: number;
  events: PanelEvent[];
  files: FileOp[];
  commands: CommandRun[];
  browser: {
    selected: number | null;
    label: string;
    items: Item[];
    total: number;
    truncated: boolean;
    diffs: CategoryDiff[];
    /** True when the request's makeup had to be folded from what still exists. */
    approximate: boolean;
  };
}

export interface ToolDeclaration {
  name: string;
  description?: string;
  parameters?: unknown;
}

export interface PanelInput {
  now: number;
  session: { id: string; name: string | null; cwd: string };
  model: { id: string; provider: string; contextWindow: number; maxOutput: number };
  thinking: string | null;
  usage: { tokens: number | null; percent: number | null };
  compaction: { enabled: boolean; reserve: number } | null;
  branch: readonly SessionEntry[];
  tools: readonly ToolDeclaration[];
  /** The request the browser shows; null means the live window. */
  selected?: number | null;
}

// --- limits: native payload, no message boundary -----------------------------------------
//
// The extension shipped `PanelProps` over `pi-web/v1`'s 64 KiB message, so it kept 64 steps and
// an 8 KB browser on purpose. A native route answers a plain HTTP response (gzip when large),
// so the caps exist only to keep one response reasonable, not to fit a message.

const MAX_STEPS = 500;
const MAX_EVENTS = 200;
const MAX_FILES = 200;
const MAX_COMMANDS = 200;
const EXCERPT = 160;
const COMMAND_CHARS = 400;
/** Shared body budget for the browser's rows; every row with content gets a preview. */
const BROWSER_BYTES = 512_000;
/** Window rows listed in the browser; typical windows fit whole, the body budget still caps text. */
const BROWSER_ITEMS = 1_000;
const ITEM_BODY_CHARS = 4_000;
/** Prompt scaffolding keeps its text first; the rest share what is left fairly. */
const BROWSER_FULL_CATS: ReadonlySet<Category> = new Set(["system", "skills", "tools"]);
const OPS_PER_FILE = 12;

const IMAGE_CHARS = 4800;
const CHARS_PER_TOKEN = 4;

function estimate(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

function excerpt(text: string, limit = EXCERPT): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return shortenText(flat, limit);
}

// --- content blocks ------------------------------------------------------------------------

interface Block {
  type?: unknown;
  text?: unknown;
  thinking?: unknown;
  name?: unknown;
  arguments?: unknown;
  id?: unknown;
}

interface Measured {
  chars: number;
  tokens: number;
  text: string;
  thinking: string;
  /** Chars charged to image blocks alone (each image is 1200 tokens). */
  imageChars: number;
  images: number;
  toolNames: string[];
}

function isBlock(value: unknown): value is Block {
  return typeof value === "object" && value !== null;
}

function blocksOf(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content.filter(isBlock) : [];
}

function measure(content: unknown): Measured {
  const result: Measured = { chars: 0, tokens: 0, text: "", thinking: "", imageChars: 0, images: 0, toolNames: [] };
  for (const block of blocksOf(content)) {
    if (block.type === "text" && typeof block.text === "string") {
      result.chars += block.text.length;
      result.text += block.text;
    } else if (block.type === "thinking" && typeof block.thinking === "string") {
      result.chars += block.thinking.length;
      result.thinking += block.thinking;
    } else if (block.type === "toolCall") {
      const name = typeof block.name === "string" ? block.name : "tool";
      const args = typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? {});
      result.chars += name.length + args.length;
      result.toolNames.push(name);
    } else if (block.type === "image") {
      result.chars += IMAGE_CHARS;
      result.imageChars += IMAGE_CHARS;
      result.images += 1;
    }
  }
  result.tokens = estimate(result.chars);
  return result;
}

// --- usage ---------------------------------------------------------------------------------

interface StepUsage {
  prompt: number;
  fresh: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  hasReasoning: boolean;
  cost: number;
}

function usageOf(value: unknown): StepUsage | null {
  if (typeof value !== "object" || value === null) return null;
  const usage = value as Record<string, unknown>;
  const cost = typeof usage.cost === "object" && usage.cost !== null ? (usage.cost as Record<string, unknown>) : null;
  const number = (input: unknown): number => (typeof input === "number" && Number.isFinite(input) ? input : 0);
  const input = number(usage.input);
  const cacheRead = number(usage.cacheRead);
  const cacheWrite = number(usage.cacheWrite);
  return {
    prompt: input + cacheRead + cacheWrite,
    fresh: input + cacheWrite,
    cacheRead,
    cacheWrite,
    output: number(usage.output),
    reasoning: number(usage.reasoning),
    hasReasoning: typeof usage.reasoning === "number" && Number.isFinite(usage.reasoning),
    cost: cost === null ? 0 : number(cost.total),
  };
}

// --- tools and files -----------------------------------------------------------------------

interface FileCall {
  kind: "read" | "write" | "edit" | "search";
  path: string;
  added: number;
  removed: number;
}

const FILE_TOOLS: Record<string, FileCall["kind"]> = {
  read: "read",
  write: "write",
  edit: "edit",
  grep: "search",
  find: "search",
  ls: "search",
};

function lineCount(value: unknown): number {
  return typeof value === "string" ? value.split("\n").length : 0;
}

/** A tool call's effect on one file, read defensively; tools with no path are not file ops. */
function fileCallOf(name: string, args: unknown): FileCall | null {
  const kind = FILE_TOOLS[name];
  if (kind === undefined) return null;
  const record = typeof args === "object" && args !== null ? (args as Record<string, unknown>) : {};
  const path = typeof record.path === "string" ? record.path : "";
  if (!path) return null;
  if (kind === "write") return { kind, path, added: lineCount(record.content), removed: 0 };
  if (kind === "edit") return { kind, path, added: lineCount(record.newText), removed: lineCount(record.oldText) };
  return { kind, path, added: 0, removed: 0 };
}

function programOf(command: string): string {
  const trimmed = command.trim().replace(/^(sudo|env|time|nohup)\s+/, "");
  const first = trimmed.split(/\s+/)[0] ?? "";
  return first.split("/").pop() || first || "?";
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

// --- the replay ----------------------------------------------------------------------------

interface Elem {
  cat: Category;
  tokens: number;
  chars: number;
  label: string;
  meta: string | null;
  /** What kind of content it is; the card renders every body as preformatted text. */
  kind: "text" | "thinking" | "json" | "tool" | "image" | "summary";
  body: string;
  /** Index into the branch; -1 for the prompt's own elements. */
  entry: number;
  /** The request that first carried it. */
  step: number;
}

interface Snapshot {
  start: number;
  end: number;
  prefix: Elem | null;
  promptGeneration: number;
}

interface Totals {
  output: number;
  reasoning: number;
  cost: number;
  hasReasoning: boolean;
  cacheWrite: number;
}

interface FileAccumulator {
  path: string;
  reads: number;
  writes: number;
  searches: number;
  added: number;
  removed: number;
  lastStep: number;
  ops: FileOp["ops"];
}

function zeros(): number[] {
  return CATEGORIES.map(() => 0);
}

function addTo(cats: number[], counts: number[], elem: Elem): void {
  const at = CATEGORIES.indexOf(elem.cat);
  if (at < 0) return;
  cats[at] += elem.tokens;
  counts[at] += 1;
}

// --- system prompt sections ----------------------------------------------------------------

interface Section {
  name: string;
  text: string;
}

function replaySections(branch: readonly SessionEntry[]): Section[] {
  const sections = new Map<string, string>();
  for (const entry of branch) {
    if (entry.type !== "message" || entry.message.role !== "system") continue;
    const message = entry.message as { sections?: unknown; content?: unknown };
    if (typeof message.sections === "object" && message.sections !== null) {
      for (const [name, value] of Object.entries(message.sections as Record<string, unknown>)) {
        if (typeof value === "string") sections.set(name, value);
        else if (value === null) sections.delete(name);
      }
    } else if (typeof message.content === "string" && message.content.trim()) {
      sections.set("prompt", message.content);
    }
  }
  return [...sections.entries()].map(([name, text]) => ({ name, text }));
}

function sectionCategory(name: string): Category {
  const lower = name.toLowerCase();
  if (lower.includes("skill")) return "skills";
  if (lower.includes("tool")) return "tools";
  return "system";
}

function toolSchemaBody(tool: ToolDeclaration): string {
  return `${tool.name}\n${tool.description ?? ""}\n${JSON.stringify(tool.parameters ?? { type: "object", properties: {} }, null, 2)}`;
}

export function buildPanel(input: PanelInput): PanelProps {
  const branch = input.branch;
  const sections = replaySections(branch);
  const elements: Elem[] = [];
  const steps: Step[] = [];
  const events: PanelEvent[] = [];
  const files = new Map<string, FileAccumulator>();
  const commands: CommandRun[] = [];
  const totals: Totals = { output: 0, reasoning: 0, cost: 0, hasReasoning: false, cacheWrite: 0 };
  const counts = { inputs: 0, toolCalls: 0, toolErrors: 0, compactions: 0, modelSwitches: 0 };
  const promptChars = new Map<Category, number>();
  const outputChars = { reasoning: 0, answer: 0, toolCalls: 0 };
  const timing = { modelMs: 0, toolMs: 0, otherMs: 0, modelCalls: 0, toolRuns: 0 };
  const windows = new Map<number, Snapshot>();
  const pendingFlags: string[] = [];

  let start = 0;
  let prefix: Elem | null = null;
  let promptGeneration = 0;
  let turn = -1;
  let turnUserText: string | null = null;
  let lastMessageTs: number | null = null;
  let lastStepTs: number | null = null;
  let collected: string[] = [];
  let promptElements: Elem[] = [];
  const calls = new Map<string, { name: string; args: unknown; step: number; ts: number }>();

  const rebuildPrompt = (): void => {
    promptGeneration += 1;
    promptElements = [];
    for (const section of sections) {
      const elem: Elem = {
        cat: sectionCategory(section.name),
        tokens: estimate(section.text.length),
        chars: section.text.length,
        label: section.name,
        meta: `${section.text.length.toLocaleString("en-US")} chars`,
        kind: "text",
        body: section.text,
        entry: -1,
        step: steps.length,
      };
      promptElements.push(elem);
    }
    for (const tool of input.tools) {
      const body = toolSchemaBody(tool);
      const elem: Elem = {
        cat: "tools",
        tokens: estimate(body.length),
        chars: body.length,
        label: tool.name,
        meta: "schema",
        kind: "json",
        body,
        entry: -1,
        step: steps.length,
      };
      promptElements.push(elem);
    }
  };
  rebuildPrompt();

  const elementsAt = (snapshot: Snapshot): Elem[] => [
    ...promptElements,
    ...(snapshot.prefix ? [snapshot.prefix] : []),
    ...elements.slice(snapshot.start, snapshot.end),
  ];

  const sumsAt = (snapshot: Snapshot): { cats: number[]; counts: number[] } => {
    const cats = zeros();
    const itemCounts = zeros();
    for (const elem of elementsAt(snapshot)) addTo(cats, itemCounts, elem);
    return { cats, counts: itemCounts };
  };

  const pushElement = (elem: Omit<Elem, "step">): Elem => {
    const withStep: Elem = { ...elem, step: steps.length };
    elements.push(withStep);
    return withStep;
  };

  const recordStep = (message: { timestamp?: number; model?: string }, usage: StepUsage, toolNames: string[]): void => {
    const snapshot: Snapshot = { start, end: elements.length, prefix, promptGeneration };
    const sums = sumsAt(snapshot);
    const ts = typeof message.timestamp === "number" ? message.timestamp : input.now;
    const previous = steps[steps.length - 1];
    const prompt = usage.prompt;
    steps.push({
      i: steps.length,
      ts,
      turn: Math.max(0, turn),
      prompt,
      fresh: usage.fresh,
      cache: usage.cacheRead,
      output: usage.output,
      reasoning: usage.hasReasoning ? usage.reasoning : null,
      cost: usage.cost,
      jump: previous ? prompt - previous.prompt : null,
      spanMs: lastStepTs === null ? null : Math.max(0, ts - lastStepTs),
      cats: sums.cats,
      user: turnUserText === null ? null : excerpt(turnUserText),
      reply: null,
      tools: toolNames,
      entered: collected.length === 0 ? null : collected.join(" · "),
      flags: pendingFlags.splice(0, pendingFlags.length),
    });
    windows.set(steps.length - 1, snapshot);
    // The model ran from the last message that entered the window to this reply.
    if (lastMessageTs !== null && ts > lastMessageTs) {
      timing.modelMs += ts - lastMessageTs;
      timing.modelCalls += 1;
    }
    totals.output += usage.output;
    if (usage.hasReasoning) {
      totals.reasoning += usage.reasoning;
      totals.hasReasoning = true;
    }
    totals.cost += usage.cost;
    totals.cacheWrite += usage.cacheWrite;
    collected = [];
    lastStepTs = ts;
    lastMessageTs = ts;
  };

  for (let entryIndex = 0; entryIndex < branch.length; entryIndex += 1) {
    const entry = branch[entryIndex];

    if (entry.type === "message") {
      const message = entry.message as {
        role: string;
        content?: unknown;
        timestamp?: number;
        model?: string;
        usage?: unknown;
        toolCallId?: string;
        toolName?: string;
        isError?: boolean;
        command?: string;
        output?: string;
        exitCode?: number;
        cancelled?: boolean;
        excludeFromContext?: boolean;
      };
      const ts = typeof message.timestamp === "number" ? message.timestamp : Date.parse(entry.timestamp) || input.now;
      if (ts > 0 && message.role !== "assistant") lastMessageTs = ts;

      switch (message.role) {
        case "system":
          rebuildPrompt();
          break;
        case "user": {
          const measured = measure(message.content);
          turn += 1;
          turnUserText = measured.text;
          counts.inputs += 1;
          const hasText = measured.text.trim().length > 0;
          if (measured.images > 0) {
            const images = pushElement({
              cat: "images",
              tokens: estimate(measured.imageChars),
              chars: measured.imageChars,
              label: `${measured.images} image(s)`,
              meta: "1200 each",
              kind: "image",
              body: "",
              entry: entryIndex,
            });
            collected.push(`images ≈${images.tokens}`);
          }
          if (hasText || measured.images === 0) {
            const textChars = measured.chars - measured.imageChars;
            const elem = pushElement({
              cat: "user",
              tokens: estimate(textChars),
              chars: textChars,
              label: hasText ? excerpt(measured.text) : "empty",
              meta: null,
              kind: "text",
              body: measured.text,
              entry: entryIndex,
            });
            collected.push(`user ≈${elem.tokens}`);
          }
          break;
        }
        case "assistant": {
          const measured = measure(message.content);
          const hasBody = measured.text.trim().length > 0 || measured.thinking.trim().length > 0;
          if (hasBody) {
            const thinking = measured.thinking.trim().length > 0;
            pushElement({
              cat: "assistant",
              tokens: measured.tokens,
              chars: measured.chars,
              label: excerpt(measured.text || measured.thinking),
              meta: thinking ? "thinking" : null,
              kind: thinking ? "thinking" : "text",
              body: thinking ? measured.thinking : measured.text,
              entry: entryIndex,
            });
            outputChars.answer += measured.text.length;
            outputChars.reasoning += measured.thinking.length;
          }
          for (const block of blocksOf(message.content)) {
            if (block.type !== "toolCall") continue;
            const name = typeof block.name === "string" ? block.name : "tool";
            const rawArgs = typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? {});
            const callId = typeof block.id === "string" ? block.id : `${entryIndex}:${counts.toolCalls}`;
            const elem = pushElement({
              cat: "toolCalls",
              tokens: estimate(name.length + rawArgs.length),
              chars: name.length + rawArgs.length,
              label: `${name} ${excerpt(rawArgs, 60)}`,
              meta: "call",
              kind: "tool",
              body: rawArgs,
              entry: entryIndex,
            });
            outputChars.toolCalls += rawArgs.length;
            counts.toolCalls += 1;
            calls.set(callId, { name, args: block.arguments, step: steps.length, ts });
            collected.push(`${name} call ≈${elem.tokens}`);
            if (name === "skill") pendingFlags.push("skill");
            const file = fileCallOf(name, block.arguments);
            if (file !== null) {
              const acc = files.get(file.path) ?? { path: file.path, reads: 0, writes: 0, searches: 0, added: 0, removed: 0, lastStep: steps.length, ops: [] };
              if (file.kind === "read") acc.reads += 1;
              if (file.kind === "search") acc.searches += 1;
              if (file.kind === "write" || file.kind === "edit") acc.writes += 1;
              acc.added += file.added;
              acc.removed += file.removed;
              acc.lastStep = steps.length;
              acc.ops.push({
                kind: file.kind,
                step: steps.length,
                ok: true,
                note: file.kind === "edit" ? `+${file.added}/−${file.removed}` : file.kind === "write" ? `+${file.added}` : "",
              });
              files.set(file.path, acc);
            }
            const command = name === "bash" && typeof block.arguments === "object" && block.arguments !== null
              ? stringField(block.arguments as Record<string, unknown>, "command")
              : null;
            if (command !== null) {
              commands.push({ command: excerpt(command, COMMAND_CHARS), program: programOf(command), step: steps.length, ok: true, exitCode: null, ms: null, note: "running" });
            }
          }
          const usage = usageOf(message.usage);
          if (usage !== null) recordStep(message, usage, measured.toolNames);
          break;
        }
        case "toolResult": {
          const measured = measure(message.content);
          if (measured.images > 0) {
            const images = pushElement({
              cat: "images",
              tokens: estimate(measured.imageChars),
              chars: measured.imageChars,
              label: `${measured.images} image(s)`,
              meta: "tool result",
              kind: "image",
              body: "",
              entry: entryIndex,
            });
            collected.push(`images ≈${images.tokens}`);
          }
          const toolName = typeof message.toolName === "string" ? message.toolName : "tool";
          const isError = message.isError === true;
          const cat: Category = toolName === "skill" ? "skills" : "toolResults";
          const textChars = measured.chars - measured.imageChars;
          const elem = pushElement({
            cat,
            tokens: estimate(textChars),
            chars: textChars,
            label: `${toolName} ${isError ? "error" : "result"}`,
            meta: excerpt(measured.text, 60) || null,
            kind: "tool",
            body: measured.text,
            entry: entryIndex,
          });
          if (isError) counts.toolErrors += 1;
          const callId = typeof message.toolCallId === "string" ? message.toolCallId : "";
          const called = calls.get(callId);
          if (called !== undefined) {
            const elapsed = ts - called.ts;
            if (elapsed > 0 && elapsed < 3_600_000) {
              timing.toolMs += elapsed;
              timing.toolRuns += 1;
            }
            for (const run of commands) {
              if (run.step === called.step && run.note === "running") {
                run.ok = !isError;
                run.ms = elapsed > 0 ? elapsed : null;
                run.note = isError ? "failed" : "ok";
                break;
              }
            }
            const file = fileCallOf(called.name, called.args);
            if (file !== null) {
              const acc = files.get(file.path);
              const lastOp = acc?.ops[acc.ops.length - 1];
              if (lastOp !== undefined) lastOp.ok = !isError;
            }
          }
          collected.push(`${toolName} ≈${elem.tokens}${isError ? " (error)" : ""}`);
          break;
        }
        case "bashExecution": {
          const command = typeof message.command === "string" ? message.command : "";
          const output = typeof message.output === "string" ? message.output : "";
          const exitCode = typeof message.exitCode === "number" ? message.exitCode : null;
          const ok = exitCode === null ? message.cancelled !== true : exitCode === 0;
          commands.push({
            command: excerpt(command, COMMAND_CHARS),
            program: programOf(command),
            step: steps.length,
            ok,
            exitCode,
            ms: null,
            note: message.cancelled === true ? "cancelled" : ok ? "ok" : `exit ${exitCode ?? "?"}`,
          });
          if (message.excludeFromContext !== true) {
            const text = `${command}\n${output}`;
            pushElement({
              cat: "injected",
              tokens: estimate(text.length),
              chars: text.length,
              label: `! ${excerpt(command, 60)}`,
              meta: exitCode === null ? null : `exit ${exitCode}`,
              kind: "tool",
              body: text,
              entry: entryIndex,
            });
          }
          break;
        }
        case "custom": {
          const measured = measure(message.content);
          const elem = pushElement({
            cat: "injected",
            tokens: measured.tokens,
            chars: measured.chars,
            label: excerpt(measured.text) || "injected",
            meta: "custom",
            kind: "text",
            body: measured.text,
            entry: entryIndex,
          });
          collected.push(`injected ≈${elem.tokens}`);
          break;
        }
        default:
          break;
      }
      continue;
    }

    if (entry.type === "compaction") {
      counts.compactions += 1;
      const summaryElem: Elem = {
        cat: "injected",
        tokens: estimate(entry.summary.length),
        chars: entry.summary.length,
        label: "compaction summary",
        meta: `before ≈${entry.tokensBefore}`,
        kind: "summary",
        body: entry.summary,
        entry: entryIndex,
        step: steps.length,
      };
      prefix = summaryElem;
      const kept = branch.findIndex((item) => item.id === entry.firstKeptEntryId);
      if (kept >= 0) {
        const firstKept = elements.findIndex((elem) => elem.entry >= kept);
        start = firstKept < 0 ? elements.length : Math.max(start, firstKept);
      }
      events.push({
        step: steps.length,
        kind: "compaction",
        ts: Date.parse(entry.timestamp) || input.now,
        value: "compaction",
        tokensBefore: entry.tokensBefore,
        delta: null,
      });
      pendingFlags.push("compaction");
      continue;
    }

    if (entry.type === "branch_summary") {
      prefix = {
        cat: "injected",
        tokens: estimate(entry.summary.length),
        chars: entry.summary.length,
        label: "branch summary",
        meta: null,
        kind: "summary",
        body: entry.summary,
        entry: entryIndex,
        step: steps.length,
      };
      events.push({ step: steps.length, kind: "compaction", ts: Date.parse(entry.timestamp) || input.now, value: "branch summary", tokensBefore: null, delta: null });
      pendingFlags.push("compaction");
      continue;
    }

    if (entry.type === "model_change") {
      counts.modelSwitches += 1;
      events.push({ step: steps.length, kind: "model", ts: Date.parse(entry.timestamp) || input.now, value: `${entry.provider}/${entry.modelId}`, tokensBefore: null, delta: null });
      pendingFlags.push("model");
      continue;
    }

    if (entry.type === "thinking_level_change") {
      events.push({ step: steps.length, kind: "thinking", ts: Date.parse(entry.timestamp) || input.now, value: entry.thinkingLevel, tokensBefore: null, delta: null });
      pendingFlags.push("thinking");
      continue;
    }

    if (entry.type === "context_edit") {
      const replacement = entry.replacement === null ? null : measure(entry.replacement.content);
      events.push({
        step: steps.length,
        kind: "edit",
        ts: Date.parse(entry.timestamp) || input.now,
        value: replacement === null ? "omitted" : excerpt(replacement.text, 60),
        tokensBefore: null,
        delta: null,
      });
      pendingFlags.push("edit");
      continue;
    }

    if (entry.type === "custom_message") {
      const measured = measure(entry.content);
      const elem = pushElement({
        cat: "injected",
        tokens: measured.tokens,
        chars: measured.chars,
        label: excerpt(measured.text) || entry.customType,
        meta: entry.customType,
        kind: "text",
        body: measured.text,
        entry: entryIndex,
      });
      collected.push(`injected ≈${elem.tokens}`);
      continue;
    }

    if (entry.type === "usage") {
      const usage = usageOf((entry as { usage?: unknown }).usage);
      if (usage !== null) totals.cost += usage.cost;
      continue;
    }
  }

  // The reply prose each request produced, for the brief and the tooltip.
  const replyCursor = { index: 0 };
  for (const entry of branch) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const entryTs = Date.parse(entry.timestamp);
    const ts = entry.message.timestamp ?? (Number.isFinite(entryTs) ? entryTs : input.now);
    while (replyCursor.index + 1 < steps.length && steps[replyCursor.index + 1].ts <= ts) replyCursor.index += 1;
    const step = steps[replyCursor.index];
    if (step === undefined) continue;
    const measured = measure(entry.message.content);
    if (measured.text.trim()) step.reply = excerpt(measured.text);
  }

  const live: Snapshot = { start, end: elements.length, prefix, promptGeneration };
  const liveSums = sumsAt(live);
  const buckets: Bucket[] = CATEGORIES.map((cat, index) => ({ key: cat, tokens: liveSums.cats[index] })).filter((bucket) => bucket.tokens > 0);
  const total = buckets.reduce((sum, bucket) => sum + bucket.tokens, 0);

  const shown = steps.slice(-MAX_STEPS);
  const droppedSteps = Math.max(0, steps.length - shown.length);

  // The browser shows the picked request, or the live window.
  const selected = input.selected ?? null;
  const snapshot = selected === null ? live : windows.get(selected) ?? live;
  const items: Item[] = elementsAt(snapshot).map((elem, index) => ({
    key: String(index),
    cat: elem.cat,
    label: excerpt(elem.label, 64),
    meta: elem.meta === null ? null : excerpt(elem.meta, 40),
    tokens: elem.tokens,
    body: elem.body || null,
    step: elem.step,
  }));

  // Every row is worth showing; bodies are the expensive part, so they get a shared budget.
  // Prompt scaffolding (system prompt sections, skills, tool schemas) takes its full text up to
  // ITEM_BODY_CHARS first; the rest share what is left evenly so every row opens with content,
  // then any leftover from short rows grows the cut ones.
  const kept: Item[] = items.slice(0, BROWSER_ITEMS);
  let truncated = items.length > kept.length;
  const raw = kept.map((item) => item.body);
  const lengths = raw.map((body) => (body === null ? 0 : body.length));
  const limits = new Array<number>(kept.length).fill(0);
  let remaining = BROWSER_BYTES;
  for (let index = 0; index < kept.length; index += 1) {
    if (!BROWSER_FULL_CATS.has(kept[index].cat) || raw[index] === null) continue;
    const take = Math.min(lengths[index], ITEM_BODY_CHARS, remaining);
    limits[index] = take;
    remaining -= take;
  }
  const rest = kept.map((_, index) => index).filter((index) => raw[index] !== null && limits[index] === 0);
  if (rest.length > 0 && remaining > 0) {
    const share = Math.min(ITEM_BODY_CHARS, Math.floor(remaining / rest.length));
    if (share > 0) {
      for (const index of rest) {
        const take = Math.min(lengths[index], share, remaining);
        limits[index] = take;
        remaining -= take;
      }
    }
  }
  while (remaining > 0) {
    const cut = kept.map((_, index) => index).filter((index) => raw[index] !== null && limits[index] < Math.min(lengths[index], ITEM_BODY_CHARS));
    if (cut.length === 0) break;
    const extra = Math.max(1, Math.floor(remaining / cut.length));
    let grew = false;
    for (const index of cut) {
      if (remaining <= 0) break;
      const headroom = Math.min(lengths[index], ITEM_BODY_CHARS) - limits[index];
      const add = Math.min(headroom, extra, remaining);
      if (add > 0) {
        limits[index] += add;
        remaining -= add;
        grew = true;
      }
    }
    if (!grew) break;
  }
  const keptItems: Item[] = kept.map((item, index) => {
    const body = raw[index];
    if (body === null) return item;
    const take = limits[index];
    if (take >= body.length) return item;
    truncated = true;
    if (take <= 1) return { ...item, body: null };
    return { ...item, body: `${sliceText(body, 0, take - 1)}…` };
  });

  const diffs: CategoryDiff[] = [];
  if (selected !== null) {
    const sums = sumsAt(snapshot);
    const previous = selected > 0 ? sumsAt(windows.get(selected - 1) ?? live) : null;
    for (const cat of CATEGORIES) {
      const at = CATEGORIES.indexOf(cat);
      const delta = sums.cats[at] - (previous === null ? 0 : previous.cats[at]);
      const added = sums.counts[at] - (previous === null ? 0 : previous.counts[at]);
      if (delta !== 0 || added !== 0) {
        diffs.push({ cat, delta, added: Math.max(0, added), removed: Math.max(0, -added) });
      }
    }
  }

  // Prompt-side shares: what every prompt element and every window element ever held, by category.
  promptChars.clear();
  for (const elem of [...promptElements, ...elements]) {
    promptChars.set(elem.cat, (promptChars.get(elem.cat) ?? 0) + elem.chars);
  }
  const promptCharsTotal = [...promptChars.values()].reduce((sum, chars) => sum + chars, 0);
  const promptShares = CATEGORIES.map((cat) => ({
    key: cat,
    share: promptCharsTotal > 0 ? (promptChars.get(cat) ?? 0) / promptCharsTotal : 0,
  }));
  const outputCharsTotal = outputChars.answer + outputChars.reasoning + outputChars.toolCalls;
  const shareOf = (part: number): number => (outputCharsTotal > 0 ? part / outputCharsTotal : 0);

  const cacheReadSum = steps.reduce((sum, step) => sum + step.cache, 0);
  const freshSum = steps.reduce((sum, step) => sum + step.fresh, 0);
  const outputSum = steps.reduce((sum, step) => sum + step.output, 0);
  const promptSum = steps.reduce((sum, step) => sum + step.prompt, 0);
  const elapsedMs = steps.length >= 2 ? Math.max(0, steps[steps.length - 1].ts - steps[0].ts) : 0;
  const activeMs = timing.modelMs + timing.toolMs;
  timing.otherMs = Math.max(0, elapsedMs - activeMs);

  const fileRows: FileOp[] = [...files.values()]
    .sort((a, b) => b.reads + b.writes + b.searches - (a.reads + a.writes + a.searches))
    .slice(0, MAX_FILES)
    .map((file) => ({ ...file, ops: file.ops.slice(-OPS_PER_FILE) }));

  const eventsOut = events.slice(-MAX_EVENTS).map((event) => {
    if (event.kind !== "compaction") return event;
    const before = steps[event.step - 1]?.prompt ?? null;
    const after = steps[event.step]?.prompt ?? null;
    return { ...event, delta: before !== null && after !== null ? after - before : null };
  });

  return {
    v: 2,
    at: input.now,
    session: input.session,
    model: input.model,
    thinking: input.thinking,
    usage: input.usage,
    compaction: input.compaction,
    current: { buckets, total },
    tokens: {
      prompt: promptSum,
      fresh: freshSum,
      cacheRead: cacheReadSum,
      cacheWrite: totals.cacheWrite,
      output: outputSum,
      reasoning: totals.reasoning,
      total: promptSum + outputSum,
      cost: totals.cost,
      cacheHit: promptSum > 0 ? cacheReadSum / promptSum : null,
      promptShares,
      outputShares: [
        { key: "reasoning", share: shareOf(outputChars.reasoning) },
        { key: "answer", share: shareOf(outputChars.answer) },
        { key: "toolCalls", share: shareOf(outputChars.toolCalls) },
      ],
    },
    stats: {
      turns: Math.max(0, turn + 1),
      steps: steps.length,
      inputs: counts.inputs,
      toolCalls: counts.toolCalls,
      toolErrors: counts.toolErrors,
      compactions: counts.compactions,
      modelSwitches: counts.modelSwitches,
      cost: totals.cost,
      activeMs,
      elapsedMs,
    },
    timing,
    steps: shown,
    droppedSteps,
    events: eventsOut,
    files: fileRows,
    commands: commands.slice(-MAX_COMMANDS),
    browser: {
      selected,
      label: selected === null ? "Live" : `Step ${selected + 1}`,
      items: keptItems,
      total: items.length,
      truncated,
      diffs,
      approximate: snapshot.promptGeneration !== promptGeneration,
    },
  };
}
