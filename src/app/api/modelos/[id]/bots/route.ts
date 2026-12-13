import { NextResponse } from "next/server";
import { z } from "zod";
import { atribuirBots, SEM_MODELO } from "@/lib/modelos";

type Ctx = { params: Promise<{ id: string }> };

const schema = z.object({ botIds: z.array(z.string().min(1)).min(1) });

/** Coloca os bots nesta modelo (id "sem" = tira da modelo). */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Informe botIds" }, { status: 400 });
  try {
    return NextResponse.json(await atribuirBots(id === SEM_MODELO ? null : id, parsed.data.botIds));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
