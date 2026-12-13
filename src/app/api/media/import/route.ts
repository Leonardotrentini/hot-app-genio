import { NextResponse } from "next/server";
import { z } from "zod";
import { importFromUrl, kickMediaQueue, linkSourcesConfigured } from "@/lib/media/library";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Quais origens (Drive / Dropbox) o servidor consegue ler. */
export async function GET() {
  return NextResponse.json(linkSourcesConfigured());
}

const schema = z.object({
  botId: z.string().min(1),
  url: z.string().url(),
  pasta: z.string().max(60).optional().nullable(),
  subpasta: z.string().max(200).optional().nullable(),
  dryRun: z.boolean().default(false),
});

/** Importa uma pasta/arquivo do Google Drive ou Dropbox para a biblioteca (dryRun = só a prévia). */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Cole um link válido do Drive ou Dropbox" }, { status: 400 });
  const { pasta, subpasta, ...rest } = parsed.data;
  try {
    const r = await importFromUrl({ ...rest, pasta: pasta?.trim() || null, subpasta: subpasta?.trim() || null, canal: "painel" });
    if (!("dryRun" in r) && r.total > 0) await kickMediaQueue(r.jobId);
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao ler o link" }, { status: 400 });
  }
}
