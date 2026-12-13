import { NextResponse } from "next/server";
import { z } from "zod";
import { atualizarModelo, excluirModelo, visaoGeral } from "@/lib/modelos";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    nome: z.string().min(1).max(80).optional(),
    cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    notas: z.string().max(2000).nullable().optional(),
    ativo: z.boolean().optional(),
  })
  .strict();

const err = (e: unknown, status = 400) =>
  NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });

/** Visão geral (id ou "sem" = bots sem modelo). ?dias=30 */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const dias = Number(new URL(req.url).searchParams.get("dias")) || 30;
  try {
    return NextResponse.json(await visaoGeral(id, dias));
  } catch (e) {
    return err(e, 404);
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return err("Dados inválidos");
  try {
    return NextResponse.json(await atualizarModelo(id, parsed.data));
  } catch (e) {
    return err(e);
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await excluirModelo(id));
  } catch (e) {
    return err(e);
  }
}
