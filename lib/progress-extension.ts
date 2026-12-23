import { Type } from "typebox";
import { defineTool, type InlineExtension } from "@earendil-works/pi-coding-agent";
import {
  PROGRESS_DATA_VERSION,
  PROGRESS_ENTRY_TYPE,
  PROGRESS_MAX_SUMMARY_LENGTH,
  PROGRESS_MAX_TASKS,
  PROGRESS_MAX_TITLE_LENGTH,
  PROGRESS_TASK_STATUSES,
  PROGRESS_TOOL_NAME,
  createProgressState,
  progressCompactionResyncText,
  progressNoPlanReminderText,
  progressResultText,
  progressStaleReminderText,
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
  description: "completed: finished; in_progress: being worked on now (several tasks may be in_progress at once); pending: still to do.",
});

const PROGRESS_PARAMETERS = Type.Object({
  summary: Type.Optional(Type.String({
    description: `Optional short heading for the current work, at most ${PROGRESS_MAX_SUMMARY_LENGTH} characters.`,
  })),
  tasks: Type.Array(Type.Object({
    title: Type.String({
      description: `Short, concrete task title in the user's language, at most ${PROGRESS_MAX_TITLE_LENGTH} characters.`,
    }),
    status: STATUS_SCHEMA,
  }), {
    description: `The complete task list in plan order, at most ${PROGRESS_MAX_TASKS} items. Send an empty array to clear the panel.`,
  }),
});

const PROGRESS_DESCRIPTION = [
  "Track multi-step work as a task list in the progress panel beside the conversation: completed, in progress and upcoming tasks.",
  "Use it when the work needs 3+ distinct actions (file reads, edits, commands) or will take more than a few minutes, even when it is one goal or you only know the first steps. Skip it for one-shot questions, a single trivial edit and purely conversational replies.",
  "Call it before the first tool call, with the task you are about to start marked in_progress; if you discover mid-way that the work is multi-step, create the list then.",
  "Always send the complete task list in plan order, not just the changed task. Mark tasks in_progress while they are being worked on; several tasks may be in_progress at once when they run in parallel, and mark each completed as soon as it is done.",
  "Pass an empty tasks array to clear the panel.",
].join(" ");

const PROGRESS_GUIDELINES = [
  "Use update_progress when the work needs 3+ distinct actions (file reads, edits, commands) or will take more than a few minutes, even when it is one goal or you only know the first steps. Skip it for one-shot questions, a single trivial edit and purely conversational replies.",
  "Create the list before the first tool call, with the task you are about to start marked in_progress; if the work turns out multi-step mid-way, create the list then instead of waiting until the end.",
  "Start with the steps you know and revise the list as you learn; adding, splitting or dropping steps is fine.",
  "Mark a task completed as soon as it is done and the next one in_progress before starting it; never batch completions or leave finished work in_progress.",
  "Every update_progress call sends the complete task list in plan order; never send only the changed task.",
  "Prefer one task in_progress at a time; several tasks may be in_progress at once only when they genuinely run in parallel.",
  "Keep update_progress task titles short and concrete, in the user's language.",
];

/**
 * The native progress tool: a hidden host extension of normal sessions (and
 * the side chats that must repeat a parent's tool list for prompt caching).
 * Its `execute` records the plan as a `pi-web:progress` custom entry, which
 * the wrapper relays to the page and every snapshot read rebuilds. With
 * reminders on, tool results nudge a missing or stale plan and one context
 * message resyncs the plan after compaction.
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
        promptSnippet: "Maintain the session's progress panel with completed, in-progress and upcoming tasks",
        promptGuidelines: PROGRESS_GUIDELINES,
        parameters: PROGRESS_PARAMETERS,
        async execute(_toolCallId, params) {
          const input = validateProgressInput(params);
          const state = createProgressState(input);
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
        if (!state || state.tasks.length === 0) return;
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
        toolCallsSinceProgress += 1;
        if (toolCallsSinceProgress < PROGRESS_REMINDER_AFTER_CALLS) return;
        toolCallsSinceProgress = 0;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (state && state.tasks.length > 0 && state.tasks.every((task) => task.status === "completed")) return;
        const text = state && state.tasks.length > 0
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
