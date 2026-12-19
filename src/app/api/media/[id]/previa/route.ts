import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { assinarEnvioPrevia } from "@/lib/media/previas";

type Ctx = { params: Promise<{ id: string }> };

/** Onde o navegador grava a cópia pequena do vídeo, usada só na prévia do painel. */
export async function POST(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const media = await prisma.media.findUnique({ where: { id }, select: { tipo: true } });
  if (media?.tipo !== "video") return NextResponse.json({ error: "Vídeo não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await assinarEnvioPrevia(id));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao preparar a prévia" }, { status: 502 });
  }
}
