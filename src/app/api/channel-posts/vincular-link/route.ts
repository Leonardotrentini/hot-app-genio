import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { vincularPostPeloLink } from "@/lib/editar-enviado";

export const runtime = "nodejs";

const schema = z.object({ id: z.string().min(1), link: z.string().min(1).max(300) });

/** Guarda o id da mensagem de um post antigo a partir do link do post no Telegram. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Cole o link do post" }, { status: 400 });
  const { id, link } = parsed.data;
  const post = await prisma.channelPost.findFirst({ where: { id, ...viaBot(modeloDaReq(req)) }, select: { id: true } });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await vincularPostPeloLink({ postId: id, link }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao conferir o link" }, { status: 400 });
  }
}
