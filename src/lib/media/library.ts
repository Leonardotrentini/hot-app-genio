/**
 * Biblioteca privada de mídias.
 * Fluxo: importar (lista o Drive/Dropbox e cria as linhas) → fila (baixa em memória e
 * envia ao canal-cofre do bot) → guarda o file_id. Nenhuma URL pública é gerada nem guardada.
 */
import { Bot as GrammyBot, GrammyError, InputFile } from "grammy";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import {
  type FetchLike,
  SourceError,
  downloadDrive,
  downloadDropbox,
  isDropboxUrl,
  listDrive,
  listDropbox,
  parseDriveUrl,
  planImport,
  uploadLimitBytes,
  MB,
} from "./sources";

export type MediaTipo = "photo" | "video" | "document";

/** Metadados seguros para devolver ao agente (sem URL, sem file_id, sem conteúdo). */
export function mediaView(m: {
  id: string;
  pasta: string;
  nomeArquivo: string;
  tipo: string;
  ordem: number;
  status: string;
  erro?: string | null;
  tamanhoBytes?: bigint | number;
}) {
  return {
    id: m.id,
    pasta: m.pasta,
    nome: m.nomeArquivo,
    tipo: m.tipo,
    ordem: m.ordem,
    status: m.status,
    ...(m.tamanhoBytes !== undefined ? { tamanhoMB: Math.round((Number(m.tamanhoBytes) / MB) * 10) / 10 } : {}),
    ...(m.erro ? { erro: m.erro } : {}),
  };
}

/** Cliente para upload: usa o Local Bot API Server se configurado (arquivos até 2 GB). */
function uploadClient(tokenEnc: string) {
  const apiRoot = process.env.TELEGRAM_LOCAL_API_URL;
  return new GrammyBot(decrypt(tokenEnc), apiRoot ? { client: { apiRoot } } : undefined);
}

// ───────────────────────── Canal-cofre ─────────────────────────

export async function setVaultChannel(botId: string, chatId: string) {
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) throw new Error("Bot não encontrado");
  const tg = new GrammyBot(decrypt(bot.tokenEnc));
  let title = "";
  try {
    const chat = await tg.api.getChat(chatId);
    if (chat.type !== "channel" && chat.type !== "supergroup" && chat.type !== "group") {
      throw new Error("O cofre precisa ser um canal ou grupo privado");
    }
    if ("username" in chat && chat.username) {
      throw new Error("O canal-cofre precisa ser PRIVADO (sem @username público)");
    }
    title = "title" in chat ? chat.title || "" : "";
    const me = await tg.api.getMe();
    const member = await tg.api.getChatMember(chatId, me.id);
    if (member.status !== "administrator" && member.status !== "creator") {
      throw new Error("Adicione o bot como administrador do canal-cofre (com permissão de postar)");
    }
  } catch (e) {
    if (e instanceof GrammyError) {
      throw new Error("O bot não acessa esse chat. Adicione o bot como admin do canal-cofre e confira o Chat ID.");
    }
    throw e;
  }
  await prisma.bot.update({ where: { id: botId }, data: { vaultChatId: String(chatId) } });
  return { ok: true, botId, cofre: title || "definido" };
}

// ───────────────────────── Importação ─────────────────────────

export async function importFromUrl(
  input: { botId: string; url: string; pasta?: string | null },
  fetchImpl: FetchLike = fetch,
) {
  const bot = await prisma.bot.findUnique({ where: { id: input.botId } });
  if (!bot) throw new Error("Bot não encontrado");
  if (!bot.vaultChatId) throw new Error("Defina o canal-cofre do bot antes (definir_canal_cofre)");

  const source = parseDriveUrl(input.url) ? "gdrive" : isDropboxUrl(input.url) ? "dropbox" : null;
  if (!source) throw new Error("Use um link de pasta ou arquivo do Google Drive ou do Dropbox");

  let entries;
  try {
    entries = source === "gdrive" ? await listDrive(input.url, fetchImpl) : await listDropbox(input.url, fetchImpl);
  } catch (e) {
    throw new Error(e instanceof SourceError ? e.message : "Falha ao ler a pasta compartilhada");
  }
  if (!entries.length) throw new Error("Nenhum arquivo encontrado no link");

  const planned = planImport(entries, input.pasta);

  // Não reimporta o que já está na biblioteca deste bot
  const existing = await prisma.media.findMany({
    where: { botId: input.botId, sourceRef: { in: planned.map((p) => p.sourceRef) }, status: { not: "error" } },
    select: { sourceRef: true },
  });
  const skip = new Set(existing.map((e) => e.sourceRef));
  const toCreate = planned.filter((p) => !skip.has(p.sourceRef));

  const job = await prisma.mediaImportJob.create({
    data: {
      botId: input.botId,
      source,
      pasta: input.pasta || null,
      total: toCreate.length,
      status: toCreate.some((p) => p.status === "pending") ? "queued" : "done",
    },
  });

  if (toCreate.length) {
    await prisma.media.createMany({
      data: toCreate.map((p) => ({
        botId: input.botId,
        jobId: job.id,
        pasta: p.pasta,
        nomeArquivo: p.nomeArquivo,
        tipo: p.tipo,
        mimeType: p.mimeType,
        tamanhoBytes: BigInt(p.tamanhoBytes),
        ordem: p.ordem,
        source: p.source,
        sourceRef: p.sourceRef,
        status: p.status,
        erro: p.erro,
      })),
    });
  }

  const porPasta: Record<string, number> = {};
  for (const p of toCreate) porPasta[p.pasta || "(raiz)"] = (porPasta[p.pasta || "(raiz)"] || 0) + 1;

  return {
    jobId: job.id,
    total: toCreate.length,
    jaImportados: planned.length - toCreate.length,
    acimaDoLimite: toCreate.filter((p) => p.status === "error").length,
    porPasta,
  };
}

// ───────────────────────── Fila ─────────────────────────

async function uploadToVault(
  tg: GrammyBot,
  vaultChatId: string,
  tipo: MediaTipo,
  data: Uint8Array,
  nome: string,
): Promise<string> {
  const file = new InputFile(data, nome);
  const opts = { disable_notification: true } as const;
  if (tipo === "photo") {
    const msg = await tg.api.sendPhoto(vaultChatId, file, opts);
    return msg.photo[msg.photo.length - 1].file_id;
  }
  if (tipo === "video") {
    const msg = await tg.api.sendVideo(vaultChatId, file, { ...opts, supports_streaming: true });
    const anyMsg = msg as unknown as { video?: { file_id: string }; document?: { file_id: string } };
    const id = anyMsg.video?.file_id || anyMsg.document?.file_id;
    if (!id) throw new Error("Telegram não devolveu o vídeo");
    return id;
  }
  const msg = await tg.api.sendDocument(vaultChatId, file, opts);
  return msg.document.file_id;
}

/** Processa itens pendentes até acabar a fila ou o tempo (o resto fica para a próxima rodada). */
export async function processMediaQueue(opts: { budgetMs?: number; jobId?: string } = {}, fetchImpl: FetchLike = fetch) {
  const deadline = Date.now() + (opts.budgetMs ?? 45_000);
  // itens travados em "processing" há mais de 15 min voltam para a fila
  await prisma.media.updateMany({
    where: { status: "processing", updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { status: "pending" },
  });

  let ready = 0;
  let failed = 0;
  const limit = uploadLimitBytes();
  const clients = new Map<string, GrammyBot>();

  while (Date.now() < deadline) {
    const next = await prisma.media.findFirst({
      where: { status: "pending", ...(opts.jobId ? { jobId: opts.jobId } : {}) },
      orderBy: [{ createdAt: "asc" }, { ordem: "asc" }],
      include: { bot: true },
    });
    if (!next) break;
    const claimed = await prisma.media.updateMany({
      where: { id: next.id, status: "pending" },
      data: { status: "processing" },
    });
    if (claimed.count === 0) continue;

    try {
      if (!next.bot.vaultChatId) throw new Error("Bot sem canal-cofre definido");
      const res =
        next.source === "gdrive"
          ? await downloadDrive(next.sourceRef, fetchImpl)
          : await downloadDropbox(next.sourceRef, fetchImpl);
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > limit) throw new Error(`Arquivo de ${(declared / MB).toFixed(1)} MB passa do limite de ${Math.round(limit / MB)} MB`);
      // baixa em memória (nada é gravado em disco nem publicado)
      let data: Uint8Array | null = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength > limit) throw new Error(`Arquivo de ${(data.byteLength / MB).toFixed(1)} MB passa do limite de ${Math.round(limit / MB)} MB`);

      let tg = clients.get(next.botId);
      if (!tg) {
        tg = uploadClient(next.bot.tokenEnc);
        clients.set(next.botId, tg);
      }
      const fileId = await uploadToVault(tg, next.bot.vaultChatId, next.tipo as MediaTipo, data, next.nomeArquivo);
      const size = data.byteLength;
      data = null; // libera o buffer

      await prisma.media.update({
        where: { id: next.id },
        data: { status: "ready", telegramFileId: fileId, erro: null, tamanhoBytes: BigInt(size) },
      });
      ready += 1;
    } catch (e) {
      const msg =
        e instanceof GrammyError
          ? `Telegram: ${e.description}`
          : e instanceof SourceError || e instanceof Error
            ? e.message
            : "Falha desconhecida";
      // 429 (flood) → volta para a fila em vez de virar erro
      if (e instanceof GrammyError && e.error_code === 429) {
        await prisma.media.update({ where: { id: next.id }, data: { status: "pending" } });
        break;
      }
      await prisma.media.update({ where: { id: next.id }, data: { status: "error", erro: msg.slice(0, 400) } });
      failed += 1;
    }
  }

  // fecha jobs sem nada pendente
  const open = await prisma.mediaImportJob.findMany({
    where: { status: { in: ["queued", "processing"] } },
    select: { id: true },
  });
  for (const j of open) {
    const pending = await prisma.media.count({ where: { jobId: j.id, status: { in: ["pending", "processing"] } } });
    await prisma.mediaImportJob.update({ where: { id: j.id }, data: { status: pending ? "processing" : "done" } });
  }
  return { ready, failed };
}

/** Dispara uma rodada da fila depois da resposta (sem travar a ferramenta). */
export async function kickMediaQueue(jobId?: string) {
  try {
    const { after } = await import("next/server");
    after(() => processMediaQueue({ budgetMs: 50_000, jobId }).then(() => undefined).catch(() => undefined));
  } catch {
    // fora de uma requisição (ex.: testes): o cron processa
  }
}

export async function importStatus(jobId: string) {
  const job = await prisma.mediaImportJob.findUnique({ where: { id: jobId } });
  if (!job) throw new Error("Importação não encontrada");
  const groups = await prisma.media.groupBy({ by: ["status"], where: { jobId }, _count: true });
  const count = (s: string) => groups.find((g) => g.status === s)?._count || 0;
  const errors = await prisma.media.findMany({
    where: { jobId, status: "error" },
    select: { id: true, pasta: true, nomeArquivo: true, tipo: true, ordem: true, status: true, erro: true },
    take: 50,
  });
  return {
    jobId,
    status: job.status,
    total: job.total,
    prontos: count("ready"),
    pendentes: count("pending") + count("processing"),
    erros: count("error"),
    itensComErro: errors.map(mediaView),
  };
}

export async function listMedia(input: { botId: string; pasta?: string; status?: string; limite?: number }) {
  const rows = await prisma.media.findMany({
    where: {
      botId: input.botId,
      ...(input.pasta !== undefined ? { pasta: input.pasta } : {}),
      ...(input.status ? { status: input.status } : {}),
    },
    orderBy: [{ pasta: "asc" }, { ordem: "asc" }],
    take: Math.min(input.limite ?? 500, 2000),
    select: {
      id: true,
      pasta: true,
      nomeArquivo: true,
      tipo: true,
      ordem: true,
      status: true,
      erro: true,
      tamanhoBytes: true,
    },
  });
  return rows.map(mediaView);
}

/** Valida ids da biblioteca para um bot e devolve as mídias prontas, na ordem pedida. */
export async function resolveLibraryMedia(botId: string, ids: string[]) {
  const rows = await prisma.media.findMany({ where: { id: { in: ids } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const m = byId.get(id);
    if (!m) throw new Error(`Mídia ${id} não encontrada`);
    if (m.botId !== botId) throw new Error(`Mídia ${id} é de outro bot (o file_id só vale para o bot que importou)`);
    if (m.status !== "ready" || !m.telegramFileId) throw new Error(`Mídia ${id} ainda não está pronta (status ${m.status})`);
    return { id: m.id, tipo: m.tipo as MediaTipo, fileId: m.telegramFileId, nome: m.nomeArquivo };
  });
}

/** Álbum: até 10 itens; fotos e vídeos podem misturar, documentos só com documentos. */
export function validateAlbum(items: { tipo: MediaTipo }[]) {
  if (items.length < 2 || items.length > 10) throw new Error("Álbum precisa de 2 a 10 mídias");
  const docs = items.filter((i) => i.tipo === "document").length;
  if (docs && docs !== items.length) throw new Error("Álbum não pode misturar documentos com fotos/vídeos");
}
