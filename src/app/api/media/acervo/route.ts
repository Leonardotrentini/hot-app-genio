import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { botWhere, modeloDaReq } from "@/lib/modelos";
import { listarAcervo, type FiltroUso } from "@/lib/media/acervo";

const USOS = ["todas", "nunca", "fluxo", "posts", "sem_uso_recente"];

/** GET /api/media/acervo?botId=&pasta=&tipo=&status=&uso=&dias=&q=&limite=&offset= (sem botId: bots da modelo do seletor) */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const botId = q.get("botId");
  const botIds = botId
    ? [botId]
    : (await prisma.bot.findMany({ where: botWhere(modeloDaReq(req)), select: { id: true } })).map((b) => b.id);
  const uso = q.get("uso");
  if (uso && !USOS.includes(uso)) return NextResponse.json({ error: "uso inválido" }, { status: 400 });
  return NextResponse.json(
    await listarAcervo({
      botIds,
      pasta: q.get("pasta"),
      tipo: q.get("tipo"),
      status: q.get("status"),
      uso: (uso as FiltroUso) || null,
      dias: Number(q.get("dias")) || null,
      q: q.get("q"),
      limite: Number(q.get("limite")) || 200,
      offset: Number(q.get("offset")) || 0,
    }),
  );
}
