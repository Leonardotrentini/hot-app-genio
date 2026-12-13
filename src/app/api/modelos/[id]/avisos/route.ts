import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { configurarAvisos, enviarAviso, gerarCodigoAvisos, lerConfig, montarRelatorio, situacaoAvisos } from "@/lib/avisos";

export const maxDuration = 60;

type Ctx = { params: Promise<{ id: string }> };
const err = (e: unknown, status = 400) => NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });

export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await situacaoAvisos(id));
  } catch (e) {
    return err(e, 404);
  }
}

const patchSchema = z
  .object({
    alertas: z.boolean().optional(),
    relatorio: z.enum(["off", "diario", "semanal"]).optional(),
    hora: z.number().int().min(0).max(23).optional(),
    diaSemana: z.number().int().min(0).max(6).optional(),
    desvincular: z.boolean().optional(),
  })
  .strict();

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return err("Dados inválidos");
  try {
    return NextResponse.json(await configurarAvisos(id, parsed.data));
  } catch (e) {
    return err(e);
  }
}

const postSchema = z.object({ acao: z.enum(["codigo", "teste", "relatorio"]) });

/** acao: codigo (gera código de vínculo) | teste (mensagem de teste) | relatorio (manda o relatório agora) */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return err("Ação inválida");
  try {
    if (parsed.data.acao === "codigo") return NextResponse.json(await gerarCodigoAvisos(id));
    const m = await prisma.modelo.findUnique({ where: { id } });
    if (!m) return err("Modelo não encontrada", 404);
    if (parsed.data.acao === "teste") {
      await enviarAviso(m, `✅ Teste de avisos da modelo <b>${m.nome.replace(/</g, "&lt;")}</b>. Está funcionando.`);
      return NextResponse.json({ ok: true });
    }
    const cfg = lerConfig(m);
    await enviarAviso(m, await montarRelatorio(m, cfg.relatorio === "diario" ? 1 : 7));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return err(e);
  }
}
