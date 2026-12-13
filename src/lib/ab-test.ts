/**
 * Teste A/B por etapa do fluxo. A versão A é a etapa publicada; a versão B (texto, mídia e
 * planos) fica em flow_steps.abJson. Cada lead cai sempre na mesma versão (sorteio fixo, ≈50/50)
 * e o evento flow_enviado grava qual recebeu. Resultado = o que cada grupo fez DEPOIS de receber
 * a etapa (gerou PIX, comprou, bloqueou), no mesmo bot.
 */
import { prisma } from "@/lib/prisma";
import { registrarEvento } from "@/lib/events";
import { validateRefs, type VersaoB } from "@/lib/flow-steps";

const parse = <T,>(s: string | null | undefined, fb: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
};
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

export type Braco = { receberam: number; geraramPix: number; compraram: number; receitaCents: number; bloquearam: number };
const vazio = (): Braco => ({ receberam: 0, geraramPix: 0, compraram: 0, receitaCents: 0, bloquearam: 0 });

/** Mínimos antes de apontar vencedora. */
export const MIN_POR_VERSAO = 50;
export const MIN_CONVERSOES = 10;

/**
 * Compara as versões (teste de duas proporções). Usa compras quando já há volume; senão, PIX gerado.
 * Devolve quem está na frente e se a diferença já é confiável (~95%).
 */
export function compararVersoes(a: Braco, b: Braco) {
  const porCompra = a.compraram + b.compraram >= MIN_CONVERSOES;
  const metrica = porCompra ? ("compra" as const) : ("pix" as const);
  const xa = porCompra ? a.compraram : a.geraramPix;
  const xb = porCompra ? b.compraram : b.geraramPix;
  const taxaA = a.receberam ? xa / a.receberam : 0;
  const taxaB = b.receberam ? xb / b.receberam : 0;
  const nome = metrica === "compra" ? "compra" : "geração de PIX";
  if (a.receberam < MIN_POR_VERSAO || b.receberam < MIN_POR_VERSAO || xa + xb < MIN_CONVERSOES) {
    const faltam = Math.max(0, MIN_POR_VERSAO - Math.min(a.receberam, b.receberam));
    return {
      metrica,
      lider: null as "A" | "B" | null,
      confiavel: false,
      z: null as number | null,
      texto: `Ainda pouco dado para decidir${faltam ? ` (faltam ~${faltam} leads na versão com menos envios)` : ` (só ${xa + xb} conversões)`}. Deixe rodar.`,
    };
  }
  const p = (xa + xb) / (a.receberam + b.receberam);
  const se = Math.sqrt(p * (1 - p) * (1 / a.receberam + 1 / b.receberam));
  const z = se > 0 ? (taxaB - taxaA) / se : 0;
  const lider = taxaB === taxaA ? null : taxaB > taxaA ? ("B" as const) : ("A" as const);
  const confiavel = Math.abs(z) >= 1.96;
  const menor = Math.min(taxaA, taxaB);
  const dif = menor > 0 ? Math.round(((Math.max(taxaA, taxaB) - menor) / menor) * 100) : null;
  const texto = !lider
    ? `Empate na taxa de ${nome} até agora.`
    : confiavel
      ? `Versão ${lider} vence na taxa de ${nome}${dif ? ` (+${dif}%)` : ""}, com ~95% de confiança. Pode encerrar ficando com ${lider}.`
      : `Versão ${lider} está na frente na taxa de ${nome}${dif ? ` (+${dif}%)` : ""}, mas a diferença ainda pode ser sorte. Deixe rodar mais.`;
  return { metrica, lider, confiavel, z: Math.round(z * 100) / 100, texto };
}

async function bracos(step: { id: string; botId: string }, desde: Date) {
  const rows = await prisma.$queryRaw<{ v: string | null; receberam: number; pix: number; compraram: number; receita: number; bloquearam: number }[]>`
    WITH r AS (
      SELECT "telegramUserId" AS u, min("createdAt") AS t, max(("metaJson")::jsonb ->> 'variante') AS v
      FROM events
      WHERE "stepId" = ${step.id} AND tipo = 'flow_enviado' AND "createdAt" >= ${desde} AND "metaJson" LIKE '%variante%'
      GROUP BY 1
    )
    SELECT r.v,
      count(DISTINCT r.u)::int AS receberam,
      count(DISTINCT CASE WHEN e.tipo = 'pix_gerado' THEN r.u END)::int AS pix,
      count(DISTINCT CASE WHEN e.tipo = 'pix_pago' THEN r.u END)::int AS compraram,
      COALESCE(sum(CASE WHEN e.tipo = 'pix_pago' THEN e."valorCents" END), 0)::int AS receita,
      count(DISTINCT CASE WHEN e.tipo = 'bloqueou_bot' THEN r.u END)::int AS bloquearam
    FROM r
    LEFT JOIN events e ON e."botId" = ${step.botId} AND e."telegramUserId" = r.u
      AND e.tipo IN ('pix_gerado', 'pix_pago', 'bloqueou_bot') AND e."createdAt" >= r.t
    GROUP BY r.v`;
  const out = { A: vazio(), B: vazio() };
  for (const x of rows) {
    if (x.v !== "A" && x.v !== "B") continue;
    out[x.v] = { receberam: x.receberam, geraramPix: x.pix, compraram: x.compraram, receitaCents: x.receita, bloquearam: x.bloquearam };
  }
  return out;
}

const comTaxas = (b: Braco) => ({ ...b, taxaPix: pct(b.geraramPix, b.receberam), taxaCompra: pct(b.compraram, b.receberam) });

async function etapaDoBot(botId: string, stepId: string) {
  const step = await prisma.flowStep.findFirst({ where: { id: stepId, botId } });
  if (!step) throw new Error("Etapa não encontrada neste bot");
  return step;
}

/** Situação do teste da etapa (ou null se não há teste). */
export async function verTesteAB(botId: string, stepId: string) {
  const step = await etapaDoBot(botId, stepId);
  const b = parse<VersaoB | null>(step.abJson, null);
  if (!b) return { ativo: false as const, stepId };
  const r = await bracos(step, new Date(b.desde));
  return {
    ativo: true as const,
    stepId,
    desde: b.desde,
    versaoA: { texto: step.texto, midiaId: step.midiaId, planos: parse<string[]>(step.planIdsJson, []) },
    versaoB: { texto: b.texto, midiaId: b.midiaId, planos: b.planos },
    resultado: { A: comTaxas(r.A), B: comTaxas(r.B) },
    veredito: compararVersoes(r.A, r.B),
  };
}

/** Começa um teste: metade dos próximos leads recebe a versão B. A etapa precisa estar publicada. */
export async function iniciarTesteAB(botId: string, stepId: string, input: { texto?: string; midiaId?: string | null; planos?: string[] }) {
  const step = await etapaDoBot(botId, stepId);
  if (!step.publicado) throw new Error("Publique a etapa antes de testar uma versão B");
  if (step.abJson) throw new Error("Esta etapa já tem um teste em andamento. Encerre antes de começar outro.");
  const b: VersaoB = {
    texto: (input.texto ?? "").trim(),
    midiaId: input.midiaId || null,
    planos: input.planos ?? parse<string[]>(step.planIdsJson, []),
    desde: new Date().toISOString(),
  };
  if (b.texto.length > 4096) throw new Error("Texto da versão B passa de 4096 caracteres");
  await validateRefs(botId, [{ ...b }]);
  const igual =
    b.texto === step.texto && b.midiaId === step.midiaId && JSON.stringify(b.planos) === JSON.stringify(parse<string[]>(step.planIdsJson, []));
  if (igual) throw new Error("A versão B está igual à etapa atual: mude o texto, a mídia ou os planos");
  await prisma.flowStep.update({ where: { id: stepId }, data: { abJson: JSON.stringify(b) } });
  return verTesteAB(botId, stepId);
}

/**
 * Encerra o teste. vencedora "B" grava a versão B na etapa publicada; "A" só descarta a B.
 * O resultado final fica guardado num evento ab_encerrado (histórico).
 */
export async function encerrarTesteAB(botId: string, stepId: string, vencedora: "A" | "B") {
  const atual = await verTesteAB(botId, stepId);
  if (!atual.ativo) throw new Error("Esta etapa não tem teste em andamento");
  await prisma.flowStep.update({
    where: { id: stepId },
    data: {
      abJson: null,
      ...(vencedora === "B"
        ? { texto: atual.versaoB.texto, midiaId: atual.versaoB.midiaId, planIdsJson: JSON.stringify(atual.versaoB.planos), publicadoEm: new Date() }
        : {}),
    },
  });
  await registrarEvento({
    tipo: "ab_encerrado",
    botId,
    stepId,
    meta: {
      vencedora,
      desde: atual.desde,
      resultado: atual.resultado,
      veredito: atual.veredito.texto,
      textoA: strip(atual.versaoA.texto).slice(0, 200),
      textoB: strip(atual.versaoB.texto).slice(0, 200),
    },
  });
  return { encerrado: true, vencedora, resultado: atual.resultado, veredito: atual.veredito.texto };
}

/** Testes em andamento e encerrados dos bots (para o MCP e o relatório). */
export async function listarTestesAB(botIds: string[]) {
  if (!botIds.length) return { andamento: [], encerrados: [] };
  const [steps, fim] = await Promise.all([
    prisma.flowStep.findMany({
      where: { botId: { in: botIds }, abJson: { not: null } },
      select: { id: true, botId: true, gatilho: true, texto: true, bot: { select: { username: true, name: true } } },
    }),
    prisma.event.findMany({
      where: { botId: { in: botIds }, tipo: "ab_encerrado" },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { stepId: true, botId: true, metaJson: true, createdAt: true },
    }),
  ]);
  const andamento = await Promise.all(
    steps.map(async (s) => {
      const v = await verTesteAB(s.botId, s.id);
      return {
        stepId: s.id,
        bot: s.bot.username ? `@${s.bot.username}` : s.bot.name,
        gatilho: s.gatilho,
        texto: strip(s.texto).slice(0, 80),
        ...(v.ativo ? { desde: v.desde, resultado: v.resultado, veredito: v.veredito.texto, lider: v.veredito.lider, confiavel: v.veredito.confiavel } : {}),
      };
    }),
  );
  const encerrados = fim.map((e) => ({ stepId: e.stepId, botId: e.botId, em: e.createdAt.toISOString(), ...parse<Record<string, unknown>>(e.metaJson, {}) }));
  return { andamento, encerrados };
}
