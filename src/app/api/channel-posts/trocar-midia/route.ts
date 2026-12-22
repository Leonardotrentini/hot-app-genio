import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { trocarMidiaDoPost } from "@/lib/trocar-midia";

export const runtime = "nodejs";

const schema = z.object({ id: z.string().min(1), midiaId: z.string().min(1) });

/** Troca a mídia de um post já enviado, no mesmo lugar do canal. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Escolha a mídia nova" }, { status: 400 });
  const { id, midiaId } = parsed.data;
  const post = await prisma.channelPost.findFirst({ where: { id, ...viaBot(modeloDaReq(req)) }, select: { id: true } });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await trocarMidiaDoPost({ postId: id, midiaId }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao trocar a mídia" }, { status: 400 });
  }
}
