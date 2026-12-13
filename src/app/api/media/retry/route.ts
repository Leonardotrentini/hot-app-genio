import { NextResponse } from "next/server";
import { z } from "zod";
import { kickMediaQueue, retryMedia } from "@/lib/media/library";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z
  .object({ botId: z.string().min(1), ids: z.array(z.string().min(1)).max(2000).optional(), pasta: z.string().max(120).optional() })
  .refine((v) => v.ids?.length || v.pasta !== undefined);

/** "Tentar de novo": um item (ids) ou todos os erros de uma pasta. */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe os itens ou a pasta" }, { status: 400 });
  try {
    const r = await retryMedia(parsed.data);
    if (r.reenfileirados) await kickMediaQueue();
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao reprocessar" }, { status: 400 });
  }
}
