import { getBrowserBridge } from "@/lib/browser-bridge";
import { parseBrowserPollQuery } from "@/lib/browser-protocol";
import { isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };

function failure(status: number, error: string) {
  return Response.json({ commands: [], error }, { status, headers: NO_STORE });
}

export async function GET(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  const parsed = parseBrowserPollQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return failure(400, parsed.error);
  const result = await getBrowserBridge().poll(parsed.value, req.signal);
  return Response.json(result, { headers: NO_STORE });
}
