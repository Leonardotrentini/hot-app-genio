import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/utils/supabase/admin";

export const runtime = "nodejs";

const BUCKET = "previas-media";
const MAX_BYTES = 50 * 1024 * 1024;

const ALLOWED = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "audio/mpeg",
  "audio/mp3",
  "audio/mp4",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
  "application/pdf",
]);

function guessMediaType(mime: string): "photo" | "video" | "audio" | "document" {
  if (mime.startsWith("image/")) return "photo";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "document";
}

function safeExt(name: string, mime: string) {
  const fromName = name.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const map: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "application/pdf": "pdf",
  };
  return map[mime] || "bin";
}

const signSchema = z.object({
  name: z.string().min(1).max(200),
  mime: z.string().min(1),
  size: z.number().int().positive(),
});

/** Gera URL assinada para o browser subir direto no Supabase (evita limite de body da Vercel). */
export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") || "";

    // Fluxo antigo: FormData (arquivos pequenos / local)
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json({ error: "Arquivo obrigatório" }, { status: 400 });
      }
      if (!file.size || file.size > MAX_BYTES) {
        return NextResponse.json({ error: "Arquivo inválido ou maior que 50MB" }, { status: 400 });
      }
      const mime = file.type || "application/octet-stream";
      if (!ALLOWED.has(mime)) {
        return NextResponse.json({ error: "Tipo não suportado" }, { status: 400 });
      }

      const supabase = createAdminClient();
      const ext = safeExt(file.name || "media", mime);
      const path = `previas/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
      const buffer = Buffer.from(await file.arrayBuffer());
      const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, {
        contentType: mime,
        upsert: false,
        cacheControl: "3600",
      });
      if (error) {
        return NextResponse.json({ error: error.message || "Falha no upload" }, { status: 502 });
      }
      const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
      return NextResponse.json({
        ok: true,
        url: data.publicUrl,
        path,
        mediaType: guessMediaType(mime),
        mime,
        size: file.size,
        name: file.name,
      });
    }

    // Fluxo preferido: assina upload direto do browser
    const parsed = signSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
    }
    const { name, mime, size } = parsed.data;
    if (size > MAX_BYTES) {
      return NextResponse.json({ error: "Arquivo maior que 50MB" }, { status: 400 });
    }
    if (!ALLOWED.has(mime)) {
      return NextResponse.json(
        { error: "Tipo não suportado. Use JPG, PNG, WEBP, GIF, MP4, WEBM ou PDF." },
        { status: 400 },
      );
    }

    const supabase = createAdminClient();
    const ext = safeExt(name, mime);
    const path = `previas/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;

    const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) {
      return NextResponse.json(
        { error: error?.message || "Falha ao assinar upload" },
        { status: 502 },
      );
    }

    const { data: pub } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return NextResponse.json({
      ok: true,
      mode: "signed",
      path: data.path,
      token: data.token,
      signedUrl: data.signedUrl,
      url: pub.publicUrl,
      mediaType: guessMediaType(mime),
      mime,
      name,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Erro no upload" },
      { status: 500 },
    );
  }
}
