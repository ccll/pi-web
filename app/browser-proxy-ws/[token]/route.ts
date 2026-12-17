import {
  browserProxyOptionsResponse,
  handleBrowserProxyWsPost,
  handleBrowserProxyWsStream,
} from "@/lib/browser-proxy-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type WsContext = { params: Promise<{ token: string }> };

export async function GET(request: Request, context: WsContext) {
  const { token } = await context.params;
  return handleBrowserProxyWsStream(request, token);
}

export async function POST(request: Request, context: WsContext) {
  const { token } = await context.params;
  return handleBrowserProxyWsPost(request, token);
}

export async function OPTIONS(request: Request) {
  return browserProxyOptionsResponse(request);
}
