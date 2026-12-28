import { NextResponse } from "next/server";
import { BackgroundTasksHostError } from "@/lib/background-tasks-host";
import { getLiveRpcSession } from "@/lib/rpc-manager";

/**
 * The native background-tasks panel's route. It is a thin client over the
 * public `pi-background-tasks:host:*:v1` EventBus API of the live session's
 * extension host. It never starts a session, and returns `{ available: false }`
 * when no live wrapper or host client exists.
 */

function statusForCode(code: string): number {
  switch (code) {
    case "INVALID_REQUEST":
    case "INVALID_CURSOR":
    case "NOT_RERUNNABLE":
    case "NO_RESULT":
    case "LOG_UNAVAILABLE":
    case "RESULT_INVALID":
      return 400;
    case "NOT_FOUND":
      return 404;
    case "UNAVAILABLE":
    case "CLOSED":
    case "BUSY":
    case "LEASE_INVALID":
    case "LEASE_LIMIT":
    case "ACTIVATION_MISMATCH":
    case "TIMEOUT":
    case "DISPOSED":
      return 503;
    default:
      return 500;
  }
}

function errorResponse(error: unknown): NextResponse {
  if (error instanceof BackgroundTasksHostError) {
    return NextResponse.json({ error: error.message, code: error.code }, { status: statusForCode(error.code) });
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : String(error), code: "INTERNAL_ERROR" },
    { status: 500 },
  );
}

function invalidRequest(message: string): NextResponse {
  return NextResponse.json({ error: message, code: "INVALID_REQUEST" }, { status: 400 });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clampedInteger(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function parsedTail(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const value = raw.toLowerCase();
  if (value === "false" || value === "0") return false;
  if (value === "true" || value === "1") return true;
  return undefined;
}

function isTaskId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isTaskIdList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(isTaskId);
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const live = getLiveRpcSession(id);
  const host = live?.backgroundTasksHost;
  if (!live || !host) return NextResponse.json({ available: false });

  try {
    const search = new URL(request.url).searchParams;
    const view = search.get("view") ?? "list";
    const taskId = search.get("taskId") ?? undefined;

    switch (view) {
      case "list":
        return NextResponse.json(await host.list(
          search.get("cursor") ?? undefined,
          clampedInteger(search.get("limit"), 1, 50),
        ));
      case "detail":
        if (!taskId) return invalidRequest("taskId is required for detail");
        return NextResponse.json(await host.detail(taskId));
      case "logs":
        if (!taskId) return invalidRequest("taskId is required for logs");
        return NextResponse.json(await host.logs(
          taskId,
          clampedInteger(search.get("maxBytes"), 1, 65536),
          parsedTail(search.get("tail")),
        ));
      case "result":
        if (!taskId) return invalidRequest("taskId is required for result");
        return NextResponse.json(await host.result(taskId));
      default:
        return invalidRequest(`unknown view ${view}`);
    }
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const live = getLiveRpcSession(id);
  const host = live?.backgroundTasksHost;
  if (!live || !host) return NextResponse.json({ available: false });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidRequest("request body must be JSON");
  }
  if (!isRecord(body)) return invalidRequest("request body must be an object");

  const action = body.action;
  if (typeof action !== "string") return invalidRequest("action must be a string");

  try {
    switch (action) {
      case "stop":
      case "rerun": {
        if (!isTaskId(body.taskId)) return invalidRequest("taskId must be a non-empty string");
        return NextResponse.json(
          action === "stop" ? await host.stop(body.taskId) : await host.rerun(body.taskId),
        );
      }
      case "stop_all":
      case "mark_seen": {
        if (!isTaskIdList(body.taskIds)) return invalidRequest("taskIds must be a non-empty array of ids");
        return NextResponse.json(
          action === "stop_all" ? await host.stopAll(body.taskIds) : await host.markSeen(body.taskIds),
        );
      }
      default:
        return invalidRequest(`unknown action ${action}`);
    }
  } catch (error) {
    return errorResponse(error);
  }
}
