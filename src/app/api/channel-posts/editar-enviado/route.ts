import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { editarPostEnviado } from "@/lib/editar-enviado";

export const runtime = "nodejs";

const schema = z
  .object({ id: z.string().min(1), midiaId: z.string().min(1).optional(), texto: z.string().max(4096).optional() })
  .refine((v) => v.midiaId !== undefined || v.texto !== undefined);

/** Muda a legenda e/ou a mídia de um post já enviado, no mesmo lugar do canal. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Mude a legenda (até 4096 caracteres) ou escolha a mídia nova" }, { status: 400 });
  const { id, midiaId, texto } = parsed.data;
  const post = await prisma.channelPost.findFirst({ where: { id, ...viaBot(modeloDaReq(req)) }, select: { id: true } });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  try {
    return NextResponse.json(await editarPostEnviado({ postId: id, midiaId, texto }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao mudar o post" }, { status: 400 });
  }
}
