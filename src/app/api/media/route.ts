import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listMedia } from "@/lib/media/library";

/** Biblioteca de um bot: só metadados (sem URL, sem file_id). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const botId = q.get("botId");
  if (!botId) return NextResponse.json({ error: "botId obrigatório" }, { status: 400 });
  const pasta = q.get("pasta") ?? undefined;
  const [itens, pastas] = await Promise.all([
    listMedia({ botId, pasta, limite: 2000 }),
    prisma.media.groupBy({ by: ["pasta", "status"], where: { botId }, _count: true }),
  ]);
  const resumo: Record<string, Record<string, number>> = {};
  for (const g of pastas) {
    resumo[g.pasta] ??= {};
    resumo[g.pasta][g.status] = g._count;
  }
  return NextResponse.json({ itens, pastas: resumo });
}
