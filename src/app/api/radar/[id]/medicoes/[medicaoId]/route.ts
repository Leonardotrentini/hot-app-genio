import { z } from "zod";
import { comUsuario, lerCorpo } from "@/lib/radar/http";
import { desconsiderarMedicao } from "@/lib/radar/operacoes";

type Ctx = { params: Promise<{ id: string; medicaoId: string }> };

/** Só tira do cálculo (ou devolve): os números de uma medição não mudam nem são apagados. */
export async function PATCH(req: Request, ctx: Ctx) {
  return comUsuario(async () => {
    const { id, medicaoId } = await ctx.params;
    const { desconsiderar } = await lerCorpo(req, z.strictObject({ desconsiderar: z.boolean() }));
    await desconsiderarMedicao(id, medicaoId, desconsiderar);
  });
}
