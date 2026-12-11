import { NextResponse } from "next/server";
import { deleteDraft, saveDraftEdit } from "@/lib/flow-steps";

type Ctx = { params: Promise<{ id: string; stepId: string }> };

const fail = (e: unknown) =>
  NextResponse.json({ error: e instanceof Error ? e.message : "Erro" }, { status: 400 });

/** Edição pelo painel: etapa publicada guarda a alteração em rascunho até Publicar. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { id, stepId } = await ctx.params;
  try {
    return NextResponse.json(await saveDraftEdit(id, stepId, await req.json()));
  } catch (e) {
    return fail(e);
  }
}

/** Exclusão pelo painel (?desfazer=1 cancela a exclusão pendente). */
export async function DELETE(req: Request, ctx: Ctx) {
  const { id, stepId } = await ctx.params;
  const desfazer = new URL(req.url).searchParams.get("desfazer") === "1";
  try {
    return NextResponse.json(await deleteDraft(id, stepId, desfazer));
  } catch (e) {
    return fail(e);
  }
}
