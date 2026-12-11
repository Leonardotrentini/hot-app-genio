/**
 * Upload em massa do computador → biblioteca do bot.
 * O navegador sobe cada arquivo direto num bucket PRIVADO e temporário do Supabase (URL assinada de upload);
 * a fila baixa, envia ao canal-cofre do bot e apaga o arquivo temporário. Nada fica público.
 */
import { prisma } from "@/lib/prisma";
import { MB, detectTipo, isMediaFileName, MEDIA_EXTENSIONS, naturalCompare, uploadLimitBytes } from "./sources";

export const UPLOAD_BUCKET = "biblioteca-envios";
export const MAX_FILES_PER_CALL = 25;

async function admin() {
  const { createAdminClient } = await import("@/utils/supabase/admin");
  return createAdminClient();
}

let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const sb = await admin();
  const { data } = await sb.storage.getBucket(UPLOAD_BUCKET);
  if (!data) {
    const { error } = await sb.storage.createBucket(UPLOAD_BUCKET, { public: false });
    if (error && !/already exists/i.test(error.message)) throw new Error(`Supabase: ${error.message}`);
  }
  bucketReady = true;
}

export function normalizePasta(p?: string | null) {
  return (p || "").trim().toLowerCase().replace(/\s+/g, "-");
}

export type UploadFileInput = { name: string; size: number; mime?: string };

/** Valida um arquivo antes de subir. Retorna o motivo da recusa ou null. */
export function rejectReason(f: UploadFileInput) {
  if (!isMediaFileName(f.name)) return `não é foto nem vídeo (aceito: ${MEDIA_EXTENSIONS.join(", ")})`;
  const limit = uploadLimitBytes();
  if (f.size > limit) return `${(f.size / MB).toFixed(1)} MB passa do limite de ${Math.round(limit / MB)} MB do Telegram`;
  if (f.size <= 0) return "arquivo vazio";
  return null;
}

/**
 * Cria as linhas da biblioteca (status "uploading") e devolve as URLs assinadas de upload.
 * Os arquivos já vêm na ordem desejada; a ordem continua depois da última mídia da pasta.
 */
export async function startUploads(input: { botId: string; pasta: string; jobId?: string; files: UploadFileInput[] }) {
  const bot = await prisma.bot.findUnique({ where: { id: input.botId } });
  if (!bot) throw new Error("Bot não encontrado");
  const { assertVaultUsable } = await import("@/lib/vault");
  await assertVaultUsable(bot);
  if (input.files.length > MAX_FILES_PER_CALL) throw new Error(`Envie no máximo ${MAX_FILES_PER_CALL} arquivos por vez`);

  const pasta = normalizePasta(input.pasta);
  const accepted = input.files.filter((f) => !rejectReason(f));
  const rejected = input.files
    .map((f) => ({ nome: f.name, motivo: rejectReason(f) }))
    .filter((r): r is { nome: string; motivo: string } => Boolean(r.motivo));

  let jobId = input.jobId;
  if (jobId) {
    const job = await prisma.mediaImportJob.findUnique({ where: { id: jobId } });
    if (!job || job.botId !== input.botId) throw new Error("Envio não encontrado");
    await prisma.mediaImportJob.update({
      where: { id: jobId },
      data: { total: { increment: accepted.length }, status: "processing" },
    });
  } else {
    jobId = (
      await prisma.mediaImportJob.create({
        data: { botId: input.botId, source: "upload", pasta, total: accepted.length, status: "processing" },
      })
    ).id;
  }
  if (!accepted.length) return { jobId, itens: [], recusados: rejected };

  await ensureBucket();
  const sb = await admin();
  const last = await prisma.media.findFirst({
    where: { botId: input.botId, pasta },
    orderBy: { ordem: "desc" },
    select: { ordem: true },
  });
  let ordem = last?.ordem ?? 0;

  const itens = [];
  for (const f of accepted) {
    ordem += 1;
    const ext = f.name.toLowerCase().split(".").pop();
    const path = `${input.botId}/${crypto.randomUUID()}.${ext}`;
    const { data, error } = await sb.storage.from(UPLOAD_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw new Error(`Supabase: ${error?.message || "falha ao assinar upload"}`);
    const media = await prisma.media.create({
      data: {
        botId: input.botId,
        jobId,
        pasta,
        nomeArquivo: f.name,
        tipo: detectTipo(f.name, f.mime || null, f.size),
        mimeType: f.mime || null,
        tamanhoBytes: BigInt(f.size),
        ordem,
        source: "upload",
        sourceRef: path,
        status: "uploading",
      },
    });
    itens.push({ id: media.id, nome: f.name, path: data.path, token: data.token });
  }
  return { jobId, bucket: UPLOAD_BUCKET, itens, recusados: rejected };
}

/** O navegador terminou de subir: entra na fila. Falhas viram erro e o arquivo temporário é apagado. */
export async function finishUploads(input: { botId: string; ok: string[]; falhou?: { id: string; erro: string }[] }) {
  const done = await prisma.media.updateMany({
    where: { id: { in: input.ok }, botId: input.botId, status: "uploading" },
    data: { status: "pending" },
  });
  for (const f of input.falhou || []) {
    const m = await prisma.media.findFirst({ where: { id: f.id, botId: input.botId, status: "uploading" } });
    if (!m) continue;
    await prisma.media.update({
      where: { id: m.id },
      data: { status: "error", erro: `Falha ao enviar do computador: ${f.erro}`.slice(0, 400) },
    });
    await removeTempFile(m.sourceRef);
  }
  return { naFila: done.count };
}

export async function removeTempFile(path: string) {
  try {
    const sb = await admin();
    await sb.storage.from(UPLOAD_BUCKET).remove([path]);
  } catch {
    // arquivo temporário: se falhar, a limpeza diária remove
  }
}

/** Baixa o arquivo temporário (para a fila). */
export async function downloadUpload(path: string) {
  const sb = await admin();
  const { data, error } = await sb.storage.from(UPLOAD_BUCKET).download(path);
  if (error || !data) throw new Error("Arquivo enviado não encontrado (o upload pode não ter terminado)");
  return new Response(data, {
    headers: { "content-type": data.type || "application/octet-stream", "content-length": String(data.size) },
  });
}

/** Uploads que nunca terminaram (aba fechada etc.) viram erro depois de 3 h. */
export async function expireStaleUploads() {
  const stale = await prisma.media.findMany({
    where: { status: "uploading", createdAt: { lt: new Date(Date.now() - 3 * 3600_000) } },
    select: { id: true, sourceRef: true },
    take: 200,
  });
  for (const m of stale) {
    await prisma.media.update({
      where: { id: m.id },
      data: { status: "error", erro: "O envio do computador não terminou (aba fechada ou conexão caiu)" },
    });
    await removeTempFile(m.sourceRef);
  }
  return stale.length;
}

/** Ordena os nomes como no Windows (1, 2, 10). */
export function sortFilesNaturally<T extends { name: string }>(files: T[]) {
  return [...files].sort((a, b) => naturalCompare(a.name, b.name));
}
