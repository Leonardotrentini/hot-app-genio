import { readFileSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

type Snapshot = {
  automations: Array<{
    syntrexId: number;
    botSyntrexId: number;
    name: string;
    trigger: string;
    startMessage: string;
    ctaText: string;
    plans: Array<{
      name: string;
      priceCents: number;
      durationDays: number;
      billingType: string;
      billingCycle?: string;
    }>;
    orderBump: { name: string; priceCents: number } | null;
    downsellPct: number;
  }>;
};

async function main() {
  const raw = readFileSync(join(process.cwd(), "scripts/syntrex-import-snapshot.json"), "utf8");
  const snap = JSON.parse(raw) as Snapshot;

  const bots = await prisma.bot.findMany({ where: { isActive: true } });
  if (!bots.length) throw new Error("Nenhum bot ativo no HOT Ops. Cadastre um bot primeiro.");

  // mapeia 1º bot HOT para fluxo front; se houver mais bots, usa round-robin
  const botByIndex = (i: number) => bots[Math.min(i, bots.length - 1)];

  let plansCreated = 0;
  let autosCreated = 0;

  for (let i = 0; i < snap.automations.length; i++) {
    const auto = snap.automations[i];
    const bot = botByIndex(i);

    const channel = await prisma.channel.findFirst({
      where: { botId: bot.id, isActive: true, NOT: { chatId: { startsWith: "pending:" } } },
      orderBy: { createdAt: "asc" },
    });

    for (const p of auto.plans) {
      const existing = await prisma.plan.findFirst({
        where: { botId: bot.id, name: p.name },
      });
      if (existing) {
        await prisma.plan.update({
          where: { id: existing.id },
          data: {
            priceCents: p.priceCents,
            durationDays: p.durationDays,
            billingType: p.billingType,
            billingCycle: p.billingCycle || null,
            isActive: true,
            channelId: channel?.id || existing.channelId,
            accessMethod: "invite_link",
            deliveryType: "channel",
          },
        });
      } else {
        await prisma.plan.create({
          data: {
            botId: bot.id,
            name: p.name,
            priceCents: p.priceCents,
            durationDays: p.durationDays,
            billingType: p.billingType,
            billingCycle: p.billingCycle || null,
            isActive: true,
            channelId: channel?.id || null,
            accessMethod: "invite_link",
            deliveryType: "channel",
          },
        });
        plansCreated += 1;
      }
    }

    if (auto.orderBump) {
      await prisma.offer.upsert({
        where: { id: `bump-${bot.id}` },
        update: {
          name: auto.orderBump.name,
          priceCents: auto.orderBump.priceCents,
          message: `Quer adicionar ${auto.orderBump.name} por +R$ ${(auto.orderBump.priceCents / 100).toFixed(2).replace(".", ",")}?`,
          isActive: true,
          type: "order_bump",
          stage: "initial",
        },
        create: {
          id: `bump-${bot.id}`,
          botId: bot.id,
          type: "order_bump",
          stage: "initial",
          name: auto.orderBump.name,
          priceCents: auto.orderBump.priceCents,
          message: `Quer adicionar ${auto.orderBump.name} por +R$ ${(auto.orderBump.priceCents / 100).toFixed(2).replace(".", ",")}?`,
          isActive: true,
        },
      });
    }

    await prisma.offer.upsert({
      where: { id: `downsell-${bot.id}` },
      update: {
        discountPct: auto.downsellPct,
        message: `😉 Ainda dá tempo! Promo ${auto.downsellPct}% pra liberar agora:`,
        isActive: true,
        type: "downsell",
        stage: "downsell",
        name: `Downsell ${auto.downsellPct}%`,
      },
      create: {
        id: `downsell-${bot.id}`,
        botId: bot.id,
        type: "downsell",
        stage: "downsell",
        name: `Downsell ${auto.downsellPct}%`,
        discountPct: auto.downsellPct,
        message: `😉 Ainda dá tempo! Promo ${auto.downsellPct}% pra liberar agora:`,
        isActive: true,
      },
    });

    const graphJson = JSON.stringify({
      source: "syntrex",
      syntrexId: auto.syntrexId,
      botSyntrexId: auto.botSyntrexId,
      importedAt: new Date().toISOString(),
      plans: auto.plans,
      orderBump: auto.orderBump,
      downsellPct: auto.downsellPct,
    });

    const existingAuto = await prisma.automation.findFirst({
      where: { syntrexId: auto.syntrexId },
    });
    if (existingAuto) {
      await prisma.automation.update({
        where: { id: existingAuto.id },
        data: {
          botId: bot.id,
          name: auto.name,
          triggerType: auto.trigger,
          startMessage: auto.startMessage,
          ctaText: auto.ctaText,
          graphJson,
          isActive: i === 0,
        },
      });
    } else {
      await prisma.automation.create({
        data: {
          botId: bot.id,
          name: auto.name,
          syntrexId: auto.syntrexId,
          triggerType: auto.trigger,
          startMessage: auto.startMessage,
          ctaText: auto.ctaText,
          graphJson,
          isActive: i === 0,
        },
      });
      autosCreated += 1;
    }

    // aplica o primeiro fluxo ativo no bot
    if (i === 0) {
      await prisma.bot.update({
        where: { id: bot.id },
        data: {
          startMessage: auto.startMessage,
          ctaText: auto.ctaText,
          ctaEnabled: true,
          mode: "guided",
          flowGraph: graphJson,
        },
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        bots: bots.map((b) => ({ id: b.id, name: b.name, username: b.username })),
        plansCreated,
        autosCreated,
        automations: await prisma.automation.count(),
        activePlans: await prisma.plan.count({ where: { isActive: true } }),
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
