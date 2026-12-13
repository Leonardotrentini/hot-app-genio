import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq } from "@/lib/modelos";
import { resolverPeriodo } from "@/lib/flow-insights";
import { insightsCanais } from "@/lib/channel-insights";

/**
 * GET /api/channel-insights?channelId=...  (ou modelo do seletor / ?modeloId=; sem nada = todos os canais)
 *   &dias=30 | &desde=2026-12-01&ate=2026-12-12
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const periodo = resolverPeriodo({ desde: q.get("desde"), ate: q.get("ate"), dias: q.get("dias") });
    const botIds = (await prisma.bot.findMany({ where: botWhere(modeloDaReq(req)), select: { id: true } })).map((b) => b.id);
    const channelId = q.get("channelId");
    return NextResponse.json(await insightsCanais({ botIds, channelIds: channelId ? [channelId] : null, periodo }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
