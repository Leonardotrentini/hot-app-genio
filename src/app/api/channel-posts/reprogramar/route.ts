import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { reschedulePost } from "@/lib/channel-posts";
import { parseBrazilLocalDateTime } from "@/lib/security";

export const runtime = "nodejs";

const schema = z.object({
  id: z.string().min(1),
  /** horário de Brasília "YYYY-MM-DDTHH:mm" */
  scheduledAt: z.string().min(1),
  message: z.string().max(4096).optional(),
  channelId: z.string().min(1).optional(),
});

/**
 * Agenda de novo um post que já saiu (ou falhou/foi cancelado): cria um post agendado novo
 * com o mesmo conteúdo. O original fica no canal e no histórico.
 */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe o post e a nova data" }, { status: 400 });
  const { id, scheduledAt, message, channelId } = parsed.data;

  const modelo = modeloDaReq(req);
  const post = await prisma.channelPost.findFirst({ where: { id, ...viaBot(modelo) }, select: { id: true } });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  if (channelId) {
    const canal = await prisma.channel.findFirst({ where: { id: channelId, ...viaBot(modelo) }, select: { id: true } });
    if (!canal) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  }

  try {
    const r = await reschedulePost({ postId: id, quando: parseBrazilLocalDateTime(scheduledAt), texto: message, channelId });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao reprogramar" }, { status: 400 });
  }
}
