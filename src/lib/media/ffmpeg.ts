/**
 * Compressão de vídeo para caber no limite da Bot API (roda só no worker, nunca na Vercel).
 * Estratégia: H.264 2-pass com bitrate calculado pela duração → se não couber, 720p → se ainda
 * não couber (ou a qualidade ficaria ruim demais), divide em partes ≤ alvo, em ordem.
 */
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { TARGET_BYTES } from "./sources";

export type ProbeInfo = { duracao: number; largura: number; altura: number; temAudio: boolean };

export const AUDIO_KBPS = 128;
/** Abaixo disso o vídeo fica feio demais: melhor dividir em partes. */
export const MIN_VIDEO_KBPS_ORIGINAL = 900;
export const MIN_VIDEO_KBPS_720 = 450;
/** Qualidade mirada em cada parte quando dividimos. */
export const PART_VIDEO_KBPS = 1200;
/** Folga para o overhead do contêiner MP4. */
const SAFETY = 0.94;

export function videoKbpsFor(targetBytes: number, duracao: number, audioKbps = AUDIO_KBPS) {
  const totalKbps = (targetBytes * 8 * SAFETY) / 1000 / Math.max(duracao, 1);
  return Math.floor(totalKbps - audioKbps);
}

/** Quantas partes para cada uma caber no alvo com PART_VIDEO_KBPS. */
export function partsFor(duracao: number, targetBytes = TARGET_BYTES, audioKbps = AUDIO_KBPS) {
  const segMax = (targetBytes * 8 * SAFETY) / 1000 / (PART_VIDEO_KBPS + audioKbps);
  return Math.max(2, Math.ceil(duracao / segMax));
}

export type Step = { tipo: "original" | "720p" } | { tipo: "partes"; partes: number };

/** Plano de tentativas a partir da duração e da altura do vídeo. */
export function compressionPlan(info: ProbeInfo, targetBytes = TARGET_BYTES): Step[] {
  const kbps = videoKbpsFor(targetBytes, info.duracao, info.temAudio ? AUDIO_KBPS : 0);
  const steps: Step[] = [];
  if (kbps >= MIN_VIDEO_KBPS_ORIGINAL) steps.push({ tipo: "original" });
  if (kbps >= MIN_VIDEO_KBPS_720) steps.push({ tipo: "720p" });
  steps.push({ tipo: "partes", partes: partsFor(info.duracao, targetBytes, info.temAudio ? AUDIO_KBPS : 0) });
  return steps;
}

function run(bin: string, args: string[], onLine?: (line: string) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    let buf = "";
    p.stdout.on("data", (d: Buffer) => {
      const t = d.toString();
      out += t;
      if (onLine) {
        buf += t;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (const l of lines) onLine(l);
      }
    });
    p.stderr.on("data", (d: Buffer) => {
      err = (err + d.toString()).slice(-4000);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${path.basename(bin)} saiu com código ${code}: ${err.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ")}`));
    });
  });
}

const FFMPEG = () => process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = () => process.env.FFPROBE_PATH || "ffprobe";
const NULL_DEV = process.platform === "win32" ? "NUL" : "/dev/null";

export async function probe(file: string): Promise<ProbeInfo> {
  const out = await run(FFPROBE(), ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file]);
  const j = JSON.parse(out) as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number }[] };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const duracao = Number(j.format?.duration || 0);
  if (!v || !duracao) throw new Error("Não consegui ler a duração/vídeo do arquivo (arquivo corrompido ou não é vídeo)");
  return { duracao, largura: v.width || 0, altura: v.height || 0, temAudio: Boolean(j.streams?.some((s) => s.codec_type === "audio")) };
}

type Progress = (pct: number) => void;

/** Codifica um trecho (ou o vídeo todo) em 2 passadas mirando `videoKbps`. */
async function encode2pass(opts: {
  input: string;
  output: string;
  workDir: string;
  videoKbps: number;
  temAudio: boolean;
  altura720?: boolean;
  inicio?: number;
  duracao: number;
  onProgress?: Progress;
}) {
  const { input, output, workDir, videoKbps, duracao } = opts;
  const seek = opts.inicio !== undefined ? ["-ss", opts.inicio.toFixed(3), "-t", duracao.toFixed(3)] : [];
  const scale = opts.altura720 ? ["-vf", "scale=-2:'min(720,ih)'"] : [];
  const passlog = path.join(workDir, `pass-${Date.now()}`);
  const v = [
    "-c:v", "libx264", "-preset", "veryfast", "-b:v", `${videoKbps}k`,
    "-maxrate", `${Math.floor(videoKbps * 1.5)}k`, "-bufsize", `${videoKbps * 2}k`, "-pix_fmt", "yuv420p",
    "-passlogfile", passlog,
  ];
  const progressArgs = ["-progress", "pipe:1", "-nostats"];
  const track = (base: number) => (line: string) => {
    const m = line.match(/^out_time_(?:ms|us)=(\d+)/);
    if (m && opts.onProgress) {
      const sec = Number(m[1]) / 1_000_000;
      opts.onProgress(Math.min(99, Math.round(base + (sec / duracao) * 50)));
    }
  };
  await run(FFMPEG(), ["-y", ...seek, "-i", input, ...scale, ...v, "-pass", "1", "-an", "-f", "mp4", ...progressArgs, NULL_DEV], track(0));
  await run(
    FFMPEG(),
    [
      "-y", ...seek, "-i", input, ...scale, ...v, "-pass", "2",
      ...(opts.temAudio ? ["-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`] : ["-an"]),
      "-movflags", "+faststart", ...progressArgs, output,
    ],
    track(50),
  );
  return (await stat(output)).size;
}

export type CompressResult = {
  arquivos: { caminho: string; bytes: number; duracao: number }[];
  modo: "original" | "720p" | "partes";
};

/**
 * Comprime `input` para caber em `targetBytes`. Tenta original → 720p → partes.
 * `onProgress` recebe 0–100 do passo atual (somado ao longo das partes).
 */
export async function compressVideo(
  input: string,
  workDir: string,
  opts: { targetBytes?: number; onProgress?: Progress; onStep?: (s: Step) => void } = {},
): Promise<CompressResult & { info: ProbeInfo }> {
  const target = opts.targetBytes ?? TARGET_BYTES;
  const info = await probe(input);
  const audio = info.temAudio ? AUDIO_KBPS : 0;

  for (const step of compressionPlan(info, target)) {
    opts.onStep?.(step);
    if (step.tipo !== "partes") {
      const out = path.join(workDir, `comprimido-${step.tipo}.mp4`);
      let kbps = videoKbpsFor(target, info.duracao, audio);
      // até 2 ajustes finos se passar por pouco
      for (let i = 0; i < 2; i++) {
        const bytes = await encode2pass({
          input, output: out, workDir, videoKbps: kbps, temAudio: info.temAudio,
          altura720: step.tipo === "720p", duracao: info.duracao, onProgress: opts.onProgress,
        });
        if (bytes <= target) return { info, modo: step.tipo, arquivos: [{ caminho: out, bytes, duracao: info.duracao }] };
        kbps = Math.floor(kbps * (target / bytes) * 0.95);
        if (kbps < (step.tipo === "original" ? MIN_VIDEO_KBPS_ORIGINAL : MIN_VIDEO_KBPS_720)) break;
      }
      continue;
    }

    // dividir em partes (720p), cada uma ≤ alvo
    let partes = step.partes;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      const seg = info.duracao / partes;
      const kbps = videoKbpsFor(target, seg, audio);
      const arquivos: CompressResult["arquivos"] = [];
      let estourou = false;
      for (let i = 0; i < partes; i++) {
        const out = path.join(workDir, `parte-${partes}-${i + 1}.mp4`);
        const dur = i === partes - 1 ? info.duracao - seg * i : seg;
        const bytes = await encode2pass({
          input, output: out, workDir, videoKbps: kbps, temAudio: info.temAudio, altura720: true,
          inicio: seg * i, duracao: dur,
          onProgress: (p) => opts.onProgress?.(Math.min(99, Math.round(((i + p / 100) / partes) * 100))),
        });
        if (bytes > target) {
          estourou = true;
          break;
        }
        arquivos.push({ caminho: out, bytes, duracao: dur });
      }
      if (!estourou) return { info, modo: "partes", arquivos };
      partes += 1;
    }
  }
  throw new Error("Não foi possível comprimir nem dividir o vídeo dentro do limite");
}
