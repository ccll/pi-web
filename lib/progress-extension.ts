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
  progressResultText,
  validateProgressInput,
} from "./progress";

export const PROGRESS_EXTENSION_NAME = "pi-web-progress";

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
  "Update the progress panel beside the conversation with the complete task list: completed, in progress and upcoming tasks.",
  "Call it at the start of a multi-step task and again whenever a step starts or finishes.",
  "Always send the whole list in plan order, not just the changed task.",
  "Mark tasks in_progress while they are being worked on; several tasks may be in_progress at once when they run in parallel, and mark each completed when it is done.",
  "Pass an empty tasks array to clear the panel.",
].join(" ");

/**
 * The native progress tool: a hidden host extension of normal sessions (and
 * the side chats that must repeat a parent's tool list for prompt caching).
 * Its `execute` records the plan as a `pi-web:progress` custom entry, which
 * the wrapper relays to the page and every snapshot read rebuilds.
 */
export function createProgressExtension(): InlineExtension {
  return {
    name: PROGRESS_EXTENSION_NAME,
    hidden: true,
    factory: (pi) => {
      pi.registerTool(defineTool({
        name: PROGRESS_TOOL_NAME,
        label: "Update progress",
        description: PROGRESS_DESCRIPTION,
        promptSnippet: "Maintain the session's progress panel with completed, in-progress and upcoming tasks",
        promptGuidelines: [
          "For a multi-step task, call update_progress early with the full plan, then call it again as each step starts or finishes.",
          "Every update_progress call sends the complete task list in plan order; never send only the changed task.",
          "Mark tasks in_progress while they are being worked on; several tasks may be in_progress at once when they run in parallel, and mark each completed as soon as it is done.",
          "Keep update_progress task titles short and concrete, in the user's language.",
        ],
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
    },
  };
}
