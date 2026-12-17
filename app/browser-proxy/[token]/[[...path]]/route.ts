import { handleBrowserProxyRequest } from "@/lib/browser-proxy-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type ProxyContext = { params: Promise<{ token: string; path?: string[] }> };

async function route(request: Request, context: ProxyContext): Promise<Response> {
  const { token } = await context.params;
  return handleBrowserProxyRequest(request, token);
}

export async function GET(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function HEAD(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function POST(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function PUT(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function PATCH(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function DELETE(request: Request, context: ProxyContext) {
  return route(request, context);
}

export async function OPTIONS(request: Request, context: ProxyContext) {
  return route(request, context);
}
