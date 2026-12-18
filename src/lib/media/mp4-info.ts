/**
 * Lê largura, altura e duração de um MP4/MOV direto dos bytes (caixas moov/trak/tkhd/mvhd), sem ffmpeg.
 * A Bot API não lê isso do arquivo: sem width/height no sendVideo o Telegram mostra o vídeo "esticado".
 * Considera a rotação da matriz do tkhd (vídeo de celular gravado em pé): 90°/270° trocam largura e altura.
 */
import { readFile } from "node:fs/promises";

export type VideoInfo = { width: number; height: number; duration?: number };

type Box = { type: string; start: number; end: number; body: number };

function boxes(d: DataView, start: number, end: number): Box[] {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = d.getUint32(p);
    const type = String.fromCharCode(d.getUint8(p + 4), d.getUint8(p + 5), d.getUint8(p + 6), d.getUint8(p + 7));
    let body = p + 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = Number(d.getBigUint64(p + 8));
      body = p + 16;
    } else if (size === 0) size = end - p;
    if (size < 8 || p + size > end) break;
    out.push({ type, start: p, end: p + size, body });
    p += size;
  }
  return out;
}

const find = (list: Box[], type: string) => list.find((b) => b.type === type);

/** Rotação (0, 90, 180, 270) a partir da matriz 3x3 do tkhd. */
function rotacao(d: DataView, m: number) {
  const a = d.getInt32(m) / 65536;
  const b = d.getInt32(m + 4) / 65536;
  const graus = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  return ((graus % 360) + 360) % 360;
}

export function mp4Info(bytes: Uint8Array): VideoInfo | null {
  try {
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const moov = find(boxes(d, 0, d.byteLength), "moov");
    if (!moov) return null;
    const dentro = boxes(d, moov.body, moov.end);

    let duration: number | undefined;
    const mvhd = find(dentro, "mvhd");
    if (mvhd) {
      const v = d.getUint8(mvhd.body);
      const ts = v === 1 ? d.getUint32(mvhd.body + 20) : d.getUint32(mvhd.body + 12);
      const dur = v === 1 ? Number(d.getBigUint64(mvhd.body + 24)) : d.getUint32(mvhd.body + 16);
      if (ts > 0 && dur > 0) duration = Math.round(dur / ts);
    }

    for (const trak of dentro.filter((b) => b.type === "trak")) {
      const filhos = boxes(d, trak.body, trak.end);
      const mdia = find(filhos, "mdia");
      const hdlr = mdia ? find(boxes(d, mdia.body, mdia.end), "hdlr") : undefined;
      if (!hdlr) continue;
      const handler = String.fromCharCode(...[8, 9, 10, 11].map((i) => d.getUint8(hdlr.body + i)));
      if (handler !== "vide") continue;
      const tkhd = find(filhos, "tkhd");
      if (!tkhd) continue;
      const v = d.getUint8(tkhd.body);
      // versão 0: 4 de versão/flags + 20; versão 1: 4 + 32 → depois 8 reservado, 2 layer, 2 grupo, 2 volume, 2 reservado
      const base = tkhd.body + (v === 1 ? 36 : 24) + 16;
      const matriz = base;
      let width = Math.round(d.getUint32(base + 36) / 65536);
      let height = Math.round(d.getUint32(base + 40) / 65536);
      if (!width || !height) continue;
      const r = rotacao(d, matriz);
      if (r === 90 || r === 270) [width, height] = [height, width];
      return { width, height, duration };
    }
    return null;
  } catch {
    return null;
  }
}

/** Igual a mp4Info, para bytes em memória ou caminho de arquivo local. */
export async function videoInfo(data: Uint8Array | string): Promise<VideoInfo | null> {
  if (typeof data !== "string") return mp4Info(data);
  try {
    return mp4Info(new Uint8Array(await readFile(data)));
  } catch {
    return null;
  }
}
