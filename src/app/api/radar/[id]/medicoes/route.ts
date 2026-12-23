import { comUsuario, lerCorpo } from "@/lib/radar/http";
import { registrarMedicao } from "@/lib/radar/operacoes";
import { medicaoSchema } from "@/lib/radar/regras";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  return comUsuario(async (quem) => registrarMedicao((await ctx.params).id, await lerCorpo(req, medicaoSchema), quem), 201);
}
