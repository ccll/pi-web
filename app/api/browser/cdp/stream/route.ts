import { appOriginOfRequest, CdpRequestError, openCdpStream } from "@/lib/browser-cdp-service";
import { isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function failure(status: number, error: string) {
  return Response.json({ ok: false, error }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Long-lived NDJSON stream of JPEG screencast frames and page state for one tab. */
export async function GET(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  const tabId = new URL(req.url).searchParams.get("tabId") ?? "";
  try {
    return await openCdpStream(tabId, appOriginOfRequest(req), req.signal);
  } catch (error) {
    if (error instanceof CdpRequestError) return failure(error.status, error.message);
    const message = error instanceof Error ? error.message : String(error);
    return failure(500, message);
  }
}
