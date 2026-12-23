import type { Prisma } from "@prisma/client";
import { botoesPix, copiaNoBotao } from "./pix-botao";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { formatBRL } from "./amplopay";
import { comVezDoLead, dadosPulado, ehMotivoPulo, falouAgoraPouco, INTERVALO_MS } from "./conversa";

export async function schedulePixCadence(input: {
  botId: string;
  orderId: string;
  telegramUserId: string;
  /** desconto com que o PIX foi gerado */
  descontoPct?: number;
}) {
  const { scheduleRecovery } = await import("./pix-recovery");
  await scheduleRecovery(input);
}

export async function cancelOrderFollowUps(orderId: string, opts?: { keepAfterExpiry?: boolean }) {
  await prisma.followUp.updateMany({
    where: {
      orderId,
      status: "pending",
      ...(opts?.keepAfterExpiry ? { NOT: { type: "pix_recovery_late" } } : {}),
    },
    data: { status: "cancelled" },
  });
}

type Resultado = "sent" | "skipped" | "deferred" | "failed";

const ehRecuperacao = (type: string) => type === "pix_recovery" || type === "pix_recovery_late";

/** Outra mensagem está saindo ou acabou de sair para esse lead: tenta de novo no próximo minuto. */
async function adiar({ id, type }: { id: string; type: string }): Promise<Resultado> {
  // a recuperação guarda o horário original: a etapa seguinte não passa na frente e o desconto não volta atrás
  if (ehRecuperacao(type)) {
    await prisma.followUp.update({ where: { id }, data: { status: "pending" } });
    return "deferred";
  }
  await prisma.followUp.update({ where: { id }, data: { status: "pending", runAt: new Date(Date.now() + INTERVALO_MS) } });
  return "skipped";
}

/** Reserva e manda um envio agendado, um por vez para cada lead. Se outro processo já pegou, não faz nada. */
export async function processFollowUp(id: string): Promise<Resultado> {
  const claimed = await prisma.followUp.updateMany({
    where: { id, status: "pending" },
    data: { status: "processing" },
  });
  if (claimed.count === 0) {
    return "skipped";
  }

  const job = await prisma.followUp.findUnique({
    where: { id },
    include: {
      bot: true,
      order: { include: { plan: true } },
    },
  });
  if (!job) return "skipped";
  return (await comVezDoLead(job, () => enviarFollowUp(job))) ?? adiar(job);
}

type Job = Prisma.FollowUpGetPayload<{ include: { bot: true; order: { include: { plan: true } } } }>;

async function enviarFollowUp(job: Job): Promise<Resultado> {
  const { sendPlans } = await import("./funnel");
  try {
    if (job.orderId && job.order) {
      const lateRecovery = job.type === "pix_recovery_late" && job.order.status === "expired";
      if (job.order.status !== "pending" && !lateRecovery) {
        await prisma.followUp.update({
          where: { id: job.id },
          data: { status: "cancelled" },
        });
        return "skipped";
      }
      // antes de consultar a AmploPay, que limita as consultas (o fluxo confere isto em runFlowJob)
      if (await falouAgoraPouco(job)) return await adiar(job);
      if (job.order.amplopayId && !job.order.amplopayId.startsWith("mock_")) {
        const { confirmarPedido } = await import("./confirmar-pagamento");
        if ((await confirmarPedido(job.order)) === "pago") {
          await prisma.followUp.update({
            where: { id: job.id },
            data: { status: "cancelled" },
          });
          return "skipped";
        }
      }
    }

    const tg = createTelegramClient(job.bot.tokenEnc);
    const chatId = Number(job.telegramUserId);

    if (job.type === "flow_v2") {
      const { runFlowJob } = await import("./flow-steps");
      const r = await runFlowJob(job);
      if (r === "rescheduled") {
        return "skipped";
      }
      if (r === "deferred") return await adiar(job);
      if (ehMotivoPulo(r)) {
        await prisma.followUp.update({ where: { id: job.id }, data: dadosPulado(job.payloadJson, r) });
        return "skipped";
      }
      if (r !== "sent") {
        await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
        return "skipped";
      }
    } else if ((job.type === "pix_recovery" || job.type === "pix_recovery_late") && job.order) {
      const { sendRecoveryStep, recoveryStepSchema } = await import("./pix-recovery");
      const payload = JSON.parse(job.payloadJson || "{}");
      const step = recoveryStepSchema.safeParse(payload.step);
      const ok =
        step.success &&
        (await sendRecoveryStep({
          tg: tg as never,
          chatId,
          botId: job.botId,
          step: step.data,
          descontoDoPedido: payload.descontoDoPedido,
          order: job.order,
        }));
      if (!ok) {
        await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
        return "skipped";
      }
      await prisma.order.update({
        where: { id: job.order.id },
        data: step.success && step.data.discountPct ? { downsellSentAt: new Date() } : { reminderSentAt: new Date() },
      });
    } else if (job.type === "pix_reminder" && job.order) {
      const step = JSON.parse(job.payloadJson || "{}").step || 1;
      const kb = botoesPix(job.order, { copiar: "📋 Copiar PIX", verificar: "🔎 Verificar pagamento" });
      const text =
        step === 1
          ? `⏰ Lembrete: seu PIX de ${formatBRL(job.order.amountCents)} ainda está pendente.\n\nPague agora para liberar o acesso.`
          : `🔥 Última chance! O PIX de ${formatBRL(job.order.amountCents)} expira em breve.\n\nToque em Verificar após pagar.`;
      await tg.api.sendMessage(chatId, text, { reply_markup: kb });
      if (job.order.pixCopyPaste && !copiaNoBotao(job.order.pixCopyPaste)) {
        await tg.api.sendMessage(chatId, `<pre>${job.order.pixCopyPaste}</pre>`, {
          parse_mode: "HTML",
        });
      }
      await prisma.order.update({
        where: { id: job.order.id },
        data: { reminderSentAt: new Date() },
      });
    } else if (job.type === "downsell") {
      const offer = await prisma.offer.findFirst({
        where: { botId: job.botId, type: "downsell", isActive: true },
      });
      const discount = offer?.discountPct || 10;
      await sendPlans(job.botId, chatId, {
        discountPct: discount,
        prefix: offer?.message || `😉 Promo ${discount}% — recupere agora:`,
      });
      if (job.orderId) {
        await prisma.order.update({
          where: { id: job.orderId },
          data: { downsellSentAt: new Date() },
        });
      }
    } else if (job.type === "auto_resposta") {
      const { enviarAutoResposta } = await import("./auto-resposta");
      const r = await enviarAutoResposta(job, tg.api);
      if (r !== true) {
        await prisma.followUp.update({ where: { id: job.id }, data: r ? { status: "pending", runAt: r } : { status: "cancelled" } });
        return "skipped";
      }
    } else if (job.type === "flow_step") {
      const payload = JSON.parse(job.payloadJson || "{}") as {
        stepId?: string;
        journeyStartedAt?: string;
      };
      if (!payload.stepId) {
        await prisma.followUp.update({
          where: { id: job.id },
          data: { status: "cancelled" },
        });
        return "skipped";
      }
      const { runFlowStep } = await import("./flow-runtime");
      await runFlowStep({
        botId: job.botId,
        chatId,
        stepId: payload.stepId,
        journeyStartedAt: payload.journeyStartedAt || undefined,
      });
    }

    await prisma.followUp.update({
      where: { id: job.id },
      data: { status: "sent" },
    });
    return "sent";
  } catch (e) {
    const { isBlockedError } = await import("./tg-throttle");
    if (isBlockedError(e)) {
      // usuário bloqueou o bot: lead inativo e nada mais agendado para ele
      const { markBlocked } = await import("./flow-steps");
      await markBlocked(job.botId, job.telegramUserId);
      await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
      return "skipped";
    }
    await prisma.followUp.update({
      where: { id: job.id },
      data: {
        status: "failed",
        payloadJson: JSON.stringify({
          ...(JSON.parse(job.payloadJson || "{}") || {}),
          error: e instanceof Error ? e.message : String(e),
        }),
      },
    });
  }
  return "failed";
}

/** Pessoas atendidas ao mesmo tempo. */
const PARALELO = 5;
/** Depois disso não começa envio novo: o cron de 1 minuto continua de onde parou. */
const PRAZO_MS = 50_000;

/**
 * Manda o que está na hora, em ordem para cada pessoa e várias pessoas ao mesmo tempo.
 * Da recuperação de PIX sai no máximo uma mensagem por pessoa a cada rodada: a próxima espera o minuto seguinte.
 * semFluxo: deixa as etapas flow_v2 para o despacharEtapas, que respeita a distância entre elas.
 */
export async function processDueFollowUps(limit = 1000, opts: { semFluxo?: boolean; prazoMs?: number } = {}) {
  const inicio = Date.now();
  const due = await prisma.followUp.findMany({
    where: { status: "pending", runAt: { lte: new Date(inicio) }, ...(opts.semFluxo ? { type: { not: "flow_v2" } } : {}) },
    // etapas no mesmo horário saem na ordem em que foram criadas
    orderBy: [{ runAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true, botId: true, telegramUserId: true, type: true },
  });
  const porLead = new Map<string, typeof due>();
  for (const r of due) {
    const k = `${r.botId}:${r.telegramUserId}`;
    porLead.set(k, [...(porLead.get(k) ?? []), r]);
  }

  let sent = 0;
  let skipped = 0;
  const filas = [...porLead.values()];
  const atender = async () => {
    for (let fila = filas.shift(); fila; fila = filas.shift()) {
      let recuperacaoFalou = false;
      for (const row of fila) {
        if (Date.now() - inicio > (opts.prazoMs ?? PRAZO_MS)) return;
        if (recuperacaoFalou && ehRecuperacao(row.type)) continue;
        try {
          const r = await processFollowUp(row.id);
          if (r === "sent") sent += 1;
          else if (r !== "failed") skipped += 1;
          if (ehRecuperacao(row.type) && (r === "sent" || r === "deferred")) recuperacaoFalou = true;
        } catch (e) {
          // o erro de uma pessoa não para a fila das outras
          console.error("[followups] envio", row.id, e instanceof Error ? e.message : "erro");
        }
      }
    }
  };
  await Promise.all(Array.from({ length: PARALELO }, atender));

  return { due: due.length, sent, skipped };
}
