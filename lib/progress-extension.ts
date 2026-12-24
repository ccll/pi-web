import { Type } from "typebox";
import { defineTool, type InlineExtension } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./is-record";
import {
  PROGRESS_DATA_VERSION,
  PROGRESS_ENTRY_TYPE,
  PROGRESS_MAX_TASKS,
  PROGRESS_MAX_TITLE_LENGTH,
  PROGRESS_TASK_STATUSES,
  PROGRESS_TOOL_NAME,
  completeProgressOnSettle,
  createClearedProgressState,
  nextProgressState,
  progressCompactionResyncText,
  progressIsComplete,
  progressNoPlanReminderText,
  progressResultText,
  progressStaleReminderText,
  progressSubagentFinishedReminderText,
  progressSubagentStartedReminderText,
  readSessionProgress,
  validateProgressInput,
} from "./progress";

export const PROGRESS_EXTENSION_NAME = "pi-web-progress";

/** Top-level non-update_progress tool calls allowed before a reminder rides in the next result. */
export const PROGRESS_REMINDER_AFTER_CALLS = 8;

export interface ProgressExtensionOptions {
  /** Runtime nudges and post-compaction resync; default true, off for side chats. */
  reminders?: boolean;
}

const STATUS_SCHEMA = Type.Union(PROGRESS_TASK_STATUSES.map((status) => Type.Literal(status)), {
  description: "completed: finished; in_progress: being worked on now (several subtasks may be in_progress at once); pending: still to do.",
});

const MAIN_TASK_SCHEMA = Type.Object({
  title: Type.String({
    description: `Short goal statement for the current block of work in the user's language, at most ${PROGRESS_MAX_TITLE_LENGTH} characters.`,
  }),
  status: STATUS_SCHEMA,
}, {
  description: "The current main task. Mark it completed when its block of work is done; starting a new main task archives the completed one in the panel history.",
});

const PROGRESS_PARAMETERS = Type.Object({
  mainTask: Type.Optional(MAIN_TASK_SCHEMA),
  tasks: Type.Array(Type.Object({
    title: Type.String({
      description: `Short, concrete subtask title in the user's language, at most ${PROGRESS_MAX_TITLE_LENGTH} characters.`,
    }),
    status: STATUS_SCHEMA,
  }), {
    description: `The complete subtask list of the current main task in plan order, at most ${PROGRESS_MAX_TASKS} items. Send an empty array without mainTask to clear the panel.`,
  }),
});

const PROGRESS_DESCRIPTION = [
  "Track multi-step work in the progress panel beside the conversation: the current main task and its completed, in progress and upcoming subtasks.",
  "Use it when the work needs 3+ distinct actions (file reads, edits, commands) or will take more than a few minutes, even when it is one goal or you only know the first steps. Skip it for one-shot questions, a single trivial edit and purely conversational replies.",
  "Call it before the first tool call with the main task (title and status) and the subtasks you know, marking the one you are about to start in_progress; if you discover mid-way that the work is multi-step, create the list then.",
  "Always send the current main task and its complete subtask list in plan order, not just the changed subtask. Mark subtasks in_progress while they are being worked on; several may be in_progress at once when they run in parallel, and mark each completed as soon as it is done. Mark the main task completed once the whole block is done.",
  "When delegating a subtask to a subagent with the Agent tool, mark that subtask in_progress before the call, and call update_progress immediately when the subagent finishes or reports (a foreground result or a background notification), marking the completed delegated subtasks and moving the next subtask to in_progress; never leave delegated subtasks pending through many tool calls and close them together in one final update.",
  "One main task is one block of work. When it is complete, the next main task you send archives it in the panel history; renaming an open main task edits it instead.",
  "Pass an empty tasks array without mainTask to clear the panel.",
].join(" ");

const PROGRESS_GUIDELINES = [
  "Use update_progress when the work needs 3+ distinct actions (file reads, edits, commands) or will take more than a few minutes, even when it is one goal or you only know the first steps. Skip it for one-shot questions, a single trivial edit and purely conversational replies.",
  "Create the list before the first tool call with a short main task title and status plus the subtasks you know, marking the one you are about to start in_progress; if the work turns out multi-step mid-way, create the list then.",
  "Start with the steps you know and revise the subtask list as you learn; adding, splitting or dropping subtasks is fine.",
  "Mark a subtask completed as soon as it is done and the next one in_progress before starting it; never batch completions or leave finished work in_progress. Mark the main task completed once its block of work is done.",
  "Every update_progress call sends the current main task and the complete subtask list in plan order; never send only the changed subtask.",
  "Keep one main task per block of work; a different title while the previous main task is still open edits the current main task, while a different title after it is completed archives the completed one in the panel history.",
  "Prefer one subtask in_progress at a time; several subtasks may be in_progress at once only when they genuinely run in parallel.",
  "When delegating a subtask to a subagent (Agent tool), mark that subtask in_progress before the call and call update_progress immediately when the subagent finishes or reports, whether the result arrives in the foreground or as a background notification; mark the completed delegated subtasks completed and the next subtask in_progress. Never leave delegated subtasks pending through many tool calls and close them together in one final update.",
  "Keep the main task and subtask titles short and concrete, in the user's language.",
];

/**
 * The native progress tool: a hidden host extension of normal sessions (and
 * the side chats that must repeat a parent's tool list for prompt caching).
 * Its `execute` folds the call into the session's progress state, archives a
 * completed main task when the title changes, and records the result as a
 * `pi-web:progress` custom entry, which the wrapper relays to the page and
 * every snapshot read rebuilds. With reminders on, tool results nudge a
 * missing or stale plan and one context message resyncs the plan after
 * compaction.
 */
export function createProgressExtension(options: ProgressExtensionOptions = {}): InlineExtension {
  const reminders = options.reminders ?? true;
  return {
    name: PROGRESS_EXTENSION_NAME,
    hidden: true,
    factory: (pi) => {
      pi.registerTool(defineTool({
        name: PROGRESS_TOOL_NAME,
        label: "Update progress",
        description: PROGRESS_DESCRIPTION,
        promptSnippet: "Maintain the session's progress panel with a main task and its completed, in-progress and upcoming subtasks",
        promptGuidelines: PROGRESS_GUIDELINES,
        parameters: PROGRESS_PARAMETERS,
        async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
          const input = validateProgressInput(params);
          const previous = readSessionProgress(ctx?.sessionManager?.getBranch() ?? []);
          const updatedAt = new Date().toISOString();
          const state = nextProgressState(previous, input, updatedAt);
          if (!state) {
            pi.appendEntry(PROGRESS_ENTRY_TYPE, createClearedProgressState(updatedAt));
            return {
              content: [{ type: "text", text: "Progress panel cleared." }],
              details: { kind: "pi-web-progress", version: PROGRESS_DATA_VERSION, taskCount: 0 },
            };
          }
          pi.appendEntry(PROGRESS_ENTRY_TYPE, state);
          return {
            content: [{ type: "text", text: progressResultText(state) }],
            details: { kind: "pi-web-progress", version: PROGRESS_DATA_VERSION, taskCount: state.tasks.length },
          };
        },
      }));

      if (!reminders) return;

      let toolCallsSinceProgress = 0;
      let resyncAfterCompact = false;

      pi.on("agent_start", () => {
        toolCallsSinceProgress = 0;
      });

      pi.on("agent_before_settle", (event, ctx) => {
        if (event.outcome !== "completed") return;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (!state) return;
        const completed = completeProgressOnSettle(state);
        if (!completed) return;
        return {
          entries: [{ type: "custom" as const, customType: PROGRESS_ENTRY_TYPE, data: completed }],
        };
      });

      pi.on("session_compact", () => {
        resyncAfterCompact = true;
      });

      pi.on("session_compact_failed", () => {
        resyncAfterCompact = false;
      });

      pi.on("context", (event, ctx) => {
        if (!resyncAfterCompact) return;
        resyncAfterCompact = false;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (!state) return;
        toolCallsSinceProgress = 0;
        return {
          messages: [
            ...event.messages,
            {
              role: "user" as const,
              content: [{ type: "text" as const, text: progressCompactionResyncText(state) }],
              timestamp: Date.now(),
            },
          ],
        };
      });

      pi.on("tool_result", (event, ctx) => {
        if (event.toolName === PROGRESS_TOOL_NAME) {
          if (!event.isError) toolCallsSinceProgress = 0;
          return;
        }
        if (event.parentToolCallId) return;
        if (isRecord(event.details) && event.details.kind === "pi-web-subagent") {
          const status = event.details.status;
          const terminal = status === "completed"
            || status === "failed"
            || status === "aborted"
            || status === "interrupted";
          const started = !terminal && event.toolName === "Agent";
          if (terminal || started) {
            const state = readSessionProgress(ctx.sessionManager.getBranch());
            if (state && !progressIsComplete(state)) {
              toolCallsSinceProgress = 0;
              const text = terminal
                ? progressSubagentFinishedReminderText(state)
                : progressSubagentStartedReminderText(state);
              return {
                content: [...event.content, { type: "text" as const, text: `\n\n${text}` }],
                ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
              };
            }
          }
        }
        toolCallsSinceProgress += 1;
        if (toolCallsSinceProgress < PROGRESS_REMINDER_AFTER_CALLS) return;
        toolCallsSinceProgress = 0;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (state && progressIsComplete(state)) return;
        const text = state
          ? progressStaleReminderText(state, PROGRESS_REMINDER_AFTER_CALLS)
          : progressNoPlanReminderText();
        return {
          content: [...event.content, { type: "text" as const, text: `\n\n${text}` }],
          ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
        };
      });
    },
  };
}
