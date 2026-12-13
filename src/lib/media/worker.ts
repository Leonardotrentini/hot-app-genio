/**
 * Worker de vídeos grandes (roda fora da Vercel, ex.: Railway com ffmpeg).
 * Consome mídias com status "compress": baixa para o disco, comprime (ou divide em partes),
 * envia ao canal-cofre do bot e atualiza o banco. Com TELEGRAM_LOCAL_API_URL envia direto
 * (até 2 GB) sem comprimir. Nada de token/chave em log: só ids e nomes de arquivo.
 */
import { mkdir, rm, stat } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import os from "node:os";
import path from "node:path";
import { Bot as GrammyBot, GrammyError } from "grammy";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import { type FetchLike, DIRECT_LIMIT_BYTES, DROPBOX_TOKEN_MISSING, MB, downloadDrive, downloadDropbox } from "./sources";
import { type MediaTipo, uploadToVault } from "./library";
import { compressVideo } from "./ffmpeg";

const LOCAL_API_LIMIT = 2000 * MB;
const MAX_TENTATIVAS = 3;
/** Espera antes da 2ª e da 3ª tentativa. */
const BACKOFF_MIN = [2, 10];

/** Falta de variável no worker não é culpa do arquivo: não gasta tentativa. */
export function isConfigError(msg: string) {
  return /não configurado/i.test(msg) || msg === DROPBOX_TOKEN_MISSING;
}

type Log = (msg: string) => void;

function telegramClient(tokenEnc: string, apiRootOverride?: string) {
  const apiRoot = apiRootOverride || process.env.TELEGRAM_LOCAL_API_URL;
  // upload de 48 MB pode demorar: timeout generoso
  let token: string;
  try {
    token = decrypt(tokenEnc);
  } catch {
    throw new Error("ENCRYPTION_KEY não configurado corretamente no worker: precisa ser a mesma da Vercel");
  }
  return new GrammyBot(token, { client: { timeoutSeconds: 900, ...(apiRoot ? { apiRoot } : {}) } });
}

async function downloadToFile(m: { source: string; sourceRef: string }, file: string, fetchImpl: FetchLike) {
  const res =
    m.source === "gdrive"
      ? await downloadDrive(m.sourceRef, fetchImpl)
      : m.source === "dropbox"
        ? await downloadDropbox(m.sourceRef, fetchImpl)
        : await (await import("./uploads")).downloadUpload(m.sourceRef);
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (/zip|text\/html/.test(ctype)) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error("O link devolveu uma página/ZIP em vez do vídeo (confira o compartilhamento do arquivo)");
  }
  if (!res.body) throw new Error("Download vazio");
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(file));
  return (await stat(file)).size;
}

/** Itens presos em "compressing" (worker reiniciou no meio) voltam para a fila. */
export async function releaseStale(minutes = 30) {
  return prisma.media.updateMany({
    where: { status: "compressing", updatedAt: { lt: new Date(Date.now() - minutes * 60_000) } },
    data: { status: "compress", progresso: null },
  });
}

/** Processa um item da fila "compress". Devolve false se não havia nada. */
export async function processOneCompress(
  /** telegramApiRoot: só para teste (Telegram falso local); não muda a regra de compressão */
  opts: { workRoot?: string; fetchImpl?: FetchLike; log?: Log; telegramApiRoot?: string } = {},
): Promise<boolean> {
  const log = opts.log ?? (() => undefined);
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  const next = await prisma.media.findFirst({
    where: {
      status: "compress",
      bot: { OR: [{ vaultStatus: null }, { vaultStatus: { not: "quebrado" } }] },
      // tentativas com espera crescente
      OR: [
        { tentativas: 0 },
        { tentativas: 1, updatedAt: { lt: ago(BACKOFF_MIN[0]) } },
        { tentativas: { gte: 2 }, updatedAt: { lt: ago(BACKOFF_MIN[1]) } },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { ordem: "asc" }],
    include: { bot: true },
  });
  if (!next) return false;
  const claimed = await prisma.media.updateMany({
    where: { id: next.id, status: "compress" },
    data: { status: "compressing", progresso: 0 },
  });
  if (claimed.count === 0) return true;

  const workDir = path.join(opts.workRoot || os.tmpdir(), `hot-media-${next.id}`);
  await mkdir(workDir, { recursive: true });
  let lastSave = 0;
  const saveProgress = (pct: number) => {
    if (Date.now() - lastSave < 4000) return;
    lastSave = Date.now();
    void prisma.media.update({ where: { id: next.id }, data: { progresso: pct } }).catch(() => undefined);
  };

  try {
    if (!next.bot.vaultChatId) throw new Error("Bot sem canal-cofre definido");
    log(`[${next.id}] baixando ${next.nomeArquivo}`);
    const original = path.join(workDir, "original" + (path.extname(next.nomeArquivo) || ".mp4"));
    const originalBytes = await downloadToFile(next, original, opts.fetchImpl ?? fetch);
    log(`[${next.id}] ${(originalBytes / MB).toFixed(1)} MB baixados`);
    const tg = telegramClient(next.bot.tokenEnc, opts.telegramApiRoot);
    const tipo = next.tipo as MediaTipo;

    // cabe direto (Local Bot API Server até 2 GB, ou o arquivo era menor do que o anunciado)
    const local = Boolean(process.env.TELEGRAM_LOCAL_API_URL);
    if (originalBytes <= DIRECT_LIMIT_BYTES || (local && originalBytes <= LOCAL_API_LIMIT)) {
      const up = await uploadToVault(tg, next.bot.vaultChatId, tipo, original, next.nomeArquivo);
      await prisma.media.update({
        where: { id: next.id },
        data: {
          status: "ready", telegramFileId: up.fileId, erro: null, progresso: null,
          tamanhoBytes: BigInt(originalBytes), comprimido: false,
          ...(up.duracaoSeg ? { duracaoSeg: up.duracaoSeg } : {}),
        },
      });
      log(`[${next.id}] enviado sem compressão`);
      return true;
    }
    if (tipo !== "video") throw new Error("Arquivo acima de 50 MB que não é vídeo (não dá para comprimir)");

    // WORKER_TARGET_MB (opcional) reduz o alvo; nunca passa de 48 MB
    const alvoMB = Math.min(48, Number(process.env.WORKER_TARGET_MB) || 48);
    const res = await compressVideo(original, workDir, {
      targetBytes: alvoMB * MB,
      onProgress: saveProgress,
      onStep: (s) => log(`[${next.id}] tentativa: ${s.tipo === "partes" ? `${s.partes} partes` : s.tipo}`),
    });
    await rm(original, { force: true }); // libera disco antes do upload
    const n = res.arquivos.length;
    const base = next.nomeArquivo.replace(/\.[^.]+$/, "");

    // envia todas as partes primeiro; só depois grava (tudo ou nada no banco)
    const enviados: { fileId: string; bytes: number; duracao: number }[] = [];
    for (let i = 0; i < n; i++) {
      const a = res.arquivos[i];
      const nome = n > 1 ? `${base} (parte ${i + 1}-${n}).mp4` : `${base}.mp4`;
      const up = await uploadToVault(tg, next.bot.vaultChatId, "video", a.caminho, nome, {
        duration: Math.round(a.duracao),
        caption: n > 1 ? `${base} — parte ${i + 1}/${n}` : undefined,
      });
      enviados.push({ fileId: up.fileId, bytes: a.bytes, duracao: Math.round(up.duracaoSeg || a.duracao) });
    }

    const comum = {
      status: "ready", erro: null, progresso: null, comprimido: true,
      tamanhoOriginalBytes: BigInt(originalBytes), tentativas: 0,
    };
    if (n === 1) {
      await prisma.media.update({
        where: { id: next.id },
        data: { ...comum, telegramFileId: enviados[0].fileId, tamanhoBytes: BigInt(enviados[0].bytes), duracaoSeg: enviados[0].duracao },
      });
    } else {
      // abre espaço na ordem da pasta para as partes 2..N logo depois da parte 1
      await prisma.$transaction([
        prisma.media.updateMany({
          where: { botId: next.botId, pasta: next.pasta, ordem: { gt: next.ordem } },
          data: { ordem: { increment: n - 1 } },
        }),
        prisma.media.update({
          where: { id: next.id },
          data: {
            ...comum, telegramFileId: enviados[0].fileId, tamanhoBytes: BigInt(enviados[0].bytes),
            duracaoSeg: enviados[0].duracao, parte: 1, partes: n, nomeArquivo: `${base} (parte 1-${n}).mp4`,
          },
        }),
        prisma.media.createMany({
          data: enviados.slice(1).map((e, k) => ({
            botId: next.botId, jobId: next.jobId, pasta: next.pasta, ordem: next.ordem + k + 1,
            nomeArquivo: `${base} (parte ${k + 2}-${n}).mp4`, tipo: "video", mimeType: "video/mp4",
            source: next.source, sourceRef: next.sourceRef, telegramFileId: e.fileId,
            tamanhoBytes: BigInt(e.bytes), duracaoSeg: e.duracao, parte: k + 2, partes: n, ...comum,
          })),
        }),
      ]);
    }
    log(`[${next.id}] pronto: ${(originalBytes / MB).toFixed(1)} MB → ${enviados.map((e) => (e.bytes / MB).toFixed(1)).join(" + ")} MB (${res.modo})`);
    return true;
  } catch (e) {
    const msg = e instanceof GrammyError ? `Telegram: ${e.description}` : e instanceof Error ? e.message : "Falha desconhecida";
    if (isConfigError(msg)) {
      // devolve para a fila sem gastar tentativa e para o loop (senão gira sem parar)
      await prisma.media.update({ where: { id: next.id }, data: { status: "compress", progresso: null } });
      log(`[${next.id}] worker sem configuração: ${msg}`);
      throw new WorkerConfigError(msg);
    }
    const tentativas = next.tentativas + 1;
    const flood = e instanceof GrammyError && e.error_code === 429;
    const desistir = !flood && tentativas >= MAX_TENTATIVAS;
    await prisma.media.update({
      where: { id: next.id },
      data: {
        status: desistir ? "error" : "compress",
        erro: desistir ? `Compressão: ${msg}`.slice(0, 400) : null,
        tentativas: flood ? next.tentativas : tentativas,
        progresso: null,
      },
    });
    log(`[${next.id}] falhou (${tentativas}/${MAX_TENTATIVAS}): ${msg}`);
    return true;
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Fecha jobs sem nada pendente (mesma regra da fila da Vercel). */
export async function closeFinishedJobs() {
  const open = await prisma.mediaImportJob.findMany({ where: { status: { in: ["queued", "processing"] } }, select: { id: true } });
  for (const j of open) {
    const pending = await prisma.media.count({
      where: { jobId: j.id, status: { in: ["pending", "processing", "compress", "compressing", "uploading"] } },
    });
    if (!pending) await prisma.mediaImportJob.update({ where: { id: j.id }, data: { status: "done" } });
  }
}

export class WorkerConfigError extends Error {}
