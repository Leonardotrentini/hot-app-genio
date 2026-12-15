import { NextResponse } from "next/server";
import { z } from "zod";
import { registrarPorCodigo } from "@/lib/x1";

const schema = z.object({ accountId: z.string().min(1), codigo: z.string().min(1).max(1000) });

/** Registra a conversa pelo código da mensagem (conta sem o bot conectado). */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Escolha a conta e cole o código" }, { status: 400 });
  try {
    await registrarPorCodigo(parsed.data.accountId, parsed.data.codigo);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
