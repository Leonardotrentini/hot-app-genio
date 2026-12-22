import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq } from "@/lib/modelos";
import { periodoDoPainel } from "@/lib/flow-insights";
import type { Aba } from "@/lib/flow-jornada";

/** Bot do link ou todos os da modelo escolhida no menu. */
export async function botsDoPedido(req: Request) {
  const botId = new URL(req.url).searchParams.get("botId");
  if (botId) return [botId];
  return (await prisma.bot.findMany({ where: botWhere(modeloDaReq(req)), select: { id: true } })).map((b) => b.id);
}

/** Mesmo filtro para os números e para a lista de leads. */
export function filtroDoPainel(q: URLSearchParams) {
  const aba: Aba = q.get("aba") === "clientes" ? "clientes" : "novos";
  return {
    periodo: periodoDoPainel({ periodo: q.get("periodo"), desde: q.get("desde"), ate: q.get("ate") }),
    aba,
    excluirTestes: q.get("testes") !== "1",
  };
}
