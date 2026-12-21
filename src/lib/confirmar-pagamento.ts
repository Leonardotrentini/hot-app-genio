/**
 * Confirmação de pagamento na AmploPay, que limita muito as consultas (429 depois de uma ou duas seguidas).
 * - "não pago" e "não deu para consultar" são respostas diferentes: na dúvida, o pedido continua aberto;
 * - depois de um 429 ou queda, ninguém consulta até a pausa acabar (vale entre instâncias, tabela travas);
 * - quem avisou que pagou (webhook ou botão "Já paguei") e não pôde ser conferido entra numa fila com prioridade.
 */
import { consultarTransacao, isPaidStatus } from "./amplopay";
import { prisma } from "./prisma";

const PAUSA = "amplo:pausa";
const FILA = "conferir:";
const VISTO = "visto:";
const FILA_MS = 48 * 3600_000;

/** pausa = limite ou queda da AmploPay (pare de consultar); erro = só este pedido não pôde ser conferido */
export type Situacao = "pago" | "nao_pago" | "pausa" | "erro";
type Pedido = { id: string; amplopayId: string | null };

const falhou = (o: string) => (e: unknown) => {
  console.error(`[pagamento] ${o}`, e instanceof Error ? e.message : e);
  return null;
};

async function marcar(id: string, ms: number) {
  const expiresAt = new Date(Date.now() + ms);
  await prisma.trava.upsert({ where: { id }, update: { expiresAt }, create: { id, expiresAt } }).catch(falhou("marcar"));
}

export async function situacaoDoPedido(order: Pedido): Promise<Situacao> {
  if (!order.amplopayId || order.amplopayId.startsWith("mock_")) return "nao_pago";
  const pausa = await prisma.trava.findUnique({ where: { id: PAUSA } }).catch(falhou("ler pausa"));
  if (pausa && pausa.expiresAt.getTime() > Date.now()) return "pausa";

  const r = await consultarTransacao(order.amplopayId);
  if (r.ok) return isPaidStatus(r.status) ? "pago" : "nao_pago";
  console.warn("[pagamento] consulta sem resposta", order.id, r.motivo);
  if (r.pausaMs) {
    await marcar(PAUSA, r.pausaMs);
    return "pausa";
  }
  return "erro";
}

/** Alguém avisou que este pedido foi pago, mas não deu para confirmar agora: o cron de 1 minuto confere. */
export const pedirConferencia = (orderId: string) => marcar(FILA + orderId, FILA_MS);

/** Confere na AmploPay e, se foi pago, entrega. */
export async function confirmarPedido(order: Pedido): Promise<Situacao> {
  const s = await situacaoDoPedido(order);
  if (s === "pago") {
    const { markOrderPaid } = await import("./funnel");
    await markOrderPaid(order.id);
  }
  return s;
}

/** Cron de 1 minuto: pedidos com aviso de pagamento ainda não conferido, do mais antigo para o mais novo. */
export async function confirmarAvisados(limite = 20) {
  const fila = await prisma.trava.findMany({
    where: { id: { startsWith: FILA }, expiresAt: { gt: new Date() } },
    orderBy: { expiresAt: "asc" },
    take: limite,
  });
  const out = { fila: fila.length, pagos: 0 };
  for (const { id } of fila) {
    const order = await prisma.order.findUnique({ where: { id: id.slice(FILA.length) }, select: { id: true, amplopayId: true, status: true } });
    const aberto = order && ["pending", "expired"].includes(order.status);
    const s = aberto ? await confirmarPedido(order) : "nao_pago";
    if (s === "pausa") break;
    if (s === "erro") continue;
    if (s === "pago") out.pagos += 1;
    await prisma.trava.deleteMany({ where: { id } });
  }
  return out;
}

/** De quanto em quanto tempo o cron confere de novo cada pedido sem aviso de pagamento. */
const REVER_PENDENTE_MS = 4 * 60_000;
const REVER_VENCIDO_MS = 2 * 3600_000;
/** Vencidos conferidos por rodada: o limite da AmploPay fica livre para quem está comprando agora. */
const VENCIDOS_POR_RODADA = 3;

/** Cron de 5 minutos: PIX valendo e, com folga, os vencidos das últimas 48 h (dá para pagar em cima da hora). */
export async function conferirPedidos(limite = 60) {
  const agora = new Date();
  const desde = new Date(agora.getTime() - 48 * 3600_000);
  const orders = await prisma.order.findMany({
    where: { amplopayId: { not: null }, createdAt: { gte: desde }, status: { in: ["pending", "expired"] } },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, amplopayId: true, status: true },
  });
  const vistos = new Set(
    (await prisma.trava.findMany({ where: { id: { startsWith: VISTO }, expiresAt: { gt: agora } }, select: { id: true } })).map((t) => t.id.slice(VISTO.length)),
  );
  const abertos = orders.filter((o) => !vistos.has(o.id) && !o.amplopayId?.startsWith("mock_"));
  const vez = [
    ...abertos.filter((o) => o.status === "pending").slice(0, limite),
    ...abertos.filter((o) => o.status === "expired").slice(0, VENCIDOS_POR_RODADA),
  ];

  const out = { checked: 0, paid: 0, failed: 0, pending: abertos.length };
  for (const o of vez) {
    const s = await confirmarPedido(o).catch(() => "erro" as const);
    if (s === "pausa") break;
    out.checked += 1;
    if (s === "pago") out.paid += 1;
    if (s === "erro") out.failed += 1;
    await marcar(VISTO + o.id, o.status === "pending" ? REVER_PENDENTE_MS : REVER_VENCIDO_MS);
  }
  return out;
}
