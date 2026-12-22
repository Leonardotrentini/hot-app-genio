import { NextResponse } from "next/server";
import { insightsFluxo, painelFluxo, resolverPeriodo } from "@/lib/flow-insights";
import { botsDoPedido, filtroDoPainel } from "./filtro";

/**
 * GET /api/flow-insights?botId=...  (ou modelo do seletor / ?modeloId=; sem nada = todos os bots)
 *   &periodo=hoje|ontem|7d|30d|datas  &desde=2026-12-01&ate=2026-12-12 (com periodo=datas)
 *   &testes=1 (conta os testes)  &aba=clientes (mensagens de quem já comprou)
 * &visao=etapas&dias=30: movimento por etapa, usado no editor de fluxo.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const botIds = await botsDoPedido(req);
    if (!botIds.length) return NextResponse.json({ error: "Nenhum bot nesta modelo" }, { status: 404 });
    if (q.get("visao") === "etapas") {
      const periodo = resolverPeriodo({ desde: q.get("desde"), ate: q.get("ate"), dias: q.get("dias") });
      return NextResponse.json(await insightsFluxo({ botIds, periodo, gatilho: q.get("gatilho") }));
    }
    return NextResponse.json(await painelFluxo({ botIds, ...filtroDoPainel(q) }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
