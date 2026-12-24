import { readBodyWithinLimit, RequestBodyTooLargeError } from "@/lib/bounded-form-data";
import {
  appOriginOfRequest,
  CdpRequestError,
  cdpCapabilities,
  runCdpCommand,
} from "@/lib/browser-cdp-service";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_CDP_COMMAND_BYTES = 2 * 1024 * 1024;

function failure(status: number, error: string) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

/** Whether the server can host a CDP browser for the sidebar; never launches Chrome. */
export async function GET(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  return Response.json(cdpCapabilities(), { headers: NO_STORE });
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  if (!hasJsonContentType(req)) return failure(415, "Content-Type must be application/json");
  let raw: string;
  try {
    raw = new TextDecoder().decode(await readBodyWithinLimit(req, MAX_CDP_COMMAND_BYTES));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return failure(413, "Request body is too large");
    return failure(400, "Invalid request body");
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return failure(400, "Invalid JSON body");
  }
  try {
    const result = await runCdpCommand(body, appOriginOfRequest(req));
    return Response.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof CdpRequestError) return failure(error.status, error.message);
    const message = error instanceof Error ? error.message : String(error);
    return failure(500, message);
  }
}
