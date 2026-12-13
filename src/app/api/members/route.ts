import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { deliverMembershipInvite, grantMembership } from "@/lib/memberships";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const status = url.searchParams.get("status") || undefined;
  const channelId = url.searchParams.get("channelId") || undefined;
  const q = url.searchParams.get("q") || undefined;

  const members = await prisma.membership.findMany({
    where: {
      status: status || undefined,
      channelId: channelId || undefined,
      ...viaBot(modeloDaReq(req)),
      OR: q
        ? [
            { telegramUserId: { contains: q } },
            { telegramUsername: { contains: q } },
          ]
        : undefined,
    },
    include: {
      channel: { select: { id: true, title: true, botId: true } },
      bot: { select: { id: true, name: true, username: true } },
      plan: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return NextResponse.json(members);
}

const grantSchema = z.object({
  botId: z.string(),
  channelId: z.string(),
  telegramUserId: z.string().min(1),
  telegramUsername: z.string().optional(),
  planId: z.string().optional(),
  durationDays: z.number().int().positive().default(30),
  sendInvite: z.boolean().default(true),
});

export async function POST(req: Request) {
  const parsed = grantSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  try {
    const { assertNotVaultChannels } = await import("@/lib/vault");
    await assertNotVaultChannels([parsed.data.channelId]);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Canal inválido" }, { status: 400 });
  }

  try {
    const membership = await grantMembership(parsed.data);
    let inviteUrl: string | undefined;
    if (parsed.data.sendInvite) {
      try {
        const delivered = await deliverMembershipInvite(membership.id);
        inviteUrl = delivered.inviteUrl;
      } catch (e) {
        await prisma.auditLog.create({
          data: {
            botId: parsed.data.botId,
            action: "membership.granted_no_invite",
            meta: JSON.stringify({
              membershipId: membership.id,
              error: e instanceof Error ? e.message : String(e),
            }),
          },
        });
        return NextResponse.json(
          {
            ...membership,
            warning: e instanceof Error ? e.message : String(e),
          },
          { status: 201 },
        );
      }
    }

    await prisma.auditLog.create({
      data: {
        botId: parsed.data.botId,
        action: "membership.granted",
        meta: JSON.stringify({
          membershipId: membership.id,
          telegramUserId: membership.telegramUserId,
          inviteUrl,
        }),
      },
    });

    return NextResponse.json({ ...membership, inviteUrl });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}
