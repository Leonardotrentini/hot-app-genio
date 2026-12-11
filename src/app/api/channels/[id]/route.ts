import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().min(1).optional(),
  inviteLink: z.string().url().optional().nullable().or(z.literal("")),
  chatId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});

function normalizeInvite(link?: string | null) {
  const raw = (link || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (!u.hostname.includes("t.me")) return raw;
    return `https://t.me${u.pathname}`;
  } catch {
    return raw;
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos", details: parsed.error.flatten() }, { status: 400 });
  }

  const existing = await prisma.channel.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  }

  const data = parsed.data;
  const nextChatId = data.chatId?.trim();
  if (nextChatId && nextChatId !== existing.chatId) {
    const clash = await prisma.channel.findFirst({
      where: { botId: existing.botId, chatId: nextChatId, NOT: { id } },
    });
    if (clash) {
      return NextResponse.json({ error: "Já existe canal com este Chat ID neste bot" }, { status: 409 });
    }
  }

  const channel = await prisma.channel.update({
    where: { id },
    data: {
      ...(data.title !== undefined ? { title: data.title.trim() } : {}),
      ...(data.inviteLink !== undefined ? { inviteLink: normalizeInvite(data.inviteLink) } : {}),
      ...(nextChatId ? { chatId: nextChatId } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
    },
    include: {
      bot: { select: { id: true, name: true, username: true } },
      _count: { select: { memberships: true } },
    },
  });

  return NextResponse.json(channel);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  await prisma.channel.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
