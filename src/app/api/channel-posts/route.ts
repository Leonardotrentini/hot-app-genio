import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { publishChannelPost } from "@/lib/channel-posts";

export async function GET(req: Request) {
  const channelId = new URL(req.url).searchParams.get("channelId") || undefined;
  const posts = await prisma.channelPost.findMany({
    where: channelId ? { channelId } : undefined,
    include: {
      channel: { select: { id: true, title: true } },
      bot: { select: { id: true, name: true, username: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return NextResponse.json(posts);
}

const schema = z.object({
  botId: z.string(),
  channelId: z.string(),
  message: z.string().default(""),
  mediaUrl: z.string().url().optional().nullable().or(z.literal("")),
  mediaType: z.enum(["none", "photo", "video", "document"]).default("none"),
  scheduledAt: z.string().optional().nullable(),
  sendNow: z.boolean().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos", details: parsed.error.flatten() }, { status: 400 });
  }
  const data = parsed.data;
  if (!data.message && (!data.mediaUrl || data.mediaType === "none")) {
    return NextResponse.json({ error: "Informe mensagem ou mídia" }, { status: 400 });
  }

  const sendNow = Boolean(data.sendNow) || !data.scheduledAt;
  const post = await prisma.channelPost.create({
    data: {
      botId: data.botId,
      channelId: data.channelId,
      message: data.message,
      mediaUrl: data.mediaUrl || null,
      mediaType: data.mediaUrl ? data.mediaType : "none",
      status: sendNow ? "scheduled" : "scheduled",
      scheduledAt: sendNow ? new Date() : new Date(data.scheduledAt!),
    },
  });

  if (sendNow) {
    try {
      const published = await publishChannelPost(post.id);
      return NextResponse.json(published);
    } catch (e) {
      return NextResponse.json(
        {
          error: "Falha ao publicar",
          detail: e instanceof Error ? e.message : String(e),
          post,
        },
        { status: 502 },
      );
    }
  }

  return NextResponse.json(post);
}
