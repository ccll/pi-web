import { Type } from "typebox";
import { defineTool, type InlineExtension, type ToolResultEvent, type ToolResultEventResult } from "@earendil-works/pi-coding-agent";
import { isRecord } from "./is-record";
import {
  PROGRESS_DATA_VERSION,
  PROGRESS_ENTRY_TYPE,
  PROGRESS_MAX_TASKS,
  PROGRESS_TASK_STATUSES,
  PROGRESS_TOOL_NAME,
  completeProgressOnSettle,
  createClearedProgressState,
  nextProgressState,
  progressCompactionResyncText,
  progressCompletedPlanReminderText,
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

const PROGRESS_PARAMETERS = Type.Object({
  mainTask: Type.Optional(Type.String({
    description: "Short one-line title for the current block of work in the user's language, not a sentence. Renaming it while open edits it; a different title after the previous task is completed archives the completed one in the panel history. The main task is completed automatically once every subtask is completed.",
  })),
  tasks: Type.Array(Type.Object({
    title: Type.String({
      description: "Short, concrete one-line subtask title in the user's language, not a sentence.",
    }),
    status: STATUS_SCHEMA,
  }), {
    description: `The complete subtask list of the current main task in plan order, at most ${PROGRESS_MAX_TASKS} items. Every call sends the whole list, not only changed subtasks; an empty array without mainTask clears the panel.`,
  }),
});

const PROGRESS_DESCRIPTION = [
  "Track multi-step work in the progress panel beside the conversation: one current main task title with its subtasks plus the completed main tasks in history.",
  "Every call sends the current main task title (a string) and the complete subtask list in plan order; several subtasks may be in_progress at once. The main task is complete when every subtask is completed; a different main task title after the previous one is completed archives it to the panel history; renaming an open main task edits it. Start a new main task for each new multi-step block of work in a long session. Pass an empty tasks array without mainTask to clear the panel. Use it when the work needs 3+ distinct actions or will take more than a few minutes; skip one-shot questions, a single trivial edit and purely conversational replies.",
  'Argument example: {"mainTask":"Fix the bug","tasks":[{"title":"Reproduce","status":"completed"},{"title":"Fix it","status":"in_progress"},{"title":"Verify","status":"pending"}]}. Clear the panel with {"tasks":[]}.',
].join("\n");

const PROGRESS_GUIDELINES = [
  "Use update_progress when the work needs 3+ distinct actions (file reads, edits, commands) or will take more than a few minutes, even when it is one goal or you only know the first steps. Skip it for one-shot questions, a single trivial edit and purely conversational replies.",
  "Call update_progress before the first tool call with a short main task title and the subtasks you know, marking the one you are about to start in_progress; create the list when the work turns out to be multi-step mid-way.",
  "With update_progress, keep the main task and subtask titles short one-line phrases in the user's language, not sentences.",
  "With update_progress, start with the steps you know and revise the subtask list as you learn; adding, splitting or dropping subtasks is fine.",
  "Every update_progress call sends the current main task title and the complete subtask list in plan order; never send only the changed subtask.",
  "With update_progress, mark a subtask completed as soon as it is done and the next one in_progress before starting it; never batch completions or leave finished work in_progress. Completing every subtask completes the main task.",
  "With update_progress, prefer one subtask in_progress at a time; several subtasks may be in_progress at once only when they genuinely run in parallel.",
  "Keep one main task per block of work in update_progress; a different title while the previous main task is still open edits the current main task, while a different title after it is completed archives the completed one in the panel history.",
  "When a new user turn starts a new multi-step block of work after the previous main task is complete, call update_progress with a new mainTask title (a different title from the completed one) and its own subtasks; the completed main task archives in the panel history so a long session keeps every task and its subtasks in the panel record.",
  "When delegating a subtask to a subagent with the Agent tool, use update_progress to mark that subtask in_progress before the call and call update_progress immediately when the subagent finishes or reports (a foreground result or a background notification), marking the completed delegated subtasks completed and the next subtask in_progress; never leave delegated subtasks pending through many tool calls and close them together in one final update.",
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
      // True from the start of a turn/input until the model calls update_progress
      // again: a completed plan is only nudged for a new main task when the work
      // starts after the completion, never during the same turn's wrap-up.
      let completedPlanAtTurnStart = false;

      const withReminder = (event: ToolResultEvent, text: string): ToolResultEventResult => ({
        content: [...event.content, { type: "text", text: `\n\n${text}` }],
        ...(event.structuredContent !== undefined ? { structuredContent: event.structuredContent } : {}),
      });

      pi.on("agent_start", (_event, ctx) => {
        toolCallsSinceProgress = 0;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        completedPlanAtTurnStart = state !== null && progressIsComplete(state);
      });

      pi.on("input", (event, ctx) => {
        if (event.source === "extension") return;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (state && progressIsComplete(state)) {
          completedPlanAtTurnStart = true;
          toolCallsSinceProgress = 0;
        }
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
          if (!event.isError) {
            toolCallsSinceProgress = 0;
            completedPlanAtTurnStart = false;
          }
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
              return withReminder(event, text);
            }
            if (state && completedPlanAtTurnStart) {
              toolCallsSinceProgress = 0;
              return withReminder(event, progressCompletedPlanReminderText(state));
            }
          }
        }
        toolCallsSinceProgress += 1;
        if (toolCallsSinceProgress < PROGRESS_REMINDER_AFTER_CALLS) return;
        toolCallsSinceProgress = 0;
        const state = readSessionProgress(ctx.sessionManager.getBranch());
        if (state && progressIsComplete(state)) {
          if (!completedPlanAtTurnStart) return;
          return withReminder(event, progressCompletedPlanReminderText(state));
        }
        const text = state
          ? progressStaleReminderText(state, PROGRESS_REMINDER_AFTER_CALLS)
          : progressNoPlanReminderText();
        return withReminder(event, text);
      });
    },
  };
}
