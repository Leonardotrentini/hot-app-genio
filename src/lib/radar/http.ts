import { NextResponse } from "next/server";
import type { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { mensagemZod } from "./regras";
import { RadarErro } from "./operacoes";

const erro = (mensagem: string, status: number) => NextResponse.json({ error: mensagem }, { status });

/** Exige sessão (além do middleware) e traduz os erros do RADAR em respostas. */
export async function comUsuario(fn: (quem: string) => Promise<unknown>, status = 200) {
  const user = await getSessionUser();
  if (!user) return erro("Não autenticado", 401);
  try {
    return NextResponse.json((await fn(user.name)) ?? { ok: true }, { status });
  } catch (e) {
    if (e instanceof RadarErro) return erro(e.message, e.status);
    console.error("[radar]", e instanceof Error ? e.message : "erro");
    return erro("Não foi possível concluir. Tente de novo.", 500);
  }
}

export async function lerCorpo<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  const r = schema.safeParse(await req.json().catch(() => null));
  if (!r.success) throw new RadarErro(mensagemZod(r.error));
  return r.data;
}
