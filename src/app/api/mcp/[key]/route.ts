/**
 * Mesma coisa que /api/mcp, mas com a chave no caminho: /api/mcp/<MCP_API_KEY>.
 * Para conectores (ex.: claude.ai) que só aceitam uma URL e podem descartar a query string.
 */
import * as base from "../route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ key: string }> };

async function withKey(req: Request, ctx: Ctx) {
  const { key } = await ctx.params;
  const headers = new Headers(req.headers);
  headers.set("authorization", `Bearer ${decodeURIComponent(key)}`);
  const body = req.method === "POST" ? await req.text() : undefined;
  return new Request(req.url, { method: req.method, headers, body });
}

export async function POST(req: Request, ctx: Ctx) {
  return base.POST(await withKey(req, ctx));
}

export async function GET(req: Request, ctx: Ctx) {
  return base.GET(await withKey(req, ctx));
}

export async function DELETE(req: Request, ctx: Ctx) {
  return base.DELETE(await withKey(req, ctx));
}
