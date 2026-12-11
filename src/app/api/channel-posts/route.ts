import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { publishChannelPost } from "@/lib/channel-posts";
import { parseBrazilLocalDateTime } from "@/lib/security";

export async function GET(req: Request) {
  const channelId = new URL(req.url).searchParams.get("channelId") || undefined;
  const posts = await prisma.channelPost.findMany({
    where: channelId ? { channelId } : undefined,
    include: {
      channel: { select: { id: true, title: true } },
      bot: { select: { id: true, name: true, username: true } },
    },
    orderBy: [{ scheduledAt: "asc" }, { createdAt: "desc" }],
    take: 100,
  });
  return NextResponse.json(posts);
}

const postItemSchema = z.object({
  message: z.string().default(""),
  mediaUrl: z.string().url().optional().nullable().or(z.literal("")),
  mediaType: z.enum(["none", "photo", "video", "document"]).default("none"),
  scheduledAt: z.string().optional().nullable(),
  sendNow: z.boolean().optional(),
});

const schema = z.union([
  z.object({
    botId: z.string(),
    channelId: z.string(),
    posts: z.array(postItemSchema).min(1).max(40),
  }),
  postItemSchema.extend({
    botId: z.string(),
    channelId: z.string(),
  }),
]);

type PostItem = z.infer<typeof postItemSchema>;

async function createOnePost(input: {
  botId: string;
  channelId: string;
  item: PostItem;
}) {
  const { botId, channelId, item } = input;
  if (!item.message && (!item.mediaUrl || item.mediaType === "none")) {
    throw new Error("Informe mensagem ou mídia em cada item");
  }

  const sendNow = Boolean(item.sendNow) || !item.scheduledAt;
  const scheduledAt = sendNow
    ? new Date()
    : parseBrazilLocalDateTime(String(item.scheduledAt));

  const post = await prisma.channelPost.create({
    data: {
      botId,
      channelId,
      message: item.message,
      mediaUrl: item.mediaUrl || null,
      mediaType: item.mediaUrl ? item.mediaType : "none",
      status: "scheduled",
      scheduledAt,
    },
  });

  if (sendNow) {
    try {
      return { post: await publishChannelPost(post.id), sendNow: true as const };
    } catch (e) {
      return {
        post,
        sendNow: true as const,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  }

  return { post, sendNow: false as const };
}

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos", details: parsed.error.flatten() }, { status: 400 });
  }
  const data = parsed.data;

  const channel = await prisma.channel.findUnique({ where: { id: data.channelId } });
  if (!channel || channel.botId !== data.botId) {
    return NextResponse.json({ error: "Canal não pertence a este bot" }, { status: 400 });
  }

  const items: PostItem[] =
    "posts" in data
      ? data.posts
      : [
          {
            message: data.message,
            mediaUrl: data.mediaUrl,
            mediaType: data.mediaType,
            scheduledAt: data.scheduledAt,
            sendNow: data.sendNow,
          },
        ];

  try {
    const results = [];
    for (const item of items) {
      results.push(await createOnePost({ botId: data.botId, channelId: data.channelId, item }));
    }

    const failed = results.filter((r) => "error" in r && r.error);
    if (failed.length && results.length === 1) {
      return NextResponse.json(
        {
          error: "Falha ao publicar",
          detail: failed[0].error,
          post: failed[0].post,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      count: results.length,
      sentNow: results.filter((r) => r.sendNow && !("error" in r && r.error)).length,
      scheduled: results.filter((r) => !r.sendNow).length,
      failed: failed.length,
      posts: results.map((r) => r.post),
      errors: failed.map((r) => r.error),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Falha ao criar prévias" },
      { status: 400 },
    );
  }
}
