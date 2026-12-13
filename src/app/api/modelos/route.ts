import { NextResponse } from "next/server";
import { z } from "zod";
import { criarModelo, listarModelos } from "@/lib/modelos";

const createSchema = z.object({
  nome: z.string().min(1).max(80),
  cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  notas: z.string().max(2000).nullable().optional(),
  botIds: z.array(z.string().min(1)).optional(),
});

export async function GET() {
  return NextResponse.json(await listarModelos());
}

export async function POST(req: Request) {
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    return NextResponse.json(await criarModelo(parsed.data), { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
