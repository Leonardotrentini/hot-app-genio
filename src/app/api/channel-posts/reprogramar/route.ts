import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { publishChannelPost, reschedulePost } from "@/lib/channel-posts";
import { parseBrazilLocalDateTime } from "@/lib/security";
import { botoesSchema } from "@/lib/channel-buttons";

export const runtime = "nodejs";
/** postar agora pode baixar e reenviar vídeo de até 50 MB */
export const maxDuration = 60;

const schema = z.object({
  id: z.string().min(1),
  /** horário de Brasília "YYYY-MM-DDTHH:mm" (dispensado com sendNow) */
  scheduledAt: z.string().min(1).optional(),
  /** posta a cópia na hora em vez de agendar */
  sendNow: z.boolean().optional(),
  message: z.string().max(4096).optional(),
  channelId: z.string().min(1).optional(),
  /** botões do post novo (null = padrão do canal; omitido = os do original) */
  botoes: botoesSchema.nullable().optional(),
});

/**
 * Agenda de novo um post que já saiu (ou falhou/foi cancelado): cria um post agendado novo
 * com o mesmo conteúdo. O original fica no canal e no histórico.
 */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const botao = parsed.error.issues.find((i) => i.path[0] === "botoes");
    return NextResponse.json({ error: botao ? `Botões: ${botao.message}` : "Informe o post e a nova data" }, { status: 400 });
  }
  const { id, scheduledAt, message, channelId, sendNow, botoes } = parsed.data;
  if (!sendNow && !scheduledAt) return NextResponse.json({ error: "Informe a nova data ou poste agora" }, { status: 400 });

  const modelo = modeloDaReq(req);
  const post = await prisma.channelPost.findFirst({ where: { id, ...viaBot(modelo) }, select: { id: true } });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  if (channelId) {
    const canal = await prisma.channel.findFirst({ where: { id: channelId, ...viaBot(modelo) }, select: { id: true } });
    if (!canal) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
  }

  try {
    const quando = sendNow ? new Date() : parseBrazilLocalDateTime(String(scheduledAt));
    const r = await reschedulePost({ postId: id, quando, texto: message, channelId, botoes });
    if (!sendNow) return NextResponse.json(r);
    try {
      const enviado = await publishChannelPost(r.novo.id);
      return NextResponse.json({ ...r, enviadoAgora: true, novo: { ...r.novo, status: enviado.status, enviadoEm: enviado.sentAt } });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // o cron pegou a cópia no mesmo instante: ela está saindo por lá
      if (/já em processamento/.test(msg)) return NextResponse.json({ ...r, enviadoAgora: true });
      // a cópia fica com status "failed" no histórico, com o motivo
      return NextResponse.json(
        { error: `Cópia criada, mas o envio falhou: ${msg}`, novo: r.novo },
        { status: 502 },
      );
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao reprogramar" }, { status: 400 });
  }
}
