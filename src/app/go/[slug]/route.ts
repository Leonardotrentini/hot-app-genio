import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const link = await prisma.smartLink.findUnique({ where: { slug } });
  if (!link || !link.isActive) {
    return NextResponse.redirect(new URL("/", process.env.APP_URL || "http://localhost:3000"));
  }

  await prisma.smartLink.update({
    where: { id: link.id },
    data: { clicks: { increment: 1 } },
  });

  let botIds: string[] = [];
  try {
    botIds = JSON.parse(link.botIdsJson || "[]");
  } catch {
    botIds = [];
  }
  if (link.botId) botIds = [link.botId, ...botIds];

  const bot = botIds.length
    ? await prisma.bot.findFirst({ where: { id: { in: botIds }, isActive: true } })
    : null;

  if (bot?.username) {
    await prisma.smartLink.update({
      where: { id: link.id },
      data: { botStarts: { increment: 1 } },
    });
    return NextResponse.redirect(`https://t.me/${bot.username}?start=${slug}`);
  }

  return NextResponse.json({ error: "Nenhum bot vinculado a este link" }, { status: 404 });
}
