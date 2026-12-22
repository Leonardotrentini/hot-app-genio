/**
 * Uma conversa só por lead: quem pode falar agora e com que distância da última mensagem automática.
 * Vale entre todas as filas (sequência do /start, recuperação de PIX e avisos de acesso).
 */
import { PIX_VALIDADE_MS } from "./amplopay";
import { prisma } from "./prisma";
import { pegarTrava, soltarTrava } from "./travas";

/** Distância mínima entre duas mensagens automáticas para o mesmo lead. */
export const INTERVALO_MS = 60_000;
/** Mesma fila: a anterior pode ter levado alguns segundos para sair. */
const FOLGA_ENVIO_MS = 15_000;
/** Envio parado em "processing" há mais que isso morreu no meio e não segura mais a conversa. */
const PROCESSANDO_MAX_MS = 10 * 60_000;

/** Etapa que não sai e não volta para a fila: status "skipped" com o motivo no payloadJson. */
export const MOTIVOS_PULO = ["recuperacao_pix", "silencio_vencida"] as const;
export type MotivoPulo = (typeof MOTIVOS_PULO)[number];
export const ehMotivoPulo = (r: string): r is MotivoPulo => (MOTIVOS_PULO as readonly string[]).includes(r);

const lerPayload = (s: string): Record<string, unknown> => {
  try {
    return JSON.parse(s || "{}") || {};
  } catch {
    return {};
  }
};
export const dadosPulado = (payloadJson: string, motivo: MotivoPulo) => ({
  status: "skipped",
  payloadJson: JSON.stringify({ ...lerPayload(payloadJson), motivo }),
});

type Lead = { botId: string; telegramUserId: string };

/** Há PIX pendente e ainda valendo do lead neste bot? */
async function pixValendo({ botId, telegramUserId }: Lead) {
  const agora = Date.now();
  const o = await prisma.order.findFirst({
    where: { botId, telegramUserId, status: "pending", createdAt: { gt: new Date(agora - PIX_VALIDADE_MS) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, expiresAt: true },
  });
  if (!o) return false;
  return (o.expiresAt?.getTime() ?? o.createdAt.getTime() + PIX_VALIDADE_MS) > agora;
}

/**
 * A recuperação de PIX é dona da conversa: PIX valendo ou etapa de depois do vencimento ainda por sair.
 * venceuEm = horário da etapa que quer falar: se a recuperação terminou depois dele, a etapa já passou da hora.
 */
export async function recuperacaoNaConversa(lead: Lead, venceuEm?: Date) {
  if (await pixValendo(lead)) return true;
  const n = await prisma.followUp.count({
    where: {
      botId: lead.botId,
      telegramUserId: lead.telegramUserId,
      type: "pix_recovery_late",
      OR: [
        { status: "pending" },
        { status: "processing", updatedAt: { gt: new Date(Date.now() - PROCESSANDO_MAX_MS) } },
        ...(venceuEm ? [{ status: "sent", updatedAt: { gte: venceuEm } }] : []),
      ],
    },
  });
  return n > 0;
}

/** Fila de onde vem a mensagem, e se é etapa em segundos (ritmo de conversa dentro da própria sequência). */
function origem(e: { type: string; payloadJson: string }) {
  if (e.type !== "flow_v2") return { fila: "recuperacao", rapida: false };
  const p = lerPayload(e.payloadJson);
  return { fila: p.gatilho === "vencendo" || p.gatilho === "vencido" ? "acesso" : "fluxo", rapida: Boolean(p.rapida) };
}

const TIPOS = ["flow_v2", "pix_recovery", "pix_recovery_late", "pix_reminder", "downsell"];

/** Outra mensagem automática acabou de sair para este lead (de qualquer fila)? */
export async function falouAgoraPouco(job: Lead & { id: string; type: string; payloadJson: string }) {
  const agora = Date.now();
  const recentes = await prisma.followUp.findMany({
    where: {
      botId: job.botId,
      telegramUserId: job.telegramUserId,
      type: { in: TIPOS },
      status: "sent",
      id: { not: job.id },
      updatedAt: { gt: new Date(agora - INTERVALO_MS) },
    },
    select: { type: true, payloadJson: true, updatedAt: true },
  });
  const eu = origem(job);
  return recentes.some((r) => {
    const outra = origem(r);
    if (outra.fila !== eu.fila) return true;
    // na mesma sequência, as etapas em segundos já foram espaçadas no agendamento
    if (eu.rapida || outra.rapida) return false;
    return r.updatedAt.getTime() > agora - INTERVALO_MS + FOLGA_ENVIO_MS;
  });
}

const TRAVA_ENVIO_MS = 90_000;
const ESPERA_TRAVA_S = 15;

/**
 * Um envio por vez para cada lead: dois crons não podem olhar "ninguém falou agora" ao mesmo tempo.
 * null = o outro envio demorou demais; quem chama tenta no próximo minuto.
 */
export async function comVezDoLead<T>(lead: Lead, fn: () => Promise<T>): Promise<T | null> {
  const trava = `envio:${lead.botId}:${lead.telegramUserId}`;
  let pegou = await pegarTrava(trava, TRAVA_ENVIO_MS);
  for (let i = 0; !pegou && i < ESPERA_TRAVA_S; i += 1) {
    await new Promise((r) => setTimeout(r, 1000));
    pegou = await pegarTrava(trava, TRAVA_ENVIO_MS);
  }
  if (!pegou) return null;
  try {
    return await fn();
  } finally {
    await soltarTrava(trava);
  }
}
