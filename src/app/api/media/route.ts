import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deleteMedia, listMedia } from "@/lib/media/library";

/** Biblioteca de um bot: só metadados (sem URL, sem file_id). */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const botId = q.get("botId");
  if (!botId) return NextResponse.json({ error: "botId obrigatório" }, { status: 400 });
  const pasta = q.get("pasta") ?? undefined;
  const [itens, pastas] = await Promise.all([
    listMedia({ botId, pasta, limite: 2000 }),
    prisma.media.groupBy({ by: ["pasta", "status"], where: { botId }, _count: true }),
  ]);
  const resumo: Record<string, Record<string, number>> = {};
  for (const g of pastas) {
    resumo[g.pasta] ??= {};
    resumo[g.pasta][g.status] = g._count;
  }
  return NextResponse.json({ itens, pastas: resumo });
}

const delSchema = z
  .object({
    botId: z.string().min(1),
    ids: z.array(z.string().min(1)).max(2000).optional(),
    pasta: z.string().max(120).optional(),
    soErros: z.boolean().default(false),
  })
  .refine((v) => v.ids?.length || v.pasta !== undefined);

/** Exclui itens da biblioteca (recusa os que estão em uso e diz onde). */
export async function DELETE(req: Request) {
  const parsed = delSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe os itens ou a pasta" }, { status: 400 });
  try {
    return NextResponse.json(await deleteMedia(parsed.data));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Falha ao excluir" }, { status: 400 });
  }
}
