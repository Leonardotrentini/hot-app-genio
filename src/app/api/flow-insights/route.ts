import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq } from "@/lib/modelos";
import { insightsFluxo, resolverPeriodo } from "@/lib/flow-insights";

/**
 * GET /api/flow-insights?botId=...  (ou modelo do seletor / ?modeloId=; sem nada = todos os bots)
 *   &dias=30 | &desde=2026-12-01&ate=2026-12-12   &gatilho=sem_compra
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const periodo = resolverPeriodo({ desde: q.get("desde"), ate: q.get("ate"), dias: q.get("dias") });
    const botId = q.get("botId");
    const botIds = botId
      ? [botId]
      : (await prisma.bot.findMany({ where: botWhere(modeloDaReq(req)), select: { id: true } })).map((b) => b.id);
    if (!botIds.length) return NextResponse.json({ error: "Nenhum bot nesta modelo" }, { status: 404 });
    return NextResponse.json(await insightsFluxo({ botIds, periodo, gatilho: q.get("gatilho") }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
