import { readBodyWithinLimit, RequestBodyTooLargeError } from "@/lib/bounded-form-data";
import { createBrowserProxyTarget } from "@/lib/browser-proxy-server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_TARGET_BODY_BYTES = 16 * 1024;

function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers: NO_STORE });
}

function applicationOrigin(request: Request): string | null {
  try {
    const requestUrl = new URL(request.url);
    const host = request.headers.get("host");
    if (!host) return requestUrl.origin;
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",", 1)[0]?.trim();
    const protocol = forwardedProto === "https" || forwardedProto === "http"
      ? forwardedProto
      : requestUrl.protocol.replace(/:$/, "");
    return new URL(`${protocol}://${host}`).origin;
  } catch {
    return null;
  }
}

/** Mint one capability URL for previewing a server-local dev server from a remote browser. */
export async function POST(req: Request) {
  if (!isApiRequestAllowed(req)) return failure(403, "Untrusted API request");
  if (!hasJsonContentType(req)) return failure(415, "Content-Type must be application/json");
  let raw: string;
  try {
    raw = new TextDecoder().decode(await readBodyWithinLimit(req, MAX_TARGET_BODY_BYTES));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return failure(413, "Request body is too large");
    return failure(400, "Invalid request body");
  }
  let body: { url?: unknown };
  try {
    body = JSON.parse(raw) as { url?: unknown };
  } catch {
    return failure(400, "Invalid JSON body");
  }
  const appOrigin = applicationOrigin(req);
  let serverPort: string | undefined;
  if (appOrigin !== null) {
    try {
      const parsed = new URL(appOrigin);
      serverPort = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    } catch {
      serverPort = undefined;
    }
  }
  const created = createBrowserProxyTarget(body.url, { appOrigin: appOrigin ?? undefined, serverPort });
  if (!created.ok) return failure(400, created.error);
  return Response.json({ baseUrl: created.baseUrl, targetOrigin: created.targetOrigin }, { headers: NO_STORE });
}
