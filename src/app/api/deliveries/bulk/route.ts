import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  deliverMembershipInvite,
  grantMembership,
  revokeMembership,
} from "@/lib/memberships";

const schema = z.object({
  audience: z.enum(["plan_payers", "leads"]),
  botId: z.string().min(1),
  planId: z.string().optional(),
  channelIds: z.array(z.string()).min(1).max(20),
  action: z.enum(["grant", "revoke"]),
  durationDays: z.number().int().positive().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos", details: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  if (data.audience === "plan_payers" && !data.planId) {
    return NextResponse.json({ error: "Informe o plano para audiência de pagantes" }, { status: 400 });
  }

  const bot = await prisma.bot.findUnique({ where: { id: data.botId } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });

  const channels = await prisma.channel.findMany({
    where: { id: { in: data.channelIds }, botId: data.botId },
  });
  if (channels.length !== data.channelIds.length) {
    return NextResponse.json({ error: "Um ou mais canais não pertencem a este bot" }, { status: 400 });
  }
  if (channels.some((c) => c.chatId.startsWith("pending:"))) {
    return NextResponse.json({ error: "Há canal com Chat ID pendente" }, { status: 400 });
  }

  let users: Array<{ telegramUserId: string; telegramUsername?: string | null }> = [];

  if (data.audience === "plan_payers" && data.planId) {
    const plan = await prisma.plan.findUnique({ where: { id: data.planId } });
    if (!plan || (plan.botId && plan.botId !== data.botId)) {
      return NextResponse.json({ error: "Plano inválido para este bot" }, { status: 400 });
    }

    const orders = await prisma.order.findMany({
      where: {
        planId: data.planId,
        botId: data.botId,
        status: "paid",
      },
      select: { telegramUserId: true, telegramUsername: true },
      take: 5000,
    });

    const memberships = await prisma.membership.findMany({
      where: {
        planId: data.planId,
        botId: data.botId,
      },
      select: { telegramUserId: true, telegramUsername: true },
      take: 5000,
    });

    const map = new Map<string, { telegramUserId: string; telegramUsername?: string | null }>();
    for (const row of [...orders, ...memberships]) {
      if (!row.telegramUserId) continue;
      if (!map.has(row.telegramUserId)) {
        map.set(row.telegramUserId, {
          telegramUserId: row.telegramUserId,
          telegramUsername: row.telegramUsername,
        });
      }
    }
    users = [...map.values()];
  } else {
    const leads = await prisma.lead.findMany({
      where: { botId: data.botId },
      select: { telegramUserId: true, telegramUsername: true },
      take: 5000,
    });
    users = leads.map((l) => ({
      telegramUserId: l.telegramUserId,
      telegramUsername: l.telegramUsername,
    }));
  }

  if (users.length === 0) {
    return NextResponse.json({ ok: true, audienceCount: 0, okCount: 0, failCount: 0, errors: [] });
  }

  const durationDays =
    data.durationDays ||
    (data.planId
      ? (await prisma.plan.findUnique({ where: { id: data.planId } }))?.durationDays
      : undefined) ||
    30;

  let okCount = 0;
  let failCount = 0;
  const errors: string[] = [];

  for (const user of users) {
    for (const channel of channels) {
      try {
        if (data.action === "grant") {
          const membership = await grantMembership({
            botId: data.botId,
            channelId: channel.id,
            planId: data.planId || null,
            telegramUserId: user.telegramUserId,
            telegramUsername: user.telegramUsername,
            durationDays,
          });
          try {
            await deliverMembershipInvite(membership.id);
          } catch (e) {
            // membership ok even if invite fails
            errors.push(
              `${user.telegramUserId}/${channel.title}: invite ${e instanceof Error ? e.message : String(e)}`,
            );
          }
          okCount += 1;
        } else {
          const membership = await prisma.membership.findUnique({
            where: {
              botId_channelId_telegramUserId: {
                botId: data.botId,
                channelId: channel.id,
                telegramUserId: user.telegramUserId,
              },
            },
          });
          if (!membership || membership.status === "revoked" || membership.status === "expired") {
            continue;
          }
          await revokeMembership(membership.id, true);
          okCount += 1;
        }
      } catch (e) {
        failCount += 1;
        if (errors.length < 40) {
          errors.push(
            `${user.telegramUserId}/${channel.title}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    }
  }

  return NextResponse.json({
    ok: true,
    audienceCount: users.length,
    channelCount: channels.length,
    okCount,
    failCount,
    errors,
  });
}
