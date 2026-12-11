import { NextResponse } from "next/server";
import { z } from "zod";
import { finishUploads } from "@/lib/media/uploads";
import { kickMediaQueue } from "@/lib/media/library";

export const maxDuration = 60;

const schema = z.object({
  botId: z.string().min(1),
  jobId: z.string().optional(),
  ok: z.array(z.string()).max(200).default([]),
  falhou: z.array(z.object({ id: z.string(), erro: z.string().max(300) })).max(200).default([]),
});

/** O navegador terminou de subir: coloca na fila e já começa a mandar para o cofre. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const r = await finishUploads(parsed.data);
  if (r.naFila) await kickMediaQueue(parsed.data.jobId);
  return NextResponse.json(r);
}
