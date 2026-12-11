import { NextResponse } from "next/server";
import { z } from "zod";
import { MAX_FILES_PER_CALL, startUploads } from "@/lib/media/uploads";

const schema = z.object({
  botId: z.string().min(1),
  pasta: z.string().max(80).default(""),
  jobId: z.string().optional(),
  files: z
    .array(z.object({ name: z.string().min(1).max(240), size: z.number().int().nonnegative(), mime: z.string().optional() }))
    .min(1)
    .max(MAX_FILES_PER_CALL),
});

/** Reserva os itens na biblioteca e devolve as URLs assinadas para o navegador subir os arquivos. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    return NextResponse.json(await startUploads(parsed.data));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao preparar o envio" }, { status: 400 });
  }
}
