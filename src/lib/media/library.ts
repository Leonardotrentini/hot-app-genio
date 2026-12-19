/**
 * Biblioteca privada de mídias.
 * Fluxo: importar (lista o Drive/Dropbox e cria as linhas) → fila (baixa em memória e
 * envia ao canal-cofre do bot) → guarda o file_id. Nenhuma URL pública é gerada nem guardada.
 */
import { Bot as GrammyBot, GrammyError, InputFile } from "grammy";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import { videoInfo } from "./mp4-info";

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
  splitMedia,
  MEDIA_EXTENSIONS,
  DIRECT_LIMIT_BYTES,
  DEFAULT_PASTA,
  normalizePasta,
  MB,
} from "./sources";

/** Por download o Telegram só entrega ao bot arquivos de até 20 MB. */
export const TELEGRAM_DOWNLOAD_LIMIT = 20 * 1024 * 1024;

/**
 * Cópia entre bots (source "telegram", sourceRef = id da mídia de origem): o bot de origem baixa o
 * arquivo do próprio cofre pelo Telegram, e a fila envia ao cofre do bot de destino.
 */
export async function downloadDoTelegram(origemId: string): Promise<Response> {
  const origem = await prisma.media.findUnique({ where: { id: origemId }, include: { bot: { select: { tokenEnc: true } } } });
  if (!origem?.telegramFileId) throw new Error("A mídia de origem não existe mais ou não está pronta");
  const token = decrypt(origem.bot.tokenEnc);
  const r = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(origem.telegramFileId)}`);
  const j = (await r.json().catch(() => null)) as { ok?: boolean; description?: string; result?: { file_path?: string; file_size?: number } } | null;
  if (!j?.ok || !j.result?.file_path) {
    if (/too big/i.test(j?.description || "")) throw new Error("Arquivo maior que 20 MB: o Telegram não deixa o bot baixar. Envie de novo para este bot");
    throw new Error(`Não consegui pegar a mídia no bot de origem: ${(j?.description || `HTTP ${r.status}`).slice(0, 160)}`);
  }
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${j.result.file_path}`);
  if (!res.ok) throw new Error(`Não consegui baixar a mídia do Telegram (HTTP ${res.status})`);
  return res;
}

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
  tamanhoOriginalBytes?: bigint | number | null;
  comprimido?: boolean;
  duracaoSeg?: number | null;
  progresso?: number | null;
  parte?: number | null;
  partes?: number | null;
  tentativas?: number;
}) {
  const mb = (b: bigint | number) => Math.round((Number(b) / MB) * 10) / 10;
  return {
    id: m.id,
    pasta: m.pasta,
    nome: m.nomeArquivo,
    tipo: m.tipo,
    ordem: m.ordem,
    status: m.status,
    ...(m.tamanhoBytes !== undefined ? { tamanhoMB: mb(m.tamanhoBytes) } : {}),
    ...(m.comprimido !== undefined ? { comprimido: m.comprimido } : {}),
    ...(m.tamanhoOriginalBytes != null ? { tamanhoOriginalMB: mb(m.tamanhoOriginalBytes) } : {}),
    ...(m.duracaoSeg != null ? { duracaoSeg: m.duracaoSeg } : {}),
    ...(m.progresso != null && m.status === "compressing" ? { progresso: m.progresso } : {}),
    ...(m.parte && m.partes ? { parte: m.parte, partes: m.partes } : {}),
    ...(m.tentativas ? { tentativas: m.tentativas } : {}),
    ...(m.erro ? { erro: m.erro } : {}),
  };
}

/** Status em que a mídia ainda está a caminho (não é erro nem pronta). */
export const ACTIVE_STATUSES = ["pending", "processing", "compress", "compressing", "uploading"];

/** Cliente para upload: usa o Local Bot API Server se configurado (arquivos até 2 GB). */
export function uploadClient(tokenEnc: string) {
  const apiRoot = process.env.TELEGRAM_LOCAL_API_URL;
  return new GrammyBot(decrypt(tokenEnc), apiRoot ? { client: { apiRoot } } : undefined);
}

// ───────────────────────── Canal-cofre ─────────────────────────
// (validação, detecção e verificação ficam em src/lib/vault.ts)

// ───────────────────────── Importação ─────────────────────────

export async function importFromUrl(
  input: {
    botId: string;
    url: string;
    pasta?: string | null;
    subpasta?: string | null;
    dryRun?: boolean;
    /** quem iniciou (painel | mcp), para listar_importacoes */
    canal?: "painel" | "mcp";
  },
  fetchImpl: FetchLike = fetch,
) {
  const bot = await prisma.bot.findUnique({ where: { id: input.botId } });
  if (!bot) throw new Error("Bot não encontrado");
  const { assertVaultUsable } = await import("@/lib/vault");
  await assertVaultUsable(bot);

  const source = parseDriveUrl(input.url) ? "gdrive" : isDropboxUrl(input.url) ? "dropbox" : null;
  if (!source) throw new Error("Use um link de pasta ou arquivo do Google Drive ou do Dropbox");

  let entries;
  try {
    const opts = { subpasta: input.subpasta };
    entries =
      source === "gdrive" ? await listDrive(input.url, fetchImpl, opts) : await listDropbox(input.url, fetchImpl, opts);
  } catch (e) {
    throw new Error(e instanceof SourceError ? e.message : "Falha ao ler a pasta compartilhada");
  }
  if (!entries.length) throw new Error("Nenhum arquivo encontrado no link");

  // só foto e vídeo: zip, pdf, arquivo sem extensão etc. ficam de fora
  const { media, ignorados } = splitMedia(entries);
  if (!media.length) {
    throw new Error(
      `Nenhuma foto ou vídeo no link (aceito: ${MEDIA_EXTENSIONS.join(", ")}). Ignorados: ${ignorados.slice(0, 10).join(", ")}`,
    );
  }
  const pastaPadrao = normalizePasta(input.pasta) || DEFAULT_PASTA;

  // Identidade real: arquivo do Drive (id) / Dropbox (caminho) + tamanho, por bot.
  // Só conta como "já na biblioteca" o que está pronto ou a caminho; o que deu erro volta para a fila.
  const existing = await prisma.media.findMany({
    where: { botId: input.botId, source, sourceRef: { in: media.map((e) => e.sourceRef) } },
    select: { id: true, sourceRef: true, status: true, pasta: true, tamanhoBytes: true, tamanhoOriginalBytes: true },
    orderBy: { createdAt: "asc" },
  });
  const sameSize = (row: (typeof existing)[number], size: number) => {
    const s = Number(row.tamanhoOriginalBytes ?? row.tamanhoBytes);
    return !size || !s || s === size;
  };
  const novos: typeof media = [];
  const retries: { entry: (typeof media)[number]; row: (typeof existing)[number] }[] = [];
  let jaImportados = 0;
  for (const e of media) {
    const rows = existing.filter((r) => r.sourceRef === e.sourceRef);
    if (rows.some((r) => r.status !== "error" && sameSize(r, e.tamanhoBytes))) jaImportados += 1;
    else if (rows.some((r) => r.status === "error")) retries.push({ entry: e, row: rows.find((r) => r.status === "error")! });
    else novos.push(e);
  }

  // Os novos continuam depois da maior "ordem" de cada pasta (nada de ordem repetida).
  // O que deu erro em "(sem pasta)" também é replanejado para a pasta padrão.
  const moving = retries.filter((r) => !r.row.pasta);
  const toPlan = [...novos, ...moving.map((r) => r.entry)];
  const pastasAlvo = [...new Set(planImport(toPlan, pastaPadrao).map((p) => p.pasta))];
  const ordemInicial = await maxOrdemPorPasta(input.botId, pastasAlvo);
  const planned = planImport(toPlan, pastaPadrao, ordemInicial);
  const plannedByRef = new Map(planned.map((p) => [p.sourceRef, p]));
  // reaproveita a classificação (tamanho/tipo → pending/compress/error) para quem fica na mesma pasta
  const statusOf = (e: (typeof media)[number]) => plannedByRef.get(e.sourceRef) ?? planImport([e], pastaPadrao)[0];

  const queued = [
    ...novos.map((e) => ({ ...plannedByRef.get(e.sourceRef)!, retry: false })),
    ...retries.map(({ entry, row }) => ({
      ...statusOf(entry),
      pasta: row.pasta || plannedByRef.get(entry.sourceRef)!.pasta,
      retry: true,
    })),
  ];
  const porPasta: Record<string, number> = {};
  for (const p of queued) porPasta[p.pasta] = (porPasta[p.pasta] || 0) + 1;
  const ok = queued.filter((p) => p.status !== "error");
  const big = queued.filter((p) => p.status === "error");
  const resumo = {
    origem: source,
    total: queued.length,
    novos: novos.length,
    jaImportados,
    tentarDeNovo: retries.length,
    videos: ok.filter((p) => p.tipo === "video").length,
    fotos: ok.filter((p) => p.tipo !== "video").length,
    tamanhoMB: Math.round(ok.reduce((n, p) => n + p.tamanhoBytes, 0) / MB),
    vaoComprimir: queued.filter((p) => p.status === "compress").length,
    ...(queued.some((p) => p.status === "compress")
      ? { exemplosComprimir: queued.filter((p) => p.status === "compress").slice(0, 5).map((p) => p.nomeArquivo) }
      : {}),
    acimaDoLimite: big.length,
    ...(big.length ? { exemplosAcimaDoLimite: big.slice(0, 5).map((p) => p.nomeArquivo) } : {}),
    ignoradosNaoMidia: ignorados.length,
    ...(ignorados.length ? { exemplosIgnorados: ignorados.slice(0, 10) } : {}),
    porPasta,
  };

  if (input.dryRun) {
    return { dryRun: true as const, ...resumo, exemplos: ok.slice(0, 8).map((p) => `${p.pasta}/${p.nomeArquivo}`) };
  }

  const job = await prisma.mediaImportJob.create({
    data: {
      botId: input.botId,
      source,
      pasta: pastaPadrao,
      total: queued.length,
      canal: input.canal ?? null,
      status: ok.length ? "queued" : "done",
    },
  });

  // na ordem planejada (pasta, depois nome natural)
  const novoRefs = new Set(novos.map((e) => e.sourceRef));
  const novosPlanned = planned.filter((p) => novoRefs.has(p.sourceRef));
  if (novosPlanned.length) {
    await prisma.media.createMany({
      data: novosPlanned.map((p) => ({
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
  // itens com erro voltam para a fila no mesmo registro (o resto do histórico fica)
  for (const { entry, row } of retries) {
    const p = statusOf(entry);
    const move = !row.pasta ? plannedByRef.get(entry.sourceRef)! : null;
    await prisma.media.update({
      where: { id: row.id },
      data: {
        jobId: job.id,
        nomeArquivo: entry.nomeArquivo,
        tipo: p.tipo,
        tamanhoBytes: BigInt(entry.tamanhoBytes),
        tamanhoOriginalBytes: null,
        comprimido: false,
        progresso: null,
        tentativas: 0,
        status: p.status,
        erro: p.erro,
        ...(move ? { pasta: move.pasta, ordem: move.ordem } : {}),
      },
    });
  }
  // cópias com erro do mesmo arquivo que sobraram de importações antigas
  const extraErr = existing.filter(
    (r) => r.status === "error" && !retries.some((x) => x.row.id === r.id) && media.some((e) => e.sourceRef === r.sourceRef),
  );
  const duplicadosRemovidos = extraErr.length ? (await deleteUnused(input.botId, extraErr.map((r) => r.id))).length : 0;

  return { jobId: job.id, ...resumo, ...(duplicadosRemovidos ? { duplicadosRemovidos } : {}) };
}

/** Maior "ordem" em cada pasta do bot. */
export async function maxOrdemPorPasta(botId: string, pastas: string[]) {
  const map = new Map<string, number>();
  if (!pastas.length) return map;
  const g = await prisma.media.groupBy({ by: ["pasta"], where: { botId, pasta: { in: pastas } }, _max: { ordem: true } });
  for (const row of (g || []) as { pasta: string; _max: { ordem: number | null } }[]) map.set(row.pasta, row._max.ordem ?? 0);
  return map;
}

// ───────────────────────── Fila ─────────────────────────

/** Envia ao canal-cofre (bytes em memória ou caminho de arquivo local) e devolve o file_id. */
export async function uploadToVault(
  tg: GrammyBot,
  vaultChatId: string,
  tipo: MediaTipo,
  data: Uint8Array | string,
  nome: string,
  extra: { duration?: number; width?: number; height?: number; caption?: string } = {},
): Promise<{ fileId: string; duracaoSeg?: number }> {
  const file = typeof data === "string" ? new InputFile(data, nome) : new InputFile(data, nome);
  const opts = { disable_notification: true, ...(extra.caption ? { caption: extra.caption } : {}) } as const;
  if (tipo === "photo") {
    const msg = await tg.api.sendPhoto(vaultChatId, file, opts);
    return { fileId: msg.photo[msg.photo.length - 1].file_id };
  }
  if (tipo === "video") {
    // a Bot API não lê as dimensões do arquivo: sem width/height o vídeo aparece "esticado" no Telegram
    const info = extra.width && extra.height ? null : await videoInfo(data);
    const width = extra.width || info?.width;
    const height = extra.height || info?.height;
    const duration = extra.duration || info?.duration;
    const msg = await tg.api.sendVideo(vaultChatId, file, {
      ...opts,
      supports_streaming: true,
      ...(duration ? { duration } : {}),
      ...(width && height ? { width, height } : {}),
    });
    const anyMsg = msg as unknown as { video?: { file_id: string; duration?: number }; document?: { file_id: string } };
    const id = anyMsg.video?.file_id || anyMsg.document?.file_id;
    if (!id) throw new Error("Telegram não devolveu o vídeo");
    return { fileId: id, duracaoSeg: anyMsg.video?.duration };
  }
  const msg = await tg.api.sendDocument(vaultChatId, file, opts);
  return { fileId: msg.document.file_id };
}

/** Processa itens pendentes até acabar a fila ou o tempo (o resto fica para a próxima rodada). */
export async function processMediaQueue(opts: { budgetMs?: number; jobId?: string } = {}, fetchImpl: FetchLike = fetch) {
  const deadline = Date.now() + (opts.budgetMs ?? 45_000);
  await (await import("./uploads")).expireStaleUploads().catch(() => 0);
  // itens travados em "processing" há mais de 15 min voltam para a fila
  await prisma.media.updateMany({
    where: { status: "processing", updatedAt: { lt: new Date(Date.now() - 15 * 60_000) } },
    data: { status: "pending" },
  });

  let ready = 0;
  let failed = 0;
  let toWorker = 0;
  const limit = DIRECT_LIMIT_BYTES;
  const clients = new Map<string, GrammyBot>();

  while (Date.now() < deadline) {
    const next = await prisma.media.findFirst({
      where: {
        status: "pending",
        ...(opts.jobId ? { jobId: opts.jobId } : {}),
        // cofre quebrado: os itens ficam esperando até o cofre voltar
        bot: { OR: [{ vaultStatus: null }, { vaultStatus: { not: "quebrado" } }] },
      },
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
          : next.source === "upload"
            ? await (await import("./uploads")).downloadUpload(next.sourceRef)
            : next.source === "telegram"
              ? await downloadDoTelegram(next.sourceRef)
              : await downloadDropbox(next.sourceRef, fetchImpl);
      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      if (/zip|text\/html/.test(ctype)) throw new Error("O link devolveu um ZIP/página em vez do arquivo de mídia");
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > limit) {
        // vídeo grande (tamanho só descoberto agora): vai para o worker comprimir/dividir
        await res.body?.cancel().catch(() => undefined);
        if (next.tipo !== "video") throw new Error(`Arquivo de ${(declared / MB).toFixed(1)} MB passa do limite de 50 MB da Bot API do Telegram`);
        await prisma.media.update({ where: { id: next.id }, data: { status: "compress", tamanhoBytes: BigInt(declared) } });
        toWorker += 1;
        continue;
      }
      // baixa em memória (nada é gravado em disco nem publicado)
      let data: Uint8Array | null = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength > limit) {
        if (next.tipo !== "video") throw new Error(`Arquivo de ${(data.byteLength / MB).toFixed(1)} MB passa do limite de 50 MB da Bot API do Telegram`);
        await prisma.media.update({ where: { id: next.id }, data: { status: "compress", tamanhoBytes: BigInt(data.byteLength) } });
        data = null;
        toWorker += 1;
        continue;
      }

      let tg = clients.get(next.botId);
      if (!tg) {
        tg = uploadClient(next.bot.tokenEnc);
        clients.set(next.botId, tg);
      }
      const up = await uploadToVault(tg, next.bot.vaultChatId, next.tipo as MediaTipo, data, next.nomeArquivo);
      const size = data.byteLength;
      data = null; // libera o buffer

      await prisma.media.update({
        where: { id: next.id },
        data: {
          status: "ready",
          telegramFileId: up.fileId,
          erro: null,
          tamanhoBytes: BigInt(size),
          ...(up.duracaoSeg ? { duracaoSeg: up.duracaoSeg } : {}),
        },
      });
      if (next.source === "upload") await (await import("./uploads")).removeTempFile(next.sourceRef);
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
      await prisma.media.update({
        where: { id: next.id },
        data: { status: "error", erro: msg.slice(0, 400), tentativas: { increment: 1 } },
      });
      if (next.source === "upload") await (await import("./uploads")).removeTempFile(next.sourceRef);
      failed += 1;
    }
  }

  // fecha jobs sem nada pendente
  const open = await prisma.mediaImportJob.findMany({
    where: { status: { in: ["queued", "processing"] } },
    select: { id: true },
  });
  for (const j of open) {
    const pending = await prisma.media.count({
      where: { jobId: j.id, status: { in: ACTIVE_STATUSES } },
    });
    await prisma.mediaImportJob.update({ where: { id: j.id }, data: { status: pending ? "processing" : "done" } });
  }
  return { ready, failed, toWorker };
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
    pendentes: count("pending") + count("processing") + count("uploading"),
    comprimindo: count("compress") + count("compressing"),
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
      tamanhoOriginalBytes: true,
      comprimido: true,
      duracaoSeg: true,
      progresso: true,
      parte: true,
      partes: true,
      tentativas: true,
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

/** Quais origens por link estão configuradas no servidor (sem expor as chaves). */
export function linkSourcesConfigured() {
  return {
    drive: Boolean(process.env.GOOGLE_DRIVE_API_KEY || process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
    dropbox: Boolean(
      process.env.DROPBOX_ACCESS_TOKEN ||
        (process.env.DROPBOX_REFRESH_TOKEN && process.env.DROPBOX_APP_KEY && process.env.DROPBOX_APP_SECRET),
    ),
  };
}

// ───────────────────────── Reprocessar / excluir ─────────────────────────

/** Onde cada mídia está em uso (fluxo, post agendado, /start, recuperação de PIX). */
export async function mediaUsage(botId: string, ids: string[]) {
  const uso = new Map<string, string[]>();
  const add = (id: string, onde: string) => uso.set(id, [...(uso.get(id) || []), onde]);
  if (!ids.length) return uso;
  const [bot, steps, drafts, posts, autos, planos] = await Promise.all([
    prisma.bot.findUnique({ where: { id: botId }, select: { startMediaId: true } }),
    prisma.flowStep.findMany({ where: { botId, midiaId: { in: ids } }, select: { midiaId: true, gatilho: true, ordem: true } }),
    prisma.flowStep.findMany({
      where: { botId, OR: ids.map((id) => ({ rascunhoJson: { contains: id } })) },
      select: { rascunhoJson: true, gatilho: true, ordem: true },
    }),
    prisma.channelPost.findMany({
      where: { botId, status: { in: ["draft", "scheduled"] }, OR: ids.map((id) => ({ mediaIdsJson: { contains: id } })) },
      select: { mediaIdsJson: true, scheduledAt: true, status: true, channel: { select: { title: true } } },
    }),
    prisma.automation.findMany({
      where: { botId, OR: ids.map((id) => ({ graphJson: { contains: id } })) },
      select: { graphJson: true },
    }),
    prisma.plan.findMany({
      where: { botId, OR: ids.map((id) => ({ bonusJson: { contains: id } })) },
      select: { bonusJson: true, name: true },
    }),
  ]);
  for (const id of ids) {
    if (bot?.startMediaId === id) add(id, "mídia do /start do bot");
    for (const s of steps || []) if (s.midiaId === id) add(id, `etapa de fluxo (${s.gatilho}, ordem ${s.ordem})`);
    for (const s of drafts || []) if (s.rascunhoJson?.includes(id)) add(id, `rascunho de etapa (${s.gatilho}, ordem ${s.ordem})`);
    for (const p of posts || []) {
      if (!p.mediaIdsJson.includes(id)) continue;
      const quando = p.scheduledAt ? ` em ${p.scheduledAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "";
      add(id, `post ${p.status === "draft" ? "rascunho" : "agendado"} no canal ${p.channel?.title || "?"}${quando}`);
    }
    for (const p of planos || []) if (p.bonusJson.includes(id)) add(id, `bônus do plano ${p.name}`);
    for (const a of autos || []) if (a.graphJson.includes(id)) add(id, "recuperação de PIX");
  }
  return uso;
}

/** Apaga as mídias que não estão em uso nem em processamento; devolve os ids apagados. */
async function deleteUnused(botId: string, ids: string[]) {
  const uso = await mediaUsage(botId, ids);
  const free = ids.filter((id) => !uso.has(id));
  if (free.length) {
    await prisma.media.deleteMany({ where: { botId, id: { in: free }, status: { notIn: ["processing", "compressing"] } } });
    await (await import("./previas")).removerPrevias(free);
  }
  return free;
}

/**
 * Exclui mídias da biblioteca. Recusa (e diz onde) as que estão em uso em etapa de fluxo,
 * post agendado, /start ou recuperação de PIX, e as que estão sendo processadas agora.
 * A cópia já enviada ao canal-cofre fica lá (o painel só esquece o file_id).
 */
export async function deleteMedia(input: { botId: string; ids?: string[]; pasta?: string; soErros?: boolean }) {
  if (!input.ids?.length && input.pasta === undefined) throw new Error("Informe midiaIds ou pasta");
  const rows = await prisma.media.findMany({
    where: {
      botId: input.botId,
      ...(input.ids?.length ? { id: { in: input.ids } } : {}),
      ...(input.pasta !== undefined ? { pasta: input.pasta } : {}),
      ...(input.soErros ? { status: "error" } : {}),
    },
    select: { id: true, nomeArquivo: true, status: true, source: true, sourceRef: true },
  });
  const naoEncontrados = (input.ids || []).filter((id) => !rows.some((r) => r.id === id));
  const ocupados = rows.filter((r) => ["processing", "compressing"].includes(r.status));
  const candidatos = rows.filter((r) => !ocupados.includes(r));
  const uso = await mediaUsage(input.botId, candidatos.map((r) => r.id));
  const apagar = candidatos.filter((r) => !uso.has(r.id));
  if (apagar.length) {
    await prisma.media.deleteMany({ where: { botId: input.botId, id: { in: apagar.map((r) => r.id) } } });
    await (await import("./previas")).removerPrevias(apagar.map((r) => r.id));
    const up = apagar.filter((r) => r.source === "upload" && r.status !== "ready");
    if (up.length) {
      const { removeTempFile } = await import("./uploads");
      for (const r of up) await removeTempFile(r.sourceRef).catch(() => undefined);
    }
  }
  return {
    excluidos: apagar.length,
    emUso: candidatos
      .filter((r) => uso.has(r.id))
      .map((r) => ({ id: r.id, nome: r.nomeArquivo, onde: uso.get(r.id)! })),
    ...(ocupados.length ? { emProcessamento: ocupados.map((r) => ({ id: r.id, nome: r.nomeArquivo })) } : {}),
    ...(naoEncontrados.length ? { naoEncontrados } : {}),
  };
}

/**
 * Coloca de novo na fila as mídias com erro (por ids ou pasta). Cópias repetidas do mesmo arquivo
 * são resolvidas: se já existe uma pronta/a caminho, a cópia com erro é apagada.
 */
export async function retryMedia(input: { botId: string; ids?: string[]; pasta?: string }) {
  if (!input.ids?.length && input.pasta === undefined) throw new Error("Informe midiaIds ou pasta");
  const rows = await prisma.media.findMany({
    where: {
      botId: input.botId,
      status: "error",
      ...(input.ids?.length ? { id: { in: input.ids } } : {}),
      ...(input.pasta !== undefined ? { pasta: input.pasta } : {}),
    },
    orderBy: [{ pasta: "asc" }, { ordem: "asc" }],
  });
  const refs = [...new Set(rows.map((r) => r.sourceRef))];
  const alive = refs.length
    ? await prisma.media.findMany({
        where: { botId: input.botId, sourceRef: { in: refs }, status: { in: [...ACTIVE_STATUSES, "ready"] } },
        select: { source: true, sourceRef: true },
      })
    : [];
  const aliveKey = new Set((alive || []).map((a) => `${a.source}:${a.sourceRef}`));
  const seen = new Set<string>();
  const duplicados: string[] = [];
  const ignorados: { id: string; nome: string; motivo: string }[] = [];
  const retry: typeof rows = [];
  for (const r of rows) {
    const key = `${r.source}:${r.sourceRef}`;
    if (aliveKey.has(key) || seen.has(key)) {
      duplicados.push(r.id);
      continue;
    }
    seen.add(key);
    if (r.source === "upload") {
      ignorados.push({ id: r.id, nome: r.nomeArquivo, motivo: "Envio do computador: mande o arquivo de novo" });
      continue;
    }
    if (Number(r.tamanhoBytes) > DIRECT_LIMIT_BYTES && r.tipo !== "video") {
      ignorados.push({ id: r.id, nome: r.nomeArquivo, motivo: "Passa de 50 MB e não é vídeo (não dá para comprimir)" });
      continue;
    }
    retry.push(r);
  }

  // o que estava em "(sem pasta)" vai para "videos", depois do último item
  const semPasta = retry.filter((r) => !r.pasta);
  let ordem = semPasta.length ? (await maxOrdemPorPasta(input.botId, [DEFAULT_PASTA])).get(DEFAULT_PASTA) || 0 : 0;
  for (const r of retry) {
    const big = Number(r.tamanhoBytes) > DIRECT_LIMIT_BYTES;
    await prisma.media.update({
      where: { id: r.id },
      data: {
        status: big ? "compress" : "pending",
        erro: null,
        tentativas: 0,
        progresso: null,
        ...(!r.pasta ? { pasta: DEFAULT_PASTA, ordem: ++ordem } : {}),
      },
    });
  }
  const removidos = duplicados.length ? await deleteUnused(input.botId, duplicados) : [];
  return {
    reenfileirados: retry.length,
    paraComprimir: retry.filter((r) => Number(r.tamanhoBytes) > DIRECT_LIMIT_BYTES).length,
    ...(removidos.length ? { duplicadosRemovidos: removidos.length } : {}),
    ...(ignorados.length ? { ignorados } : {}),
  };
}

/** Importações recentes de um bot (painel e MCP), com contagem por status. */
export async function listImports(botId: string, limite = 20) {
  const jobs = await prisma.mediaImportJob.findMany({
    where: { botId },
    orderBy: { createdAt: "desc" },
    take: Math.min(limite, 100),
  });
  if (!jobs.length) return [];
  const g = await prisma.media.groupBy({ by: ["jobId", "status"], where: { jobId: { in: jobs.map((j) => j.id) } }, _count: true });
  return jobs.map((j) => {
    const c = (st: string[]) =>
      (g || []).filter((x) => x.jobId === j.id && st.includes(x.status)).reduce((n, x) => n + (x._count as number), 0);
    return {
      jobId: j.id,
      origem: j.source,
      canal: j.canal || "desconhecido",
      pasta: j.pasta,
      status: j.status,
      criadoEm: j.createdAt.toISOString(),
      total: j.total,
      prontos: c(["ready"]),
      naFila: c(["pending", "processing", "uploading"]),
      comprimindo: c(["compress", "compressing"]),
      erros: c(["error"]),
    };
  });
}
