import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { listMedia, resolveLibraryMedia } from "@/lib/media/library";
import { getRecovery, midiasNoFluxo, recoveryConfigSchema, saveRecovery } from "@/lib/pix-recovery";
import { preservarMidias } from "@/lib/recuperacao-editor";

type Ctx = { params: Promise<{ id: string }> };

/** Etapas, mídias prontas da Biblioteca e onde o fluxo já usa cada uma. */
export async function GET(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const bot = await prisma.bot.findUnique({ where: { id }, select: { id: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  const [recuperacao, midias, usos] = await Promise.all([
    getRecovery(id),
    listMedia({ botId: id, status: "ready", limite: 2000 }),
    midiasNoFluxo(id),
  ]);
  return NextResponse.json({ ...recuperacao, midias, usos });
}

export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const corpo = await req.json().catch(() => null);
  const parsed = recoveryConfigSchema.safeParse(corpo);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return NextResponse.json(
      { error: `Dados inválidos: ${first?.path.join(".") || ""} ${first?.message || ""}`.trim() },
      { status: 400 },
    );
  }
  const bot = await prisma.bot.findUnique({ where: { id }, select: { id: true } });
  if (!bot) return NextResponse.json({ error: "Bot não encontrado" }, { status: 404 });
  const atual = await getRecovery(id);
  if (corpo.versao !== undefined && corpo.versao !== atual.versao) {
    return NextResponse.json(
      { error: "A recuperação mudou em outra aba ou pelo MCP depois que você abriu esta tela. Recarregue a página para não apagar essas mudanças." },
      { status: 409 },
    );
  }
  const steps = preservarMidias(parsed.data.steps, atual.config.steps);
  for (const s of steps) {
    if (!s.text.trim() && !s.mediaUrl && !s.mediaId && !s.showPlans) {
      return NextResponse.json({ error: "Cada etapa precisa de texto, mídia ou planos" }, { status: 400 });
    }
  }
  // só as recém-escolhidas: uma antiga que ficou indisponível não impede de salvar o resto
  const jaEstavam = new Set(atual.config.steps.map((s) => s.mediaId));
  const novas = steps.flatMap((s) => (s.mediaId && !jaEstavam.has(s.mediaId) ? [s.mediaId] : []));
  if (novas.length) {
    try {
      await resolveLibraryMedia(id, novas);
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Mídia inválida" }, { status: 400 });
    }
  }
  return NextResponse.json(await saveRecovery(id, { ...parsed.data, steps }));
}
