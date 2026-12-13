import { NextResponse } from "next/server";
import { avisosRepeticao } from "@/lib/channel-insights";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { deleteChannelPosts, publishChannelPost } from "@/lib/channel-posts";
import { parseBrazilLocalDateTime } from "@/lib/security";
import { resolveLibraryMedia, validateAlbum } from "@/lib/media/library";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const channelId = q.get("channelId") || undefined;
  const take = Math.min(Math.max(Number(q.get("limit")) || 300, 1), 1000);
  const posts = await prisma.channelPost.findMany({
    where: { ...(channelId ? { channelId } : {}), ...viaBot(modeloDaReq(req)) },
    include: {
      channel: { select: { id: true, title: true } },
      bot: { select: { id: true, name: true, username: true } },
    },
    orderBy: [{ scheduledAt: "desc" }, { createdAt: "desc" }],
    take,
  });
  // nome/pasta/tipo das mídias da biblioteca, para o histórico mostrar qual arquivo vai sair
  const idsOf = (json: string) => {
    try {
      const v = JSON.parse(json || "[]");
      return Array.isArray(v) ? (v as string[]) : [];
    } catch {
      return [];
    }
  };
  const allIds = [...new Set(posts.flatMap((p) => idsOf(p.mediaIdsJson)))];
  const medias = allIds.length
    ? await prisma.media.findMany({
        where: { id: { in: allIds } },
        select: { id: true, nomeArquivo: true, pasta: true, tipo: true, duracaoSeg: true, parte: true, partes: true, status: true },
      })
    : [];
  const mediaById = new Map(medias.map((m) => [m.id, m]));
  return NextResponse.json(
    posts.map(({ telegramMessageIdsJson, ...p }) => ({
      ...p,
      midias: idsOf(p.mediaIdsJson).map((id) => mediaById.get(id) ?? { id, nomeArquivo: "(mídia excluída)", pasta: "", tipo: "none" }),
      podeApagarNoCanal: p.status === "sent" && telegramMessageIdsJson !== "[]",
    })),
  );
}

/** Apaga posts (histórico + mensagem no canal, quando possível). Body: { ids: string[] } */
export async function DELETE(req: Request) {
  const parsed = z.object({ ids: z.array(z.string().min(1)).min(1).max(200) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe ids" }, { status: 400 });
  const resultados = await deleteChannelPosts(parsed.data.ids);
  return NextResponse.json({
    removidos: resultados.filter((r) => r.removido).length,
    apagadosNoCanal: resultados.filter((r) => r.apagadoNoCanal).length,
    resultados,
  });
}

const postItemSchema = z.object({
  message: z.string().default(""),
  mediaUrl: z.string().url().optional().nullable().or(z.literal("")),
  mediaType: z.enum(["none", "photo", "video", "document"]).default("none"),
  /** ids da biblioteca de mídia (1 = mídia única, 2..10 = álbum) — alternativa a mediaUrl */
  mediaIds: z.array(z.string().min(1)).max(10).optional(),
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

async function libraryMediaFor(botId: string, ids: string[]) {
  const items = await resolveLibraryMedia(botId, ids);
  if (items.length > 1) validateAlbum(items);
  return { ids: items.map((i) => i.id), mediaType: items.length > 1 ? "album" : items[0].tipo };
}

async function createOnePost(input: {
  botId: string;
  channelId: string;
  item: PostItem;
}) {
  const { botId, channelId, item } = input;
  const library = item.mediaIds?.length ? await libraryMediaFor(botId, item.mediaIds) : null;
  if (!item.message && !library && (!item.mediaUrl || item.mediaType === "none")) {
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
      mediaUrl: library ? null : item.mediaUrl || null,
      mediaType: library ? library.mediaType : item.mediaUrl ? item.mediaType : "none",
      mediaIdsJson: JSON.stringify(library ? library.ids : []),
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
            mediaIds: data.mediaIds,
            scheduledAt: data.scheduledAt,
            sendNow: data.sendNow,
          },
        ];

  // valida todas as mídias da biblioteca antes de criar qualquer post
  try {
    for (const item of items) if (item.mediaIds?.length) await libraryMediaFor(data.botId, item.mediaIds);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Mídia inválida" }, { status: 400 });
  }

  // anti-repetição: avisa (não bloqueia) mídia já usada neste canal há menos de 14 dias
  const avisos = await avisosRepeticao(
    data.channelId,
    items.map((i) => ({ mediaIds: i.mediaIds, quando: i.sendNow || !i.scheduledAt ? new Date() : new Date(i.scheduledAt) })),
  ).catch(() => [] as string[]);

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
      ...(avisos.length ? { avisos } : {}),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Falha ao criar prévias" },
      { status: 400 },
    );
  }
}
