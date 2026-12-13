import { NextResponse } from "next/server";
import { encerrarTesteAB, iniciarTesteAB, verTesteAB } from "@/lib/ab-test";

type Ctx = { params: Promise<{ id: string; stepId: string }> };

const fail = (e: unknown) => NextResponse.json({ error: e instanceof Error ? e.message : "Erro" }, { status: 400 });

/** Situação do teste A/B da etapa. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id, stepId } = await ctx.params;
  try {
    return NextResponse.json(await verTesteAB(id, stepId));
  } catch (e) {
    return fail(e);
  }
}

/** { acao: "iniciar", texto, midiaId, planos } | { acao: "encerrar", vencedora: "A" | "B" } */
export async function POST(req: Request, ctx: Ctx) {
  const { id, stepId } = await ctx.params;
  try {
    const body = (await req.json()) as { acao?: string; texto?: string; midiaId?: string | null; planos?: string[]; vencedora?: string };
    if (body.acao === "iniciar") return NextResponse.json(await iniciarTesteAB(id, stepId, body));
    if (body.acao === "encerrar" && (body.vencedora === "A" || body.vencedora === "B")) {
      return NextResponse.json(await encerrarTesteAB(id, stepId, body.vencedora));
    }
    return NextResponse.json({ error: "acao inválida" }, { status: 400 });
  } catch (e) {
    return fail(e);
  }
}
