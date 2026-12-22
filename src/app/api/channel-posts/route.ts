import { NextResponse } from "next/server";
import { avisosRepeticao } from "@/lib/channel-insights";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { deleteChannelPosts, publishChannelPost } from "@/lib/channel-posts";
import { motivoNaoEdita, motivoNaoTroca, precisaDoLink } from "@/lib/editar-enviado";
import { parseBrazilLocalDateTime } from "@/lib/security";
import { resolveLibraryMedia, validateAlbum } from "@/lib/media/library";
import { botoesParaGravar, botoesSchema, parseBotoes } from "@/lib/channel-buttons";

export const runtime = "nodejs";
/** envio na hora pode baixar e reenviar vídeo de até 50 MB */
export const maxDuration = 60;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const channelId = q.get("channelId") || undefined;
  const take = Math.min(Math.max(Number(q.get("limit")) || 300, 1), 1000);
  const posts = await prisma.channelPost.findMany({
    where: { ...(channelId ? { channelId } : {}), ...viaBot(modeloDaReq(req)) },
    include: {
      channel: { select: { id: true, title: true, botoesPadraoJson: true } },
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
    posts.map(({ telegramMessageIdsJson, channel: { botoesPadraoJson, ...channel }, ...p }) => ({
      ...p,
      channel,
      /** null = usa os botões padrão do canal */
      botoes: p.botoesJson === null ? null : parseBotoes(p.botoesJson),
      botoesQueSaem: parseBotoes(p.botoesJson ?? botoesPadraoJson),
      midias: idsOf(p.mediaIdsJson).map((id) => mediaById.get(id) ?? { id, nomeArquivo: "(mídia excluída)", pasta: "", tipo: "none" }),
      podeEditarNoCanal: motivoNaoEdita({ ...p, telegramMessageIdsJson }) === null,
      precisaDoLink: precisaDoLink({ ...p, telegramMessageIdsJson }),
      podeTrocarMidia: motivoNaoTroca({ ...p, telegramMessageIdsJson }) === null,
      podeApagarNoCanal: p.status === "sent" && telegramMessageIdsJson !== "[]",
    })),
  );
}

/** Apaga posts no canal e no histórico; o que não sair do canal continua na lista. soHistorico: só tira da lista. */
export async function DELETE(req: Request) {
  const parsed = z
    .object({ ids: z.array(z.string().min(1)).min(1).max(200), soHistorico: z.boolean().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe ids" }, { status: 400 });
  const resultados = await deleteChannelPosts(parsed.data.ids, { soHistorico: parsed.data.soHistorico });
  return NextResponse.json({
    removidos: resultados.filter((r) => r.removido).length,
    apagadosNoCanal: resultados.filter((r) => r.apagadoNoCanal).length,
    resultados,
  });
}

const patchSchema = z
  .object({
    id: z.string().min(1),
    message: z.string().max(4096).optional(),
    /** horário de Brasília "YYYY-MM-DDTHH:mm" */
    scheduledAt: z.string().min(1).optional(),
    /** canal de destino */
    channelId: z.string().min(1).optional(),
    /** botões do post: null = volta ao padrão do canal; [] = sem botões */
    botoes: botoesSchema.nullable().optional(),
  })
  .refine((v) => v.message !== undefined || v.scheduledAt !== undefined || v.channelId !== undefined || v.botoes !== undefined);

/** Edita texto, horário e/ou canal de um post que ainda não saiu (agendado ou rascunho). */
export async function PATCH(req: Request) {
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const botao = parsed.error.issues.find((i) => i.path[0] === "botoes");
    return NextResponse.json({ error: botao ? `Botões: ${botao.message}` : "Nada para alterar" }, { status: 400 });
  }
  const { id, message, scheduledAt, channelId, botoes } = parsed.data;

  const post = await prisma.channelPost.findFirst({
    where: { id, ...viaBot(modeloDaReq(req)) },
    select: { status: true, mediaType: true, mediaUrl: true, mediaIdsJson: true, botId: true, channelId: true, scheduledAt: true },
  });
  if (!post) return NextResponse.json({ error: "Post não encontrado" }, { status: 404 });
  if (post.status !== "scheduled" && post.status !== "draft") {
    return NextResponse.json({ error: "Esse post já saiu ou está saindo: não dá mais para editar" }, { status: 409 });
  }

  const temMidia = post.mediaIdsJson !== "[]" || (Boolean(post.mediaUrl) && post.mediaType !== "none");
  if (message !== undefined && !message.trim() && !temMidia) {
    return NextResponse.json({ error: "Post sem mídia precisa de texto" }, { status: 400 });
  }
  let quando: Date | undefined;
  if (scheduledAt !== undefined) {
    quando = parseBrazilLocalDateTime(scheduledAt);
    if (Number.isNaN(quando.getTime())) return NextResponse.json({ error: "Data/hora inválida" }, { status: 400 });
    if (quando.getTime() < Date.now() - 60_000) {
      return NextResponse.json({ error: "Esse horário já passou: escolha um horário futuro" }, { status: 400 });
    }
  }

  let destino: { id: string; botId: string } | undefined;
  let avisos: string[] = [];
  if (channelId !== undefined && channelId !== post.channelId) {
    const canal = await prisma.channel.findFirst({
      where: { id: channelId, ...viaBot(modeloDaReq(req)) },
      select: { id: true, botId: true, chatId: true },
    });
    if (!canal) return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
    if (canal.chatId.startsWith("pending:")) {
      return NextResponse.json({ error: "Esse canal ainda não foi vinculado: envie /vincular nele primeiro" }, { status: 400 });
    }
    // o file_id do Telegram só vale no bot que importou a mídia
    if (canal.botId !== post.botId && post.mediaIdsJson !== "[]") {
      return NextResponse.json({ error: "A mídia deste post é da biblioteca de outro bot: escolha um canal do mesmo bot" }, { status: 400 });
    }
    destino = { id: canal.id, botId: canal.botId };
    if (post.mediaIdsJson !== "[]") {
      avisos = await avisosRepeticao(canal.id, [
        { mediaIds: JSON.parse(post.mediaIdsJson) as string[], quando: quando ?? post.scheduledAt },
      ]).catch(() => []);
    }
  }

  // só grava se continua agendado (o envio troca para "processing" antes de mandar)
  const res = await prisma.channelPost.updateMany({
    where: { id, status: { in: ["scheduled", "draft"] } },
    data: {
      ...(message !== undefined ? { message } : {}),
      ...(quando ? { scheduledAt: quando } : {}),
      ...(botoes !== undefined ? { botoesJson: botoesParaGravar(botoes) } : {}),
      // o post sai pelo bot do canal: os dois mudam juntos
      ...(destino ? { channelId: destino.id, botId: destino.botId } : {}),
    },
  });
  if (res.count === 0) {
    return NextResponse.json({ error: "Esse post começou a ser enviado agora: não dá mais para editar" }, { status: 409 });
  }
  return NextResponse.json({ ok: true, ...(avisos.length ? { avisos } : {}) });
}

const postItemSchema = z.object({
  message: z.string().default(""),
  mediaUrl: z.string().url().optional().nullable().or(z.literal("")),
  mediaType: z.enum(["none", "photo", "video", "document"]).default("none"),
  /** ids da biblioteca de mídia (1 = mídia única, 2..10 = álbum) — alternativa a mediaUrl */
  mediaIds: z.array(z.string().min(1)).max(10).optional(),
  scheduledAt: z.string().optional().nullable(),
  sendNow: z.boolean().optional(),
  /** botões do post; omitido/null = usa os botões padrão do canal; [] = sem botões */
  botoes: botoesSchema.nullable().optional(),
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
      botoesJson: botoesParaGravar(item.botoes) ?? null,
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
    const botao = parsed.error.issues.find((i) => i.path.includes("botoes"));
    return NextResponse.json(
      { error: botao ? `Botões: ${botao.message}` : "Dados inválidos", details: parsed.error.flatten() },
      { status: 400 },
    );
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
            botoes: data.botoes,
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
