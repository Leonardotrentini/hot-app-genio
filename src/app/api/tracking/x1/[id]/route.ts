import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

type Ctx = { params: Promise<{ id: string }> };

/** Só exclui conta sem histórico e sem link apontando para ela. */
export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const [conversas, links] = await Promise.all([
    prisma.x1Conversa.count({ where: { accountId: id } }),
    prisma.smartLink.count({ where: { x1AccountId: id } }),
  ]);
  if (conversas || links) {
    return NextResponse.json({ error: "Esta conta tem conversas ou links e não pode ser excluída" }, { status: 400 });
  }
  await prisma.x1Account.deleteMany({ where: { id } });
  return NextResponse.json({ ok: true });
}
