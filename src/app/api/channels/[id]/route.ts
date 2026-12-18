import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { botoesSchema } from "@/lib/channel-buttons";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().min(1).optional(),
  inviteLink: z.string().url().optional().nullable().or(z.literal("")),
  chatId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
  /** botões dos posts sem botões próprios */
  botoesPadrao: botoesSchema.optional(),
  /** texto da mensagem com os botões depois de um álbum */
  textoBotoesAlbum: z.string().trim().min(1).max(200).optional(),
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
    const botao = parsed.error.issues.find((i) => i.path[0] === "botoesPadrao");
    return NextResponse.json(
      { error: botao ? `Botões padrão: ${botao.message}` : "Dados inválidos", details: parsed.error.flatten() },
      { status: 400 },
    );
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
      ...(data.botoesPadrao !== undefined ? { botoesPadraoJson: JSON.stringify(data.botoesPadrao) } : {}),
      ...(data.textoBotoesAlbum !== undefined ? { textoBotoesAlbum: data.textoBotoesAlbum } : {}),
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
