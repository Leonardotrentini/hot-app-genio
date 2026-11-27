import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const conversation = await prisma.conversation.findUnique({
    where: { id },
    include: {
      bot: { select: { id: true, name: true, username: true } },
      messages: { orderBy: { createdAt: "asc" }, take: 200 },
      lead: true,
    },
  });
  if (!conversation) return NextResponse.json({ error: "Não encontrada" }, { status: 404 });
  await prisma.conversation.update({ where: { id }, data: { unreadCount: 0 } });
  return NextResponse.json(conversation);
}
