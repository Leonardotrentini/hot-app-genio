import { NextResponse } from "next/server";
import { z } from "zod";
import { copiarMidias } from "@/lib/media/acervo";

const schema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(2000),
  destinoBotId: z.string().min(1),
  pasta: z.string().max(80).nullable().optional(),
});

/** Copia mídias para outro bot (reimporta do arquivo original para o cofre do destino). */
export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    return NextResponse.json(await copiarMidias({ ...parsed.data, canal: "painel" }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
