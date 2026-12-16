import { NextResponse } from "next/server";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { buildPanel, type ToolDeclaration } from "@/lib/context-panel/analysis";
import { createSettingsManagerForCwd, getModelRuntimeForCwd } from "@/lib/model-runtime";
import { getLiveRpcSession } from "@/lib/rpc-manager";
import { getSessionSettings, openSessionManager, resolveSessionPath } from "@/lib/session-reader";

/**
 * The context panel's payload: what one session's context window is made of, how it grew
 * request by request, and what changed it.
 *
 * Native, not an extension card: it answers a plain HTTP response, so the panel gets the whole
 * branch instead of the newest 64 requests that fit a 64 KiB `pi-web/v1` message. A live session
 * reads its own wrapper (`getContextUsage`, the active tools); a session nobody started reads the
 * file, the model runtime and the tool loadout pi stored in the session's system message.
 */

/** Tool declarations pi wrote into a session's system message: the offline stand-in for `getAllTools`. */
function toolsAddedOf(branch: readonly SessionEntry[]): ToolDeclaration[] {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry.type !== "message" || entry.message.role !== "system") continue;
    const added = (entry.message as { toolsAdded?: unknown }).toolsAdded;
    if (!Array.isArray(added)) continue;
    return added.flatMap((tool) => {
      if (typeof tool !== "object" || tool === null) return [];
      const { name, description, parameters } = tool as { name?: unknown; description?: unknown; parameters?: unknown };
      if (typeof name !== "string") return [];
      return [{ name, ...(typeof description === "string" ? { description } : {}), ...(parameters === undefined ? {} : { parameters }) }];
    });
  }
  return [];
}

/** The context tokens pi itself counts: the prompt side of the newest assistant usage record. */
function contextTokensOf(branch: readonly SessionEntry[]): number | null {
  for (let index = branch.length - 1; index >= 0; index--) {
    const entry = branch[index];
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const usage = (entry.message as { usage?: { input?: number; cacheRead?: number; cacheWrite?: number; output?: number } }).usage;
    if (!usage) continue;
    return (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) + (usage.output ?? 0);
  }
  return null;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const selectedParam = new URL(request.url).searchParams.get("selected");
  const selected = selectedParam !== null && /^\d+$/.test(selectedParam) ? Number(selectedParam) : null;

  try {
    const live = getLiveRpcSession(id);
    const filePath = live ? null : await resolveSessionPath(id);
    if (!live && !filePath) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const inner = live?.inner;
    const manager = inner?.sessionManager ?? openSessionManager(filePath!);
    const branch = manager.getBranch();
    const entries = manager.getEntries();
    const leafId = manager.getLeafId();
    const settings = getSessionSettings(entries, leafId);
    const cwd = manager.getCwd() ?? "";
    const settingsManager = createSettingsManagerForCwd(cwd);

    let provider = "";
    let modelId = "unknown";
    let contextWindow = 0;
    let maxOutput = 0;
    // pi's model object carries the two limits; this file's ModelLike type leaves them out.
    type ModelWithLimits = { id: string; provider: string; contextWindow?: number; maxTokens?: number };
    const liveModel = inner?.model as ModelWithLimits | undefined;
    if (liveModel) {
      provider = liveModel.provider;
      modelId = liveModel.id;
      contextWindow = liveModel.contextWindow ?? 0;
      maxOutput = liveModel.maxTokens ?? 0;
    } else if (settings.model) {
      provider = settings.model.provider;
      modelId = settings.model.modelId;
      const runtime = await getModelRuntimeForCwd(cwd, settingsManager);
      const model = runtime.getModel(provider, modelId) as ModelWithLimits | undefined;
      contextWindow = model?.contextWindow ?? 0;
      maxOutput = model?.maxTokens ?? 0;
    }

    const thinking = (inner ? inner.agent.state?.thinkingLevel ?? settings.thinkingLevel : settings.thinkingLevel) ?? null;
    const compaction = settingsManager.getCompactionSettings(
      provider && modelId !== "unknown" ? { provider, id: modelId } : undefined,
    );

    let usage: { tokens: number | null; percent: number | null } = { tokens: null, percent: null };
    if (inner) {
      const measured = inner.getContextUsage();
      if (measured) {
        usage = { tokens: measured.tokens, percent: measured.percent };
        if (!contextWindow) contextWindow = measured.contextWindow;
      }
    } else if (contextWindow > 0) {
      const tokens = contextTokensOf(branch);
      if (tokens !== null) usage = { tokens, percent: (tokens / contextWindow) * 100 };
    }

    let tools: ToolDeclaration[];
    if (inner) {
      const active = new Set(inner.getActiveToolNames());
      tools = inner
        .getAllTools()
        .filter((tool) => active.has(tool.name))
        .map((tool) => ({
          name: tool.name,
          description: tool.description,
          ...(tool.parameters === undefined ? {} : { parameters: tool.parameters }),
        }));
    } else {
      tools = toolsAddedOf(branch);
    }

    const props = buildPanel({
      now: Date.now(),
      session: { id: manager.getSessionId(), name: manager.getSessionName() ?? null, cwd },
      model: { id: modelId, provider, contextWindow, maxOutput },
      thinking,
      usage,
      compaction: compaction
        ? { enabled: compaction.enabled !== false, reserve: compaction.reserveTokens > 0 ? compaction.reserveTokens : 0 }
        : null,
      branch,
      tools,
      selected,
    });
    return NextResponse.json(props);
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
