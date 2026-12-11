import { addHours } from "date-fns";
import { prisma } from "./prisma";
import { createTelegramClient } from "./telegram";

function delayMs(speed: string) {
  if (speed === "slow") return 1200;
  if (speed === "fast") return 250;
  return 600;
}

export async function processDueMailings(limit = 5) {
  const due = await prisma.mailing.findMany({
    where: {
      OR: [
        { status: "scheduled", scheduleAt: { lte: new Date() } },
        { status: "active", sendType: "recurring", scheduleAt: { lte: new Date() } },
      ],
    },
    include: { bot: true },
    orderBy: { scheduleAt: "asc" },
    take: limit,
  });

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const mailing of due) {
    const claimed = await prisma.mailing.updateMany({
      where: { id: mailing.id, status: { in: ["scheduled", "active"] } },
      data: { status: "processing" },
    });
    if (claimed.count === 0) continue;
    processed += 1;

    try {
      const audienceWhere =
        mailing.audience === "customers"
          ? { botId: mailing.botId, status: "customer" }
          : mailing.audience === "active_members"
            ? undefined
            : { botId: mailing.botId };

      let targets: { telegramUserId: string; telegramUsername?: string | null }[] = [];
      const pixUnpaid = mailing.audience.startsWith("pix_unpaid:");
      if (pixUnpaid) {
        const { pixUnpaidTargets } = await import("./pix-recovery");
        targets = await pixUnpaidTargets(mailing.botId, Number(mailing.audience.split(":")[1]) || 7);
      } else if (mailing.audience === "active_members") {
        const members = await prisma.membership.findMany({
          where: {
            botId: mailing.botId,
            status: "active",
            expiresAt: { gt: new Date() },
          },
          select: { telegramUserId: true, telegramUsername: true },
          take: 5000,
        });
        targets = members;
      } else {
        const leads = await prisma.lead.findMany({
          where: audienceWhere,
          select: { telegramUserId: true, telegramUsername: true },
          take: 5000,
        });
        targets = leads;
      }

      // fallback: conversas se não houver leads (nunca para "PIX não pago")
      if (!targets.length && !pixUnpaid) {
        const conv = await prisma.conversation.findMany({
          where: { botId: mailing.botId },
          select: { telegramUserId: true, telegramUsername: true },
          take: 5000,
        });
        targets = conv;
      }

      const tg = createTelegramClient(mailing.bot.tokenEnc);
      const wait = delayMs(mailing.speed);
      let ok = 0;
      for (const t of targets) {
        try {
          await tg.api.sendMessage(Number(t.telegramUserId), mailing.message, {
            parse_mode: "HTML",
          });
          if (pixUnpaid && mailing.discountPct) {
            const { sendPlans } = await import("./funnel");
            await sendPlans(mailing.botId, Number(t.telegramUserId), {
              discountPct: mailing.discountPct,
              prefix: `🔥 ${mailing.discountPct}% de desconto só pra você:`,
            });
          }
          ok += 1;
          if (wait) await new Promise((r) => setTimeout(r, wait));
        } catch {
          failed += 1;
        }
      }
      sent += ok;

      if (mailing.sendType === "recurring" && mailing.everyHours) {
        await prisma.mailing.update({
          where: { id: mailing.id },
          data: {
            status: "active",
            sentCount: { increment: ok },
            scheduleAt: addHours(new Date(), mailing.everyHours),
          },
        });
      } else {
        await prisma.mailing.update({
          where: { id: mailing.id },
          data: {
            status: "sent",
            sentCount: { increment: ok },
          },
        });
      }
    } catch (e) {
      await prisma.mailing.update({
        where: { id: mailing.id },
        data: {
          status: "failed",
        },
      });
      failed += 1;
      console.error("mailing failed", mailing.id, e);
    }
  }

  return { due: due.length, processed, sent, failed };
}
