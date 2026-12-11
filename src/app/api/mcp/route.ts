/**
 * Endpoint MCP do HOT Ops (Streamable HTTP, sem estado).
 * Autenticação: header "Authorization: Bearer <MCP_API_KEY>" ou ?key=<MCP_API_KEY>
 * (o segundo é para clientes que só aceitam URL, como conectores personalizados).
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createMcpServer } from "@/lib/mcp/protocol";
import { tools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const server = createMcpServer({
  name: "hot-ops",
  version: "1.0.0",
  instructions:
    "HOT Ops: painel de bots do Telegram que vendem acesso a canais via PIX. " +
    "Use listar_* para descobrir ids antes de alterar algo. Preços sempre em centavos (R$ 15,90 = 1590). " +
    "Horários em ISO 8601 com fuso de Brasília (-03:00). " +
    "Antes de ações que afetam clientes (enviar post agora, marcar pago, remover membro, excluir), confirme com o usuário.",
  tools,
});

function authorized(req: Request) {
  const expected = process.env.MCP_API_KEY || "";
  if (expected.length < 24) return false;
  const header = req.headers.get("authorization") || "";
  const given =
    (header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "") ||
    new URL(req.url).searchParams.get("key") ||
    "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const unauthorized = () =>
  NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Não autorizado" } },
    { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
  );

export async function POST(req: Request) {
  if (!authorized(req)) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } },
      { status: 400 },
    );
  }

  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as Parameters<typeof server.handle>[0][];
  const responses = (await Promise.all(messages.map((m) => server.handle(m)))).filter(
    (r) => r !== null,
  );

  // Só notificações/respostas: 202 sem corpo
  if (responses.length === 0) return new Response(null, { status: 202 });
  return NextResponse.json(batch ? responses : responses[0]);
}

// Sem stream SSE do servidor (modo sem estado)
export async function GET(req: Request) {
  if (!authorized(req)) return unauthorized();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE(req: Request) {
  if (!authorized(req)) return unauthorized();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
