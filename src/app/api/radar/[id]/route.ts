import { comUsuario, lerCorpo } from "@/lib/radar/http";
import { atualizarOperacao, verOperacao } from "@/lib/radar/operacoes";
import { atualizarSchema } from "@/lib/radar/regras";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  return comUsuario(async () => verOperacao((await ctx.params).id));
}

export async function PATCH(req: Request, ctx: Ctx) {
  return comUsuario(async () => atualizarOperacao((await ctx.params).id, await lerCorpo(req, atualizarSchema)));
}
