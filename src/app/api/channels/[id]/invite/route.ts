import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createChannelInvite } from "@/lib/telegram";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({
  name: z.string().optional(),
  memberLimit: z.number().int().positive().optional(),
  expireHours: z.number().int().positive().optional(),
  planId: z.string().optional(),
});

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const channel = await prisma.channel.findUnique({
    where: { id },
    include: { bot: true },
  });
  if (!channel) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });

  const expireDate = parsed.data.expireHours
    ? Math.floor(Date.now() / 1000) + parsed.data.expireHours * 3600
    : undefined;

  try {
    const link = await createChannelInvite(channel.bot.tokenEnc, channel.chatId, {
      name: parsed.data.name,
      memberLimit: parsed.data.memberLimit,
      expireDate,
    });

    const saved = await prisma.inviteLink.create({
      data: {
        channelId: channel.id,
        planId: parsed.data.planId || null,
        inviteUrl: link.invite_link,
        inviteName: parsed.data.name || null,
        memberLimit: parsed.data.memberLimit || null,
        expireDate: expireDate ? new Date(expireDate * 1000) : null,
      },
    });

    return NextResponse.json(saved);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha ao criar invite";
    return NextResponse.json(
      { error: `${msg}. Confirme que o bot é admin do canal.` },
      { status: 400 },
    );
  }
}
