/**
 * Navegador: diminui vídeo grande antes do envio, para caber no limite da Bot API do Telegram.
 * Usa o codificador do próprio Chrome/Edge (WebCodecs); não depende do worker.
 */
const MB = 1024 * 1024;
/** Até aqui o painel envia o arquivo original (igual a DIRECT_LIMIT_BYTES no servidor). */
export const LIMITE_DIRETO = 49 * MB;
const ALVO = 47 * MB;
const AUDIO_BPS = 160_000;
const FOLGA = 0.95;

const DICA_COFRE =
  "Poste o vídeo no canal-cofre pelo aplicativo do Telegram (aceita até 2 GB, sem perder qualidade). Depois ele aparece em “Escolher do cofre”.";

/** Qualidade que cabe no limite, ou null se o vídeo é longo demais para ficar bom. `lado` = menor lado, em pixels. */
export function planoCompressao(duracaoSeg: number): { videoBps: number; lado: number } | null {
  const videoBps = Math.floor((ALVO * 8 * FOLGA) / Math.max(duracaoSeg, 1) - AUDIO_BPS);
  if (videoBps >= 2_500_000) return { videoBps, lado: 1080 };
  if (videoBps >= 450_000) return { videoBps, lado: 720 };
  return null;
}

export const ehVideo = (f: { name: string; type: string }) => f.type.startsWith("video/") || /\.(mp4|mov|m4v|webm)$/i.test(f.name);

/** Devolve um MP4 que cabe no Telegram. Arquivo pequeno ou que não é vídeo volta como veio. */
export async function comprimirSePreciso(file: File, onProgresso: (pct: number) => void): Promise<File> {
  if (file.size <= LIMITE_DIRETO || !ehVideo(file)) return file;
  if (typeof VideoEncoder === "undefined") {
    throw new Error(`Este navegador não diminui vídeos grandes. Use o Chrome ou o Edge atualizado. Outra opção: ${DICA_COFRE}`);
  }
  onProgresso(0);
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } = await import("mediabunny");

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error("o arquivo não tem vídeo");
    const plano = planoCompressao(await input.computeDuration());
    if (!plano) throw new VideoLongo(`Vídeo longo demais para caber em 50 MB com boa qualidade. ${DICA_COFRE}`);
    const [w, h] = [await video.getDisplayWidth(), await video.getDisplayHeight()];
    const lado = Math.min(plano.lado, w, h);

    let bps = plano.videoBps;
    // o codificador pode passar um pouco do pedido: ajusta e tenta de novo
    for (let i = 0; i < 3; i++) {
      const target = new BufferTarget();
      const conversao = await Conversion.init({
        input,
        output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
        tracks: "primary",
        video: { codec: "avc", bitrate: bps, forceTranscode: true, allowTransformationMetadata: false, ...(w < h ? { width: lado } : { height: lado }) },
        // áudio que já é AAC é copiado sem perda
        audio: { codec: "aac" },
      });
      const perdeu = conversao.discardedTracks.filter((d) => d.track.type === "video" || d.track.type === "audio");
      if (!conversao.isValid || perdeu.some((d) => d.reason !== "discarded_by_user")) {
        throw new Error("o navegador não lê o formato do vídeo ou do som");
      }
      conversao.onProgress = (p) => onProgresso(Math.min(99, Math.round(p * 100)));
      await conversao.execute();
      const bytes = target.buffer;
      if (!bytes) throw new Error("arquivo vazio");
      if (bytes.byteLength <= LIMITE_DIRETO) {
        return new File([bytes], file.name.replace(/\.[^.]+$/, "") + ".mp4", { type: "video/mp4" });
      }
      bps = Math.floor(bps * (ALVO / bytes.byteLength) * 0.92);
    }
    throw new Error("o arquivo continuou grande");
  } catch (e) {
    if (e instanceof VideoLongo) throw e;
    throw new Error(`Não deu para diminuir o vídeo (${e instanceof Error ? e.message : "falha"}). ${DICA_COFRE}`);
  } finally {
    input.dispose();
  }
}

class VideoLongo extends Error {}

/** Cópia leve (480p, até 1 min) só para a prévia do painel. */
export async function copiaParaPrevia(file: File): Promise<Blob> {
  const { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output } = await import("mediabunny");
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new Error("o arquivo não tem vídeo");
    const [w, h] = [await video.getDisplayWidth(), await video.getDisplayHeight()];
    const lado = Math.min(480, w, h);
    const target = new BufferTarget();
    const conversao = await Conversion.init({
      input,
      output: new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target }),
      tracks: "primary",
      trim: { start: 0, end: Math.min(60, await input.computeDuration()) },
      video: { codec: "avc", bitrate: 700_000, forceTranscode: true, allowTransformationMetadata: false, ...(w < h ? { width: lado } : { height: lado }) },
      audio: { codec: "aac", bitrate: 96_000 },
    });
    await conversao.execute();
    if (!target.buffer) throw new Error("arquivo vazio");
    return new Blob([target.buffer], { type: "video/mp4" });
  } finally {
    input.dispose();
  }
}
