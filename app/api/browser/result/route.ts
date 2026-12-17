import { readBodyWithinLimit, RequestBodyTooLargeError } from "@/lib/bounded-form-data";
import { getBrowserBridge } from "@/lib/browser-bridge";
import { parseBrowserResultBody } from "@/lib/browser-protocol";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Screenshots travel through this route as base64 PNG, bounded on the page side.
const MAX_BROWSER_RESULT_BYTES = 24 * 1024 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

function failure(status: number, error: string) {
  return Response.json({ ok: false, error }, { status, headers: NO_STORE });
}

export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  if (!hasJsonContentType(req)) return failure(415, "Content-Type must be application/json");
  let raw: string;
  try {
    raw = new TextDecoder().decode(await readBodyWithinLimit(req, MAX_BROWSER_RESULT_BYTES));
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
  const parsed = parseBrowserResultBody(body);
  if (!parsed.ok) return failure(400, parsed.error);
  const settled = getBrowserBridge().result(parsed.value.id, parsed.value.result);
  return Response.json(settled ? { ok: true } : { ok: false, error: "unknown command" }, { headers: NO_STORE });
}
