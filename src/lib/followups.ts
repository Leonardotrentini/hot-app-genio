import { InlineKeyboard } from "grammy";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";
import { formatBRL, getTransactionStatus, isPaidStatus } from "./amplopay";

export async function schedulePixCadence(input: {
  botId: string;
  orderId: string;
  telegramUserId: string;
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

export async function processDueFollowUps(limit = 40) {
  const { markOrderPaid, sendPlans } = await import("./funnel");
  const due = await prisma.followUp.findMany({
    where: { status: "pending", runAt: { lte: new Date() } },
    orderBy: { runAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let sent = 0;
  let skipped = 0;

  for (const row of due) {
    const claimed = await prisma.followUp.updateMany({
      where: { id: row.id, status: "pending" },
      data: { status: "processing" },
    });
    if (claimed.count === 0) {
      skipped += 1;
      continue;
    }

    const job = await prisma.followUp.findUnique({
      where: { id: row.id },
      include: {
        bot: true,
        order: { include: { plan: true } },
      },
    });
    if (!job) continue;

    try {
      if (job.orderId && job.order) {
        const lateRecovery = job.type === "pix_recovery_late" && job.order.status === "expired";
        if (job.order.status !== "pending" && !lateRecovery) {
          await prisma.followUp.update({
            where: { id: job.id },
            data: { status: "cancelled" },
          });
          skipped += 1;
          continue;
        }
        if (job.order.amplopayId && !job.order.amplopayId.startsWith("mock_")) {
          const tx = await getTransactionStatus(job.order.amplopayId);
          if (tx && isPaidStatus(tx.status)) {
            await markOrderPaid(job.order.id);
            await prisma.followUp.update({
              where: { id: job.id },
              data: { status: "cancelled" },
            });
            skipped += 1;
            continue;
          }
        }
      }

      const tg = createTelegramClient(job.bot.tokenEnc);
      const chatId = Number(job.telegramUserId);

      if (job.type === "flow_v2") {
        const { runFlowJob } = await import("./flow-steps");
        const r = await runFlowJob(job);
        if (r === "rescheduled") {
          skipped += 1;
          continue;
        }
        if (r === "deferred") {
          // outra etapa saiu para esse lead há menos de 1 min: tenta de novo no próximo minuto
          await prisma.followUp.update({
            where: { id: job.id },
            data: { status: "pending", runAt: new Date(Date.now() + 60_000) },
          });
          skipped += 1;
          continue;
        }
        if (r !== "sent") {
          await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
          skipped += 1;
          continue;
        }
      } else if ((job.type === "pix_recovery" || job.type === "pix_recovery_late") && job.order) {
        const { sendRecoveryStep, recoveryStepSchema } = await import("./pix-recovery");
        const step = recoveryStepSchema.safeParse(JSON.parse(job.payloadJson || "{}").step);
        const ok =
          step.success &&
          (await sendRecoveryStep({
            tg: tg as never,
            chatId,
            botId: job.botId,
            step: step.data,
            order: job.order,
          }));
        if (!ok) {
          await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
          skipped += 1;
          continue;
        }
        await prisma.order.update({
          where: { id: job.order.id },
          data: step.success && step.data.discountPct ? { downsellSentAt: new Date() } : { reminderSentAt: new Date() },
        });
      } else if (job.type === "pix_reminder" && job.order) {
        const step = JSON.parse(job.payloadJson || "{}").step || 1;
        const kb = new InlineKeyboard()
          .text("🔎 Verificar pagamento", `verify:${job.order.id}`)
          .row()
          .text("📋 Copiar PIX", `copypix:${job.order.id}`);
        const text =
          step === 1
            ? `⏰ Lembrete: seu PIX de ${formatBRL(job.order.amountCents)} ainda está pendente.\n\nPague agora para liberar o acesso.`
            : `🔥 Última chance! O PIX de ${formatBRL(job.order.amountCents)} expira em breve.\n\nToque em Verificar após pagar.`;
        await tg.api.sendMessage(chatId, text, { reply_markup: kb });
        if (job.order.pixCopyPaste) {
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
          skipped += 1;
          continue;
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
      sent += 1;
    } catch (e) {
      const { isBlockedError } = await import("./tg-throttle");
      if (isBlockedError(e)) {
        // usuário bloqueou o bot: lead inativo e nada mais agendado para ele
        const { markBlocked } = await import("./flow-steps");
        await markBlocked(job.botId, job.telegramUserId);
        await prisma.followUp.update({ where: { id: job.id }, data: { status: "cancelled" } });
        skipped += 1;
        continue;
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
  }

  return { due: due.length, sent, skipped };
}
