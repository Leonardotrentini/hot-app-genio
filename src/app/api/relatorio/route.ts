import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq } from "@/lib/modelos";
import { resolverPeriodo } from "@/lib/flow-insights";
import { relatorio } from "@/lib/relatorio";

export const maxDuration = 60;

/** GET /api/relatorio?dias=7 | &desde=2026-12-01&ate=2026-12-12 (modelo do seletor / ?modeloId=) */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const periodo = resolverPeriodo({ desde: q.get("desde"), ate: q.get("ate"), dias: q.get("dias") || 7 });
    const botIds = (await prisma.bot.findMany({ where: botWhere(modeloDaReq(req)), select: { id: true } })).map((b) => b.id);
    if (!botIds.length) return NextResponse.json({ error: "Nenhum bot nesta modelo" }, { status: 404 });
    return NextResponse.json(await relatorio({ botIds, periodo }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
