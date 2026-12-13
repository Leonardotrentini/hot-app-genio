/**
 * Relatório sob demanda (dentro do painel): resumo de vendas do período, etapa e posts que mais
 * renderam, sacadas e alertas do momento (cofre quebrado, canal sem post agendado, post com falha,
 * queda no pagamento do PIX, muitos bloqueios, bots sem /start).
 */
import { prisma } from "@/lib/prisma";
import { canaisDosBots, insightsCanais } from "@/lib/channel-insights";
import { insightsFluxo, type Periodo } from "@/lib/flow-insights";
import { listarTestesAB } from "@/lib/ab-test";

const HORA = 3600_000;
const DIA = 24 * HORA;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

export type Alerta = { nivel: "critico" | "atencao"; tipo: string; texto: string; link?: string };

/** Alertas atuais dos bots (calculados na hora, nada é enviado). */
export async function alertasDosBots(botIds: string[], agora = new Date()): Promise<Alerta[]> {
  const bots = await prisma.bot.findMany({
    where: { id: { in: botIds }, isActive: true },
    select: { id: true, name: true, username: true, vaultChatId: true, vaultStatus: true, vaultError: true },
  });
  if (!bots.length) return [];
  const ids = bots.map((b) => b.id);
  const nome = (id: string) => {
    const b = bots.find((x) => x.id === id);
    return b?.username ? `@${b.username}` : b?.name || "bot";
  };
  const t = agora.getTime();
  const alertas: Alerta[] = [];

  for (const b of bots) {
    if (b.vaultChatId && b.vaultStatus === "quebrado") {
      alertas.push({
        nivel: "critico",
        tipo: "cofre",
        texto: `Cofre de ${nome(b.id)} quebrado${b.vaultError ? ` (${b.vaultError})` : ""}. Importações e envios de mídia vão falhar.`,
        link: "/bots",
      });
    }
  }

  const canais = await canaisDosBots(ids);
  const channelIds = canais.map((c) => c.id);
  const [ultimosEnvios, proximos, falhas, pixAgora, pixAntes, starts24, bloqueios24, starts12, startsSemana] = await Promise.all([
    prisma.channelPost.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channelIds }, status: "sent", sentAt: { gte: new Date(t - 7 * DIA) } },
      _max: { sentAt: true },
    }),
    prisma.channelPost.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channelIds }, status: "scheduled", scheduledAt: { gte: agora, lte: new Date(t + DIA) } },
      _count: true,
    }),
    prisma.channelPost.findMany({
      where: { channelId: { in: channelIds }, status: "failed", updatedAt: { gte: new Date(t - 2 * DIA) } },
      select: { id: true, channelId: true, error: true },
      take: 20,
    }),
    prisma.event.groupBy({ by: ["tipo"], where: { botId: { in: ids }, tipo: { in: ["pix_gerado", "pix_pago"] }, createdAt: { gte: new Date(t - 7 * DIA) } }, _count: true }),
    prisma.event.groupBy({
      by: ["tipo"],
      where: { botId: { in: ids }, tipo: { in: ["pix_gerado", "pix_pago"] }, createdAt: { gte: new Date(t - 14 * DIA), lt: new Date(t - 7 * DIA) } },
      _count: true,
    }),
    prisma.event.count({ where: { botId: { in: ids }, tipo: "start", createdAt: { gte: new Date(t - DIA) } } }),
    prisma.event.count({ where: { botId: { in: ids }, tipo: "bloqueou_bot", createdAt: { gte: new Date(t - DIA) } } }),
    prisma.event.count({ where: { botId: { in: ids }, tipo: "start", createdAt: { gte: new Date(t - 12 * HORA) } } }),
    prisma.event.count({ where: { botId: { in: ids }, tipo: "start", createdAt: { gte: new Date(t - 7 * DIA - 12 * HORA), lt: new Date(t - 12 * HORA) } } }),
  ]);

  for (const c of canais) {
    if (!c.isActive || !ultimosEnvios.some((u) => u.channelId === c.id)) continue;
    if (!proximos.some((p) => p.channelId === c.id)) {
      alertas.push({ nivel: "atencao", tipo: "agenda", texto: `${c.title}: nenhum post agendado para as próximas 24 h.`, link: "/channels" });
    }
  }
  for (const f of falhas) {
    const c = canais.find((x) => x.id === f.channelId);
    alertas.push({
      nivel: "critico",
      tipo: "post",
      texto: `Um post em ${c?.title || "canal"} falhou nas últimas 48 h${f.error ? `: ${f.error.slice(0, 160)}` : ""}.`,
      link: "/channels",
    });
  }

  const n = (g: typeof pixAgora, tipo: string) => (g.find((x) => x.tipo === tipo)?._count as number | undefined) || 0;
  const [gA, pA, gB, pB] = [n(pixAgora, "pix_gerado"), n(pixAgora, "pix_pago"), n(pixAntes, "pix_gerado"), n(pixAntes, "pix_pago")];
  if (gA >= 10 && gB >= 10 && pB > 0 && pA / gA <= (pB / gB) * 0.7) {
    alertas.push({
      nivel: "atencao",
      tipo: "pix",
      texto: `Taxa de pagamento do PIX caiu: ${pct(pA, gA)}% nos últimos 7 dias contra ${pct(pB, gB)}% na semana anterior (${pA} de ${gA} pagos). Confira o gateway e o valor das ofertas.`,
      link: "/fluxo-insights",
    });
  }
  if (bloqueios24 >= 10 && bloqueios24 >= starts24 * 0.25) {
    alertas.push({
      nivel: "atencao",
      tipo: "bloqueios",
      texto: `${bloqueios24} leads bloquearam os bots nas últimas 24 h (${starts24} /start no mesmo período). Revise a frequência e o tom do fluxo.`,
      link: "/fluxo-insights",
    });
  }
  const mediaPor12h = startsSemana / 14;
  if (starts12 === 0 && mediaPor12h >= 5) {
    alertas.push({
      nivel: "critico",
      tipo: "parado",
      texto: `Nenhum /start nas últimas 12 h (o normal é ~${Math.round(mediaPor12h)}). Confira se os bots estão no ar e se os links/anúncios continuam ativos.`,
      link: "/bots",
    });
  }
  return alertas.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === "critico" ? -1 : 1));
}

/** Relatório do período para os bots informados. */
export async function relatorio(input: { botIds: string[]; periodo: Periodo; agora?: Date }) {
  const { botIds, periodo } = input;
  const [fluxo, canais, alertas, testes] = await Promise.all([
    insightsFluxo({ botIds, periodo }),
    insightsCanais({ botIds, periodo }),
    alertasDosBots(botIds, input.agora),
    listarTestesAB(botIds),
  ]);
  const etapas = [...fluxo.etapas]
    .filter((e) => e.vendas || e.pix)
    .sort((x, y) => y.vendas - x.vendas || y.pix - x.pix)
    .slice(0, 5)
    .map((e) => ({ stepId: e.stepId, bot: e.bot, gatilho: e.gatilho, texto: e.texto, leads: e.leads, pix: e.pix, vendas: e.vendas, receitaCents: e.receitaCents, taxaVenda: e.taxaVenda }));
  const posts = canais.posts
    .filter((p) => p.starts || p.vendas || p.reacoes)
    .slice(0, 5)
    .map((p) => ({ id: p.id, canal: p.canal, sentAt: p.sentAt, texto: p.texto, midias: p.midias, starts: p.starts, vendas: p.vendas, reacoes: p.reacoes, receitaCents: p.receitaCents }));
  return {
    periodo: { desde: periodo.desde.toISOString(), ate: periodo.ate.toISOString() },
    vendas: fluxo.resumo,
    vendasAnterior: fluxo.resumoAnterior,
    leadsNaCadencia: fluxo.leadsNaCadencia,
    canais: canais.resumo,
    canaisAnterior: canais.resumoAnterior,
    etapasQueMaisVenderam: etapas,
    melhoresPosts: posts,
    // "nada agendado" já aparece nos alertas
    sacadas: canais.sacadas.filter((s) => !s.texto.includes("nada agendado")),
    alertas,
    testesAB: testes.andamento,
  };
}
