/**
 * Áudio das etapas do fluxo, sem passar pelo painel.
 *
 * - Arquivo no computador (Claude Code, scripts): `prepararUploadAudio` devolve uma URL assinada do
 *   Supabase; o arquivo sobe direto por PUT e depois `anexarAudioEtapa` liga o link à etapa.
 * - Arquivo num link (Drive, Dropbox ou https público): `anexarAudioEtapa` baixa, guarda no Storage
 *   e liga à etapa.
 *
 * .ogg/.oga/.opus sai como mensagem de voz (ver `ehAudioDeVoz`); MP3/M4A/WAV saem como arquivo de áudio.
 */
import { prisma } from "@/lib/prisma";
import { createAdminClient } from "@/utils/supabase/admin";
import { assertSafeExternalUrl } from "@/lib/security";
import { downloadDrive, dropboxDirectUrl, isDropboxUrl, parseDriveUrl } from "@/lib/media/sources";

export const AUDIO_BUCKET = "previas-media";
/** O Telegram só aceita mandar por link arquivos de até 20 MB. */
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

const MIME_POR_EXT: Record<string, string> = {
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
};
const EXT_POR_MIME: Record<string, string> = {
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

export const FORMATOS_AUDIO = "OGG (sai como mensagem de voz), MP3, M4A ou WAV";

function extDoNome(nome: string) {
  const ext = nome.split(/[?#]/)[0].split(".").pop()?.toLowerCase() || "";
  return ext in MIME_POR_EXT ? ext : null;
}

function caminho(ext: string) {
  return `audios/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
}

/** Prefixo público do bucket: links que começam com ele já estão no nosso Storage. */
function prefixoPublico(sb = createAdminClient()) {
  return sb.storage.from(AUDIO_BUCKET).getPublicUrl("").data.publicUrl.replace(/\/?$/, "/");
}

/** URL assinada para subir um áudio do computador direto ao Storage (vale 2 h). */
export async function prepararUploadAudio(input: { nome: string }) {
  const ext = extDoNome(input.nome);
  if (!ext) throw new Error(`Formato não aceito. Use ${FORMATOS_AUDIO}.`);
  const sb = createAdminClient();
  const path = caminho(ext);
  const { data, error } = await sb.storage.from(AUDIO_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(error?.message || "Falha ao preparar o upload");
  const contentType = MIME_POR_EXT[ext];
  return {
    uploadUrl: data.signedUrl,
    audioUrl: sb.storage.from(AUDIO_BUCKET).getPublicUrl(path).data.publicUrl,
    contentType,
    comoSubir: `curl -sS -X PUT -H "Content-Type: ${contentType}" --data-binary @"<arquivo>" "<uploadUrl>"`,
    depois: "Chame anexar_audio_etapa com o audioUrl.",
  };
}

/** Baixa o áudio de um link (Drive, Dropbox ou https) e guarda no Storage. Devolve o link público. */
export async function guardarAudioDeLink(url: string, fetcher: typeof fetch = fetch) {
  const drive = parseDriveUrl(url);
  let res: Response;
  if (drive?.kind === "file") res = await downloadDrive(drive.id, fetcher);
  else if (drive) throw new Error("Esse link é de uma pasta: mande o link do arquivo de áudio");
  else res = await fetcher(assertSafeExternalUrl(isDropboxUrl(url) ? dropboxDirectUrl(url) : url), { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Não consegui baixar o áudio do link (HTTP ${res.status})`);
  if (Number(res.headers.get("content-length") || 0) > MAX_AUDIO_BYTES) throw new Error("Áudio maior que 20 MB");

  const partes: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_AUDIO_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error("Áudio maior que 20 MB");
    }
    partes.push(value);
  }
  if (!total) throw new Error("O link devolveu um arquivo vazio");

  const mime = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const nomeHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(res.headers.get("content-disposition") || "")?.[1];
  const ext = EXT_POR_MIME[mime] || extDoNome(nomeHeader ? decodeURIComponent(nomeHeader) : "") || extDoNome(new URL(url).pathname);
  if (!ext) throw new Error(`O link não é de um áudio. Use ${FORMATOS_AUDIO}.`);

  const sb = createAdminClient();
  const path = caminho(ext);
  const { error } = await sb.storage.from(AUDIO_BUCKET).upload(path, Buffer.concat(partes), {
    contentType: MIME_POR_EXT[ext],
    upsert: false,
    cacheControl: "3600",
  });
  if (error) throw new Error(error.message || "Falha ao guardar o áudio");
  return sb.storage.from(AUDIO_BUCKET).getPublicUrl(path).data.publicUrl;
}

/**
 * Liga um áudio à etapa. `audio`: link do nosso Storage (de prepararUploadAudio), link do Drive/Dropbox/https
 * (é baixado e guardado) ou null para tirar o áudio.
 */
export async function anexarAudioEtapa(input: { stepId: string; audio: string | null }, fetcher: typeof fetch = fetch) {
  const step = await prisma.flowStep.findUnique({ where: { id: input.stepId }, select: { id: true } });
  if (!step) throw new Error("Etapa não encontrada");

  let audioUrl: string | null = null;
  if (input.audio) {
    const prefixo = prefixoPublico();
    if (input.audio.startsWith(prefixo)) {
      // subiu pela URL assinada: confere se o arquivo chegou mesmo
      const head = await fetcher(input.audio, { method: "HEAD" }).catch(() => null);
      if (!head?.ok) throw new Error("O áudio ainda não está no Storage: confira se o upload terminou");
      audioUrl = input.audio;
    } else {
      audioUrl = await guardarAudioDeLink(input.audio, fetcher);
    }
  }

  const { updateStep, ehAudioDeVoz } = await import("@/lib/flow-steps");
  const etapa = await updateStep(input.stepId, { audioUrl });
  return {
    etapa,
    audio: audioUrl ? (ehAudioDeVoz(audioUrl) ? "mensagem de voz" : "arquivo de áudio") : "removido",
  };
}
