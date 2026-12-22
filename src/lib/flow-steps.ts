/**
 * Fluxos por gatilho (tabela flow_steps) — fonte ÚNICA usada pelo MCP e pelo editor de Cadência do painel.
 * Cada etapa publicada vira um FollowUp "flow_v2" por lead.
 * - start:        no /start (atraso 0 = na hora, substitui a mensagem de boas-vindas)
 * - apos_start:   X min depois do /start
 * - sem_compra:   X min depois do /start, cancelada quando a pessoa compra
 * - apos_compra:  X min depois do pagamento
 * - vencendo:     X min ANTES do fim do acesso
 * - vencido:      X min DEPOIS do fim do acesso (cancelada se renovar)
 *
 * Rascunho/publicação: só etapas com publicado=true são enviadas. Alterações feitas no editor em etapas já
 * publicadas ficam em rascunhoJson (e exclusões em excluirAoPublicar) até publishFlow().
 * Proteções: 1 msg/s por chat (throttle), nunca 2 etapas no mesmo minuto para o mesmo lead, 403 → lead
 * bloqueado e todos os envios pendentes dele cancelados, horário de silêncio por bot (padrão 00:00–08:00 BRT;
 * não vale para as etapas "start", que saem 24 h por dia).
 * Funil (grupo de bots): compra em um bot cancela apos_start/sem_compra e a recuperação de PIX do lead nos outros.
 * Uma conversa só (conversa.ts): com recuperação de PIX em andamento, as etapas que vencem são puladas, não adiadas.
 * Variáveis no texto: {nome} (first_name, fallback "amor"), {plano} e {valor}.
 */
import { z } from "zod";
import { InlineKeyboard, type Api } from "grammy";
import { comDesconto, descontoDaEtapa, MAX_DESCONTO, rotuloBotao, TEXTO_PLANOS_PADRAO, textoPlanosPadrao } from "./botoes";
import { erroDeHtml } from "./mensagem-entrega";
import { prisma } from "./prisma";
import { isBlockedError, throttleSend } from "./tg-throttle";
import { registrarEvento } from "./events";
import { dadosPulado, falouAgoraPouco, INTERVALO_MS, recuperacaoNaConversa } from "./conversa";
import { APAGAR_MAX_S, APAGAR_MIN_S } from "./pending-deletions";
import { QUIET_GAP_MS, quietEndFor, shiftQuiet, type QuietCfg } from "./quiet-hours";

export const GATILHOS = ["start", "apos_start", "sem_compra", "apos_compra", "vencendo", "vencido", "x1"] as const;
export type Gatilho = (typeof GATILHOS)[number];
export const FLOW_TYPE = "flow_v2";
/** Distância mínima entre duas etapas para o mesmo lead. */
export const MIN_GAP_MS = INTERVALO_MS;
/** Etapa com atraso em segundos: a pessoa quer ritmo de conversa, então basta esta distância das outras. */
export const GAP_RAPIDO_MS = 5_000;
export const MAX_ATRASO_MIN = 60 * 24 * 60; // 60 dias
/**
 * x1: o bot só pode escrever pela conta conectada em conversas com mensagem recebida nas últimas 24 h
 * (regra do Telegram). As etapas contam da 1ª mensagem da pessoa; 23 h deixa margem.
 */
/** Áudio em OGG/Opus: o Telegram mostra como mensagem de voz gravada. */
export function ehAudioDeVoz(url: string) {
  try {
    return /\.(ogg|oga|opus)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export const X1_MAX_ATRASO_MIN = 23 * 60;

export const botaoSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("mostrar_planos"), texto: z.string().max(64).optional() }),
  z.object({ tipo: z.literal("url"), texto: z.string().min(1).max(64), url: z.string().url() }),
  z.object({ tipo: z.literal("plano"), planId: z.string().min(1), texto: z.string().max(64).optional() }),
  z.object({ tipo: z.literal("etapa"), stepId: z.string().min(1).nullable().optional(), texto: z.string().max(64).optional() }),
]);
export type Botao = z.infer<typeof botaoSchema>;

export const DESC_SPOILER = "Mídia chega coberta de faíscas e só aparece ao tocar (foto e vídeo). Só vale com midiaId.";
export const DESC_PROTEGER = "protect_content na mensagem da mídia: sem encaminhar/salvar (e sem print na maioria dos celulares). Só vale com midiaId.";
export const DESC_APAGAR =
  "Apaga a mensagem da mídia (com a legenda) X segundos depois do envio, 5 a 3600 (sugestão 25); null = não apaga. " +
  "Botões e planos vão em mensagem separada e ficam no chat. Ignora o horário de silêncio. Só vale com midiaId.";

/** Apagar a mídia X segundos depois do envio (null = não apaga). */
export const apagarSchema = z.number().int().min(APAGAR_MIN_S).max(APAGAR_MAX_S).nullable();

const DESC_TEXTO_PLANOS = `Texto acima dos botões dos planos (HTML, aceita {nome}); vazio = "${TEXTO_PLANOS_PADRAO}"`;
const DESC_DESCONTO = "Desconto em % (0 = sem) nos planos que a etapa oferece: planos, botão de plano e mostrar_planos. Só vale em vencendo e vencido";
const DESC_SEGUNDOS = "0–59, somados ao atrasoMinutos (ex.: 90 s = 1 min + 30 s)";

/** Validação comum ao MCP (uma etapa ou lote) e ao editor do painel. */
export const stepInputSchema = z.object({
  gatilho: z.enum(GATILHOS),
  atrasoMinutos: z.number().int().min(0).max(MAX_ATRASO_MIN).default(0),
  atrasoSegundos: z.number().int().min(0).max(59).default(0).describe(DESC_SEGUNDOS),
  texto: z.string().max(4000).default(""),
  midiaId: z.string().nullable().optional(),
  botoes: z.array(botaoSchema).max(8).default([]),
  planos: z.array(z.string().min(1)).max(20).default([]),
  textoPlanos: z.string().max(1000).default("").describe(DESC_TEXTO_PLANOS),
  descontoPct: z.number().int().min(0).max(MAX_DESCONTO).default(0).describe(DESC_DESCONTO),
  ordem: z.number().int().min(0).default(0),
  ativo: z.boolean().default(true),
  spoiler: z.boolean().default(false).describe(DESC_SPOILER),
  protegerConteudo: z.boolean().default(false).describe(DESC_PROTEGER),
  apagarAposSegundos: apagarSchema.default(null).describe(DESC_APAGAR),
});
export type StepInput = z.input<typeof stepInputSchema>;

/** Campos editáveis (para rascunho e atualização parcial). */
export const stepPatchSchema = z.object({
  gatilho: z.enum(GATILHOS).optional(),
  atrasoMinutos: z.number().int().min(0).max(MAX_ATRASO_MIN).optional(),
  atrasoSegundos: z.number().int().min(0).max(59).optional().describe(DESC_SEGUNDOS),
  texto: z.string().max(4000).optional(),
  midiaId: z.string().nullable().optional(),
  botoes: z.array(botaoSchema).max(8).optional(),
  planos: z.array(z.string().min(1)).max(20).optional(),
  textoPlanos: z.string().max(1000).optional().describe(DESC_TEXTO_PLANOS),
  descontoPct: z.number().int().min(0).max(MAX_DESCONTO).optional().describe(DESC_DESCONTO),
  audioUrl: z.string().url().nullable().optional(),
  ordem: z.number().int().min(0).optional(),
  ativo: z.boolean().optional(),
  spoiler: z.boolean().optional().describe(DESC_SPOILER),
  protegerConteudo: z.boolean().optional().describe(DESC_PROTEGER),
  apagarAposSegundos: apagarSchema.optional().describe(DESC_APAGAR),
});
export type StepPatch = z.infer<typeof stepPatchSchema>;

type StepRow = {
  id: string;
  botId: string;
  gatilho: string;
  atrasoMinutos: number;
  atrasoSegundos?: number;
  texto: string;
  midiaId: string | null;
  botoesJson: string;
  ordem: number;
  ativo: boolean;
  audioUrl?: string | null;
  planIdsJson?: string;
  textoPlanos?: string;
  descontoPct?: number;
  publicado?: boolean;
  rascunhoJson?: string | null;
  excluirAoPublicar?: boolean;
  abJson?: string | null;
  spoiler?: boolean;
  protegerConteudo?: boolean;
  apagarAposSegundos?: number | null;
};

/** Versão B de um teste A/B (texto, mídia e planos; botões e áudio são os da etapa). */
export type VersaoB = { texto: string; midiaId: string | null; planos: string[]; desde: string };

/** Sorteio fixo por lead: a mesma pessoa sempre cai na mesma versão (≈ metade em cada). */
export function varianteDoLead(stepId: string, telegramUserId: string): "A" | "B" {
  let h = 0x811c9dc5;
  for (const ch of `${stepId}:${telegramUserId}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return (h >>> 0) % 2 === 0 ? "A" : "B";
}

/** Conteúdo que este lead recebe: a etapa (A) ou a versão B do teste em andamento. */
export function conteudoParaLead<T extends { id: string; texto: string; midiaId: string | null; planIdsJson?: string; abJson?: string | null }>(
  step: T,
  telegramUserId: string,
): { step: T; variante: "A" | "B" | null } {
  const b = step.abJson ? parseJson<VersaoB | null>(step.abJson, null) : null;
  if (!b) return { step, variante: null };
  if (varianteDoLead(step.id, telegramUserId) === "A") return { step, variante: "A" };
  return { step: { ...step, texto: b.texto, midiaId: b.midiaId, planIdsJson: JSON.stringify(b.planos || []) }, variante: "B" };
}

const parseJson = <T,>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** Visão para o MCP: só metadados (sem URL de áudio). */
export function stepView(s: StepRow) {
  return {
    id: s.id,
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    atrasoSegundos: s.atrasoSegundos ?? 0,
    texto: s.texto,
    midiaId: s.midiaId,
    botoes: parseJson<unknown[]>(s.botoesJson, []),
    planos: parseJson<string[]>(s.planIdsJson, []),
    textoPlanos: s.textoPlanos ?? "",
    descontoPct: s.descontoPct ?? 0,
    temAudio: Boolean(s.audioUrl),
    spoiler: s.spoiler ?? false,
    protegerConteudo: s.protegerConteudo ?? false,
    apagarAposSegundos: s.apagarAposSegundos ?? null,
    ordem: s.ordem,
    ativo: s.ativo,
    publicado: s.publicado ?? true,
    ...(s.rascunhoJson ? { rascunhoPendente: true } : {}),
    ...(s.excluirAoPublicar ? { excluirAoPublicar: true } : {}),
    ...(s.abJson ? { testeAB: parseJson<VersaoB | null>(s.abJson, null) } : {}),
  };
}

/** Visão do editor: aplica o rascunho por cima da versão publicada. */
export function editorView(s: StepRow) {
  const draft = parseJson<StepPatch>(s.rascunhoJson, {});
  const base = {
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    atrasoSegundos: s.atrasoSegundos ?? 0,
    texto: s.texto,
    midiaId: s.midiaId,
    botoes: parseJson<Botao[]>(s.botoesJson, []),
    planos: parseJson<string[]>(s.planIdsJson, []),
    textoPlanos: s.textoPlanos ?? "",
    descontoPct: s.descontoPct ?? 0,
    audioUrl: s.audioUrl ?? null,
    ordem: s.ordem,
    ativo: s.ativo,
    spoiler: s.spoiler ?? false,
    protegerConteudo: s.protegerConteudo ?? false,
    apagarAposSegundos: s.apagarAposSegundos ?? null,
  };
  return {
    id: s.id,
    ...base,
    ...draft,
    publicado: s.publicado ?? true,
    alterado: Boolean(s.rascunhoJson),
    excluirAoPublicar: Boolean(s.excluirAoPublicar),
    testeAB: Boolean(s.abJson),
  };
}

/** Atraso total da etapa em ms. */
const atrasoMs = (s: { atrasoMinutos: number; atrasoSegundos?: number }) => (s.atrasoMinutos * 60 + (s.atrasoSegundos ?? 0)) * 1000;
/** Atraso com segundos (10 s, 1 min 30 s…): sai no horário exato, sem a regra de 1 por minuto. */
const ehRapida = (s: { atrasoSegundos?: number }) => Boolean(s.atrasoSegundos);

const byOrder = (a: StepRow, b: StepRow) => atrasoMs(a) - atrasoMs(b) || a.ordem - b.ordem;
const GATILHO_ORDER: Record<string, number> = Object.fromEntries(GATILHOS.map((g, i) => [g, i]));
const byGatilho = (a: StepRow, b: StepRow) => GATILHO_ORDER[a.gatilho] - GATILHO_ORDER[b.gatilho] || byOrder(a, b);

async function activeSteps(botId: string, gatilhos: Gatilho[]) {
  const rows = await prisma.flowStep.findMany({
    where: { botId, ativo: true, publicado: true, gatilho: { in: [...gatilhos] } },
  });
  return rows.sort(byOrder);
}

async function cancelPending(where: { botId: string; telegramUserId: string; gatilhos: Gatilho[]; membershipId?: string }) {
  const rows = await prisma.followUp.findMany({
    where: {
      botId: where.botId,
      telegramUserId: where.telegramUserId,
      type: FLOW_TYPE,
      status: "pending",
      ...(where.membershipId ? { payloadJson: { contains: where.membershipId } } : {}),
    },
    select: { id: true, payloadJson: true },
  });
  const ids = rows
    .filter((r) => where.gatilhos.includes(parseJson<{ gatilho?: Gatilho }>(r.payloadJson, {}).gatilho as Gatilho))
    .map((r) => r.id);
  if (ids.length) await prisma.followUp.updateMany({ where: { id: { in: ids } }, data: { status: "cancelled" } });
  return ids.length;
}

/**
 * Espaça os horários para nunca ficarem a menos de 1 min entre si nem de horários já ocupados
 * (outras etapas pendentes do mesmo lead). Mantém a ordem relativa. Função pura.
 */
export function spaceRunAts(times: number[], taken: number[] = [], gap = MIN_GAP_MS, gaps?: number[]) {
  const used = taken.map((t) => ({ t, g: gap }));
  const order = times.map((t, i) => ({ t, i })).sort((a, b) => a.t - b.t || a.i - b.i);
  const out = new Array<number>(times.length);
  for (const { t, i } of order) {
    const g = gaps?.[i] ?? gap;
    let at = t;
    for (;;) {
      // com etapa rápida no par, vale a distância curta
      const dist = (o: number) => (Math.min(g, o) <= GAP_RAPIDO_MS ? GAP_RAPIDO_MS : Math.max(g, o));
      const clash = used.find((u) => Math.abs(u.t - at) < dist(u.g));
      if (clash === undefined) break;
      at = clash.t + dist(clash.g);
    }
    used.push({ t: at, g });
    out[i] = at;
  }
  return out;
}

async function quietCfg(botId: string): Promise<QuietCfg | null> {
  const b = await prisma.bot.findUnique({
    where: { id: botId },
    select: { quietEnabled: true, quietStart: true, quietEnd: true, quietGraceHours: true },
  });
  return b && typeof b.quietEnabled === "boolean" ? b : null;
}

/** O silêncio não segura o "start": a pessoa acabou de chamar o bot e está esperando a resposta. */
const respeitaSilencio = (gatilho?: string) => gatilho !== "start";

/**
 * O silêncio segura esta etapa? Com carência no bot, sem_compra/apos_start só são seguradas quando o horário delas
 * é X horas ou mais depois do /start. O atraso dessas etapas é contado do /start, então basta olhar para ele.
 */
function silencioSegura(s: { atrasoMinutos: number; atrasoSegundos?: number }, gatilho: string | undefined, cfg: QuietCfg | null) {
  if (!respeitaSilencio(gatilho)) return false;
  if (gatilho !== "sem_compra" && gatilho !== "apos_start") return true;
  return !(atrasoMs(s) < (cfg?.quietGraceHours ?? 0) * 3600_000);
}

async function takenTimes(botId: string, telegramUserId: string) {
  const rows = await prisma.followUp.findMany({
    where: { botId, telegramUserId, type: FLOW_TYPE, status: "pending" },
    select: { runAt: true },
  });
  return (rows || []).map((r) => r.runAt.getTime());
}

async function schedule(
  botId: string,
  telegramUserId: string,
  steps: StepRow[],
  base: Date,
  extra: Record<string, unknown> = {},
  sign = 1,
  alsoTaken: number[] = [],
) {
  if (!steps.length) return 0;
  const raw = steps.map((s) => base.getTime() + sign * atrasoMs(s));
  const cfg = await quietCfg(botId);
  const comSilencio = steps.flatMap((s, i) => (silencioSegura(s, s.gatilho, cfg) ? [i] : []));
  const deslocados = shiftQuiet(comSilencio.map((i) => raw[i]), cfg);
  const ajustados = raw.map((at) => ({ at, quiet: false }));
  comSilencio.forEach((i, k) => (ajustados[i] = deslocados[k]));
  // etapa com prazo (antes do vencimento) que o silêncio jogaria para depois dele: não sai
  const perdeuPrazo = (at: number, quiet: boolean) => sign < 0 && quiet && at >= base.getTime();
  const puladas = steps.filter((_, i) => perdeuPrazo(ajustados[i].at, ajustados[i].quiet));
  if (puladas.length) {
    await prisma.followUp.createMany({
      data: puladas.map((s) => ({
        botId,
        telegramUserId,
        type: FLOW_TYPE,
        runAt: base,
        ...dadosPulado(JSON.stringify({ stepId: s.id, gatilho: s.gatilho, ...extra }), "silencio_vencida"),
      })),
    });
  }
  const shifted = ajustados.filter((x) => !perdeuPrazo(x.at, x.quiet));
  steps = steps.filter((s) => !puladas.includes(s));
  if (!steps.length) return 0;
  const spaced = spaceRunAts(
    shifted.map((x) => x.at),
    [...(await takenTimes(botId, telegramUserId)), ...alsoTaken],
    MIN_GAP_MS,
    shifted.map((x, i) => (x.quiet ? QUIET_GAP_MS : ehRapida(steps[i]) ? GAP_RAPIDO_MS : MIN_GAP_MS)),
  );
  await prisma.followUp.createMany({
    data: steps.map((s, i) => ({
      botId,
      telegramUserId,
      type: FLOW_TYPE,
      runAt: new Date(spaced[i]),
      payloadJson: JSON.stringify({ stepId: s.id, gatilho: s.gatilho, ...(ehRapida(s) ? { rapida: true } : {}), ...extra }),
    })),
  });
  if (steps.some(ehRapida)) (await import("./flow-despacho")).despacharDepois({ botId, telegramUserId });
  return steps.length;
}

// ───────────────────────── Ganchos ─────────────────────────

/**
 * Chamado no /start. Reinicia a sequência do lead. Envia na hora só a PRIMEIRA etapa "start" com atraso 0
 * (as outras são agendadas, 1 por minuto). Retorna true se enviou (aí as boas-vindas padrão não vão).
 */
export async function onStartFlow(botId: string, chatId: number, opts: { sendImmediate?: boolean; semBoasVindas?: boolean } = {}) {
  // semBoasVindas: a pessoa já conversou no x1 e viu os planos; só a recuperação (apos_start/sem_compra) segue
  const steps = await activeSteps(botId, opts.semBoasVindas ? ["apos_start", "sem_compra"] : ["start", "apos_start", "sem_compra"]);
  if (!steps.length) return false;
  const userId = String(chatId);
  await cancelPending({ botId, telegramUserId: userId, gatilhos: ["start", "apos_start", "sem_compra"] });

  const sendNow = opts.sendImmediate !== false;
  const first = sendNow ? steps.find((s) => s.gatilho === "start" && atrasoMs(s) === 0) : undefined;
  const later = steps.filter((s) => s !== first);
  await schedule(botId, userId, later, new Date(), {}, 1, first ? [Date.now()] : []);

  if (!first) return false;
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return false;
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  await sendStep(tg.api, botId, chatId, first);
  return true;
}

/** Compra encerra a recuperação de PIX do lead em todos os bots do funil. */
async function cancelarRecuperacao(botIds: string[], telegramUserId: string) {
  await prisma.followUp.updateMany({
    where: {
      botId: { in: botIds },
      telegramUserId,
      status: "pending",
      type: { in: ["pix_recovery", "pix_recovery_late", "pix_reminder", "downsell"] },
    },
    data: { status: "cancelled" },
  });
}

/** Chamado quando um pedido é pago: cancela "sem_compra" e a recuperação de PIX, e agenda "apos_compra". */
export async function onPaidFlow(botId: string, telegramUserId: string) {
  const cancelled = await cancelPending({ botId, telegramUserId, gatilhos: ["sem_compra", "x1"] });
  let cancelledFunnel = 0;
  const irmaos = await funnelSiblings(botId);
  await cancelarRecuperacao([botId, ...irmaos], telegramUserId);
  for (const other of irmaos) {
    cancelledFunnel += await cancelPending({ botId: other, telegramUserId, gatilhos: ["apos_start", "sem_compra", "x1"] });
  }
  const steps = await activeSteps(botId, ["apos_compra"]);
  const scheduled = await schedule(botId, telegramUserId, steps, new Date());
  return { cancelled, cancelledFunnel, scheduled };
}

/** Conversa do x1 que dispara as etapas: conta conectada (Telegram Business) e a pessoa que escreveu. */
export type X1Ctx = {
  /** business_connection_id da conta */
  conexao: string;
  /** @ do bot (sem arroba): links t.me para ele ganham o código desta conversa */
  botUsername: string;
  /** código do /start no bot: c_<clique> (atribui a venda ao anúncio) ou "x1" */
  payload: string;
};

/**
 * 1ª mensagem de alguém no x1 (conta conectada ao bot): agenda as etapas "x1" do bot e manda na hora a
 * primeira com atraso 0. As mensagens saem pela conta da pessoa (Telegram Business).
 */
export async function onX1Flow(botId: string, telegramUserId: string, ctx: X1Ctx) {
  const steps = await activeSteps(botId, ["x1"]);
  if (!steps.length) return { agendadas: 0, enviadaNaHora: false };
  await cancelPending({ botId, telegramUserId, gatilhos: ["x1"] });
  const first = steps.find((s) => atrasoMs(s) === 0);
  const later = steps.filter((s) => s !== first);
  await schedule(botId, telegramUserId, later, new Date(), { x1: ctx }, 1, first ? [Date.now()] : []);
  if (!first) return { agendadas: later.length, enviadaNaHora: false };
  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return { agendadas: later.length, enviadaNaHora: false };
  const { createTelegramClient } = await import("./telegram");
  await sendStep(createTelegramClient(bot.tokenEnc).api, botId, Number(telegramUserId), first, { x1: ctx });
  return { agendadas: later.length, enviadaNaHora: true };
}

/** O dono da conta respondeu à mão no x1: o bot para de mandar as etapas para essa pessoa. */
export async function stopX1Flow(botId: string, telegramUserId: string) {
  return cancelPending({ botId, telegramUserId, gatilhos: ["x1"] });
}

/** Links t.me para o bot do x1 passam a abrir o bot com o código da conversa (`?start=<payload>`). */
export function tagX1Links(texto: string, botUsername: string, payload: string) {
  const u = botUsername.replace(/^@/, "").trim();
  if (!u) return texto;
  const esc = u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return texto.replace(new RegExp(`(https?://t\\.me/${esc})(\\?start=[A-Za-z0-9_-]*)?(?=["'&\\s<]|$)`, "gi"), `$1?start=${payload}`);
}

/** Outros bots do mesmo funil (vazio se o bot não está em funil). */
export async function funnelSiblings(botId: string) {
  const b = await prisma.bot.findUnique({ where: { id: botId }, select: { funnelId: true } });
  if (!b?.funnelId) return [];
  const rows = await prisma.bot.findMany({ where: { funnelId: b.funnelId, id: { not: botId } }, select: { id: true } });
  return (rows || []).map((r) => r.id);
}

/** Tira da fila os avisos "vencendo" e "vencido" de um acesso. */
export async function cancelMembershipFlow(m: { id: string; botId: string; telegramUserId: string }) {
  return cancelPending({
    botId: m.botId,
    telegramUserId: m.telegramUserId,
    gatilhos: ["vencendo", "vencido"],
    membershipId: m.id,
  });
}

/** Chamado quando um acesso é criado/renovado: (re)agenda "vencendo" e "vencido". */
export async function onMembershipFlow(m: { id: string; botId: string; telegramUserId: string; expiresAt: Date }) {
  await cancelMembershipFlow(m);
  const steps = await activeSteps(m.botId, ["vencendo", "vencido"]);
  const extra = { membershipId: m.id, expiresAt: m.expiresAt.toISOString() };
  const now = Date.now();
  const vencendo = steps.filter(
    (s) => s.gatilho === "vencendo" && m.expiresAt.getTime() - atrasoMs(s) > now,
  );
  const vencido = steps.filter((s) => s.gatilho === "vencido");
  await schedule(m.botId, m.telegramUserId, vencendo, m.expiresAt, extra, -1);
  await schedule(m.botId, m.telegramUserId, vencido, m.expiresAt, extra, 1);
}

// ───────────────────────── Envio ─────────────────────────

/** Link que abre o bot com o código da conversa do x1. */
const x1BotLink = (x1: X1Ctx) => `https://t.me/${x1.botUsername.replace(/^@/, "")}?start=${x1.payload}`;

/**
 * Botões da etapa. No x1 a conversa é da conta pessoal: botão de plano/planos não pode gerar o PIX ali,
 * então vira link para o bot (que mostra os planos e gera o PIX).
 */
export async function montarTeclado(botId: string, botoes: Botao[], x1?: X1Ctx, desconto = 0) {
  const ids = botoes.flatMap((b) => (b.tipo === "plano" ? [b.planId] : []));
  const planos = ids.length
    ? await prisma.plan.findMany({ where: { id: { in: ids }, botId }, select: { id: true, name: true, priceCents: true, isActive: true } })
    : [];
  const precos = planos.map((p) => ({ ...p, priceCents: comDesconto(p.priceCents, desconto) }));
  const kb = new InlineKeyboard();
  let n = 0;
  for (const b of botoes) {
    // plano pausado não é oferecido
    if (b.tipo === "plano" && planos.find((p) => p.id === b.planId)?.isActive === false) continue;
    const texto = rotuloBotao(b, precos);
    n += 1;
    if (b.tipo === "url") kb.url(texto, x1 ? tagX1Links(b.url, x1.botUsername, x1.payload) : b.url).row();
    else if (x1) kb.url(texto, x1BotLink(x1)).row();
    else if (b.tipo === "mostrar_planos") kb.text(texto, desconto ? `show_plans:${desconto}` : "show_plans").row();
    else if (b.tipo === "etapa") kb.text(texto, `step:${b.stepId || "next"}`).row();
    else kb.text(texto, `buy:${b.planId}:${desconto}`).row();
  }
  return n ? kb : undefined;
}

/** Duas batidas no mesmo botão não podem mandar duas etapas. */
const TOQUE_DUPLO_MS = 5_000;

/**
 * Botão "Ir para etapa": manda na hora a etapa escolhida ou a próxima pendente da sequência do /start e tira
 * essa etapa da fila. "nada" = não há etapa para mandar (quem chama mostra os planos).
 */
export async function enviarEtapaPorBotao(botId: string, chatId: number, stepId: string | null): Promise<"enviada" | "repetida" | "nada"> {
  const telegramUserId = String(chatId);
  const doLead = { botId, telegramUserId, type: FLOW_TYPE };
  const recente = await prisma.followUp.count({
    where: { ...doLead, status: "sent", updatedAt: { gt: new Date(Date.now() - TOQUE_DUPLO_MS) } },
  });
  if (recente) return "repetida";

  const pendentes = (
    await prisma.followUp.findMany({
      where: { ...doLead, status: "pending" },
      orderBy: { runAt: "asc" },
      select: { id: true, payloadJson: true },
    })
  ).map((f) => ({ id: f.id, ...parseJson<{ stepId?: string; gatilho?: string }>(f.payloadJson, {}) }));
  const enviavel = async (id: string) => {
    const s = await prisma.flowStep.findUnique({ where: { id } });
    return s && s.botId === botId && s.ativo && s.publicado && !s.excluirAoPublicar ? s : null;
  };
  // só um processo fica com o envio (o cron também lê esta fila)
  const pegar = async (id: string) =>
    (await prisma.followUp.updateMany({ where: { id, status: "pending" }, data: { status: "sent" } })).count > 0;

  let step: StepRow | null = null;
  let job: string | null = null;
  if (stepId) {
    step = await enviavel(stepId);
    if (!step) return "nada";
    for (const p of pendentes.filter((x) => x.stepId === stepId)) if (await pegar(p.id)) job = p.id;
  } else {
    for (const p of pendentes) {
      if (!p.stepId || !["start", "apos_start", "sem_compra"].includes(p.gatilho ?? "")) continue;
      const s = await enviavel(p.stepId);
      if (s && (await pegar(p.id))) {
        step = s;
        job = p.id;
        break;
      }
    }
    if (!step) return "nada";
  }

  const bot = await prisma.bot.findUnique({ where: { id: botId } });
  if (!bot) return "nada";
  // registra o envio: segura o toque duplo e mantém 1 min até a próxima etapa automática
  const avulso = job
    ? null
    : await prisma.followUp.create({
        data: { ...doLead, status: "sent", runAt: new Date(), payloadJson: JSON.stringify({ stepId: step.id, gatilho: step.gatilho, botao: true }) },
      });
  try {
    const { createTelegramClient } = await import("./telegram");
    await sendStep(createTelegramClient(bot.tokenEnc).api, botId, chatId, step);
    return "enviada";
  } catch (e) {
    console.error("[flow_steps] botão de etapa", step.id, e instanceof Error ? e.message : "erro");
    if (job) await prisma.followUp.update({ where: { id: job }, data: { status: "pending", runAt: new Date(Date.now() + 60_000) } });
    else if (avulso) await prisma.followUp.update({ where: { id: avulso.id }, data: { status: "failed" } });
    return "nada";
  }
}

/** Marca o lead como bloqueado e cancela TODOS os envios pendentes dele neste bot (todos os gatilhos). */
export async function markBlocked(botId: string, telegramUserId: string) {
  const changed = await prisma.lead.updateMany({
    where: { botId, telegramUserId, status: { not: "blocked" } },
    data: { status: "blocked" },
  });
  if (changed?.count) await registrarEvento({ tipo: "bloqueou_bot", botId, telegramUserId });
  await prisma.followUp.updateMany({
    where: { botId, telegramUserId, status: "pending" },
    data: { status: "cancelled" },
  });
}

async function sendProducts(api: Api, botId: string, chatId: number, planIds: string[], texto: string, x1?: X1Ctx, desconto = 0) {
  const plans = await prisma.plan.findMany({ where: { id: { in: planIds }, botId, isActive: true } });
  if (!plans.length) return;
  const { formatBRL } = await import("./amplopay");
  const ordered = planIds.map((id) => plans.find((p) => p.id === id)).filter(Boolean) as typeof plans;
  const kb = new InlineKeyboard();
  for (const p of ordered) {
    const rotulo = `${p.name} — ${formatBRL(comDesconto(p.priceCents, desconto))}`;
    if (x1) kb.url(rotulo, x1BotLink(x1)).row();
    else kb.text(rotulo, `buy:${p.id}:${desconto}`).row();
  }
  await throttleSend(chatId);
  const opts = { reply_markup: kb, ...(x1 ? { business_connection_id: x1.conexao } : {}) };
  try {
    await api.sendMessage(chatId, texto, { ...opts, parse_mode: "HTML" });
  } catch (e) {
    // formatação inválida não pode deixar a pessoa sem os botões de compra
    if (!erroDeHtml(e)) throw e;
    await api.sendMessage(chatId, texto.replace(/<\/?(b|i|u|s|tg-spoiler)>/g, ""), opts);
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const VAR_RE = /\{(nome|plano|valor)\}/g;

/** Substitui {nome}, {plano} e {valor} (valores escapados para HTML). Função pura. */
export function fillVars(text: string, vars: { nome?: string | null; plano?: string | null; valor?: string | null }) {
  return text.replace(VAR_RE, (_, k: "nome" | "plano" | "valor") => {
    const v = (vars[k] || "").trim();
    return escapeHtml(k === "nome" ? v || "amor" : v);
  });
}

/**
 * Valores das variáveis para um lead: nome = first_name; plano/valor = do acesso (vencendo/vencido),
 * senão do último pedido pago, senão do último PIX gerado. Sem nada, ficam vazios.
 */
async function varsFor(botId: string, telegramUserId: string, ctx: { membershipId?: string } = {}) {
  const lead = await prisma.lead.findFirst({ where: { botId, telegramUserId }, select: { firstName: true } });
  let plano = "";
  let valor = "";
  const { formatBRL } = await import("./amplopay");
  if (ctx.membershipId) {
    const m = await prisma.membership.findUnique({ where: { id: ctx.membershipId }, include: { plan: true } });
    if (m?.plan) {
      plano = m.plan.name;
      valor = formatBRL(m.plan.priceCents);
    }
  }
  if (!plano) {
    const order =
      (await prisma.order.findFirst({ where: { botId, telegramUserId, status: "paid" }, orderBy: { paidAt: "desc" }, include: { plan: true } })) ||
      (await prisma.order.findFirst({ where: { botId, telegramUserId }, orderBy: { createdAt: "desc" }, include: { plan: true } }));
    if (order) {
      plano = order.plan?.name || "";
      valor = formatBRL(order.amountCents);
    }
  }
  return { nome: lead?.firstName || "", plano, valor };
}

/** Envia uma etapa (mídia/texto, áudio, produtos) respeitando 1 msg/s. Retorna false se o usuário bloqueou o bot. */
export async function sendStep(
  api: Api,
  botId: string,
  chatId: number,
  etapa: StepRow,
  ctx: { membershipId?: string; teste?: boolean; x1?: X1Ctx } = {},
) {
  const x1 = ctx.x1;
  const biz = x1 ? { business_connection_id: x1.conexao } : {};
  // teste A/B: metade dos leads recebe a versão B (o evento guarda qual foi)
  const { step, variante } = conteudoParaLead(etapa, String(chatId));
  const evento = (tipo: "flow_enviado" | "flow_falhou", meta: Record<string, unknown> = {}) =>
    ctx.teste
      ? Promise.resolve()
      : registrarEvento({
          tipo,
          botId,
          telegramUserId: String(chatId),
          stepId: step.id,
          meta: { gatilho: step.gatilho, ...(variante ? { variante } : {}), ...(x1 ? { x1: true } : {}), ...meta },
        });
  const botoes = z.array(botaoSchema).safeParse(parseJson<unknown[]>(step.botoesJson, []));
  const desconto = x1 ? 0 : descontoDaEtapa(step);
  const reply_markup = await montarTeclado(botId, botoes.success ? botoes.data : [], x1, desconto);
  try {
    const montar = async (t: string) => {
      const comVars = t.search(VAR_RE) >= 0 ? fillVars(t, await varsFor(botId, String(chatId), ctx)) : t;
      return x1 ? tagX1Links(comVars, x1.botUsername, x1.payload) : comVars;
    };
    const texto = await montar(step.texto);
    await throttleSend(chatId);
    if (step.midiaId) {
      const { resolveLibraryMedia } = await import("./media/library");
      const { sendLibraryMedia } = await import("./media/send");
      const items = await resolveLibraryMedia(botId, [step.midiaId]);
      // no x1 a mídia sai pela conta pessoal: apagar depois não se aplica
      const apagar = x1 ? null : (step.apagarAposSegundos ?? null);
      const mediaMessageIds: number[] = [];
      await sendLibraryMedia(api, chatId, items, {
        text: texto,
        replyMarkup: reply_markup,
        spoiler: Boolean(step.spoiler),
        proteger: Boolean(step.protegerConteudo),
        // com "apagar", os botões vão à parte para continuarem no chat
        botoesSeparados: Boolean(apagar),
        mediaMessageIds,
        businessConnectionId: x1?.conexao,
      });
      if (apagar) {
        const { agendarApagar } = await import("./pending-deletions");
        await agendarApagar({ botId, chatId, messageIds: mediaMessageIds, segundos: apagar, api });
      }
    } else if (texto) {
      await api.sendMessage(chatId, texto, { ...biz, parse_mode: "HTML", reply_markup });
    }
    if (step.audioUrl) {
      await throttleSend(chatId);
      // .ogg (Opus) sai como mensagem de voz (bolinha com a onda); o resto, como arquivo de áudio
      if (ehAudioDeVoz(step.audioUrl)) await api.sendVoice(chatId, step.audioUrl, biz);
      else await api.sendAudio(chatId, step.audioUrl, biz);
    }
    const planIds = parseJson<string[]>(step.planIdsJson, []);
    if (planIds.length) await sendProducts(api, botId, chatId, planIds, await montar(step.textoPlanos?.trim() || textoPlanosPadrao(desconto)), x1, desconto);
    await evento("flow_enviado");
    return true;
  } catch (e) {
    if (isBlockedError(e)) {
      await markBlocked(botId, String(chatId));
      await evento("flow_falhou", { motivo: "bloqueado" });
      return false;
    }
    await evento("flow_falhou", { motivo: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    throw e;
  }
}

/** Gatilhos que calam enquanto a recuperação de PIX fala. Fica de fora só apos_compra, que é de quem já pagou. */
const CALA_NA_RECUPERACAO: Gatilho[] = ["start", "apos_start", "sem_compra", "vencendo", "vencido", "x1"];

/**
 * Executa um FollowUp flow_v2. "sent" | "skipped" | "blocked" | "deferred" | "rescheduled" | motivo de pulo
 * (deferred = outra mensagem saiu para o mesmo lead há menos de 1 min: reagendar;
 *  rescheduled = horário de silêncio, o próprio job já foi reagendado;
 *  "recuperacao_pix" e "silencio_vencida" = a etapa perdeu a vez e não volta).
 */
export async function runFlowJob(job: { id: string; botId: string; telegramUserId: string; payloadJson: string; createdAt: Date; runAt?: Date }) {
  const payload = parseJson<{ stepId?: string; gatilho?: Gatilho; membershipId?: string; expiresAt?: string; teste?: boolean; rapida?: boolean; x1?: X1Ctx }>(
    job.payloadJson,
    {},
  );
  if (!payload.stepId) return "skipped" as const;
  const step = await prisma.flowStep.findUnique({ where: { id: payload.stepId } });
  if (!step || !step.ativo || !step.publicado) return "skipped" as const;

  if (!payload.teste && (payload.gatilho === "sem_compra" || payload.gatilho === "x1")) {
    const paid = await prisma.order.count({
      where: { botId: job.botId, telegramUserId: job.telegramUserId, status: "paid", paidAt: { gte: job.createdAt } },
    });
    if (paid) return "skipped" as const;
  }
  if (!payload.teste && (payload.gatilho === "sem_compra" || payload.gatilho === "apos_start" || payload.gatilho === "x1")) {
    // comprou em outro bot do mesmo funil depois de entrar neste
    const siblings = await funnelSiblings(job.botId);
    if (siblings.length) {
      const paidElsewhere = await prisma.order.count({
        where: { botId: { in: siblings }, telegramUserId: job.telegramUserId, status: "paid", paidAt: { gte: job.createdAt } },
      });
      if (paidElsewhere) return "skipped" as const;
    }
  }
  if (!payload.teste && payload.membershipId && (payload.gatilho === "vencendo" || payload.gatilho === "vencido")) {
    const m = await prisma.membership.findUnique({ where: { id: payload.membershipId } });
    // renovou (data mudou) ou foi removido: não manda
    if (!m || m.expiresAt.toISOString() !== payload.expiresAt) return "skipped" as const;
    if (payload.gatilho === "vencendo" && (m.status !== "active" || m.expiresAt.getTime() <= Date.now())) return "skipped" as const;
  }

  if (payload.gatilho === "x1") {
    // conta desconectada (ou trocou de conexão) depois do agendamento: não dá mais para escrever por ela
    if (!payload.x1?.conexao) return "skipped" as const;
    const conta = await prisma.x1Account.findFirst({
      where: { botId: job.botId, businessConnectionId: payload.x1.conexao },
      select: { id: true },
    });
    if (!conta) return "skipped" as const;
  } else {
    const lead = await prisma.lead.findFirst({
      where: { botId: job.botId, telegramUserId: job.telegramUserId },
      select: { status: true },
    });
    if (lead?.status === "blocked") return "skipped" as const;
  }

  // com PIX pendente ou recuperação em andamento, só ela fala: a etapa é pulada e a sequência segue na próxima
  if (!payload.teste && payload.gatilho && CALA_NA_RECUPERACAO.includes(payload.gatilho)) {
    if (await recuperacaoNaConversa(job, job.runAt)) return "recuperacao_pix" as const;
  }

  // horário de silêncio: reagenda para o fim dele (1 a cada 5 min por lead)
  if (!payload.teste && respeitaSilencio(payload.gatilho)) {
    const cfg = await quietCfg(job.botId);
    const end = silencioSegura(step, payload.gatilho, cfg) ? quietEndFor(Date.now(), cfg) : null;
    if (end !== null) {
      const queued = await prisma.followUp.count({
        where: {
          botId: job.botId,
          telegramUserId: job.telegramUserId,
          type: FLOW_TYPE,
          status: "pending",
          id: { not: job.id },
          runAt: { gte: new Date(end), lt: new Date(end + 3 * 3600_000) },
        },
      });
      const volta = end + queued * QUIET_GAP_MS;
      if (payload.gatilho === "vencendo" && payload.expiresAt && volta >= Date.parse(payload.expiresAt)) return "silencio_vencida" as const;
      await prisma.followUp.update({
        where: { id: job.id },
        data: { status: "pending", runAt: new Date(volta) },
      });
      return "rescheduled" as const;
    }
  }

  // nunca duas mensagens no mesmo minuto para o mesmo lead, venham de onde vierem
  if (await falouAgoraPouco({ ...job, type: FLOW_TYPE })) return "deferred" as const;

  const bot = await prisma.bot.findUnique({ where: { id: job.botId } });
  if (!bot || !bot.isActive) return "skipped" as const;
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  const ok = await sendStep(tg.api, job.botId, Number(job.telegramUserId), step, {
    membershipId: payload.membershipId,
    teste: payload.teste,
    ...(payload.gatilho === "x1" && payload.x1 ? { x1: payload.x1 } : {}),
  });
  return ok ? ("sent" as const) : ("blocked" as const);
}

// ───────────────────────── Consulta e edição (MCP + editor) ─────────────────────────

export async function listFlow(botId: string) {
  const rows = await prisma.flowStep.findMany({ where: { botId } });
  return rows.sort(byGatilho).map(stepView);
}

export async function listFlowForEditor(botId: string) {
  const rows = await prisma.flowStep.findMany({ where: { botId } });
  const steps = rows.sort(byGatilho).map(editorView);
  const pendentes = rows.filter((r) => !r.publicado || r.rascunhoJson || r.excluirAoPublicar).length;
  return { steps, rascunhosPendentes: pendentes };
}

/** Valida mídia, planos e botões contra o bot. Lança erro com o número da etapa. */
export async function validateRefs(botId: string, steps: { midiaId?: string | null; planos?: string[]; botoes?: Botao[] }[]) {
  const mediaIds = [...new Set(steps.map((s) => s.midiaId).filter((x): x is string => Boolean(x)))];
  if (mediaIds.length) {
    const { resolveLibraryMedia } = await import("./media/library");
    await resolveLibraryMedia(botId, mediaIds);
  }
  const planIds = [
    ...new Set(
      steps.flatMap((s) => [
        ...(s.planos || []),
        ...(s.botoes || []).filter((b) => b.tipo === "plano").map((b) => (b as { planId: string }).planId),
      ]),
    ),
  ];
  if (planIds.length) {
    const found = await prisma.plan.findMany({ where: { id: { in: planIds }, botId }, select: { id: true } });
    const ok = new Set(found.map((p) => p.id));
    const bad = planIds.filter((id) => !ok.has(id));
    if (bad.length) throw new Error(`Plano(s) que não são deste bot: ${bad.join(", ")}`);
  }
  const stepIds = [...new Set(steps.flatMap((s) => (s.botoes || []).flatMap((b) => (b.tipo === "etapa" && b.stepId ? [b.stepId] : []))))];
  if (stepIds.length) {
    const achadas = await prisma.flowStep.findMany({ where: { id: { in: stepIds }, botId }, select: { id: true } });
    if (achadas.length < stepIds.length) throw new Error("Um botão aponta para uma etapa que não existe mais: escolha outra");
  }
  steps.forEach((s, i) => {
    const t = s as { texto?: string; midiaId?: string | null; gatilho?: string; atrasoMinutos?: number };
    if (!t.texto && !t.midiaId && !(s.planos || []).length) {
      throw new Error(`Etapa ${i + 1}: precisa de texto, mídia ou produtos`);
    }
    if (t.gatilho === "x1" && (t.atrasoMinutos ?? 0) > X1_MAX_ATRASO_MIN) {
      throw new Error(`Etapa ${i + 1}: no x1 o atraso vai até ${X1_MAX_ATRASO_MIN / 60} h (o Telegram só deixa escrever até 24 h depois da última mensagem da pessoa)`);
    }
  });
}

function toData(s: z.infer<typeof stepInputSchema>) {
  return {
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    atrasoSegundos: s.atrasoSegundos ?? 0,
    texto: s.texto,
    midiaId: s.midiaId ?? null,
    botoesJson: JSON.stringify(s.botoes),
    planIdsJson: JSON.stringify(s.planos),
    textoPlanos: s.textoPlanos,
    descontoPct: s.descontoPct,
    ordem: s.ordem,
    ativo: s.ativo,
    spoiler: s.spoiler,
    protegerConteudo: s.protegerConteudo,
    apagarAposSegundos: s.apagarAposSegundos ?? null,
  };
}

/** Cria 1..200 etapas numa transação única. publicar=false cria como rascunho. */
export async function createSteps(botId: string, input: StepInput[], opts: { publicar?: boolean } = {}) {
  if (!input.length) throw new Error("Nenhuma etapa");
  if (input.length > 200) throw new Error("No máximo 200 etapas por chamada");
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } });
  if (!bot) throw new Error("Bot não encontrado");
  const parsed = input.map((s, i) => {
    const r = stepInputSchema.safeParse(s);
    if (!r.success) throw new Error(`Etapa ${i + 1} inválida: ${r.error.issues.map((x) => `${x.path.join(".")} ${x.message}`).join("; ")}`);
    return r.data;
  });
  await validateRefs(botId, parsed);
  const publicado = opts.publicar !== false;
  const now = new Date();
  const created = await prisma.$transaction(
    parsed.map((s) =>
      prisma.flowStep.create({
        data: { botId, ...toData(s), publicado, publicadoEm: publicado ? now : null },
      }),
    ),
  );
  return created.map(stepView);
}

/** Atualização direta (MCP): vale na hora para etapas publicadas. */
export async function updateStep(stepId: string, patch: StepPatch) {
  const cur = await prisma.flowStep.findUnique({ where: { id: stepId } });
  if (!cur) throw new Error("Etapa não encontrada");
  const p = lerPatch(patch);
  await validateRefs(cur.botId, [
    {
      midiaId: p.midiaId ?? cur.midiaId,
      planos: p.planos,
      botoes: p.botoes,
      ...{ texto: p.texto ?? cur.texto, gatilho: p.gatilho ?? cur.gatilho, atrasoMinutos: p.atrasoMinutos ?? cur.atrasoMinutos },
    },
  ]);
  const step = await prisma.flowStep.update({ where: { id: stepId }, data: patchToData(p) });
  return stepView(step);
}

/** Quem manda só atrasoMinutos quer o atraso inteiro: zera os segundos antigos. */
function lerPatch(patch: StepPatch): StepPatch {
  const p = stepPatchSchema.parse(patch);
  return p.atrasoMinutos !== undefined && p.atrasoSegundos === undefined ? { ...p, atrasoSegundos: 0 } : p;
}

function patchToData(p: StepPatch) {
  return {
    ...(p.gatilho !== undefined ? { gatilho: p.gatilho } : {}),
    ...(p.atrasoMinutos !== undefined ? { atrasoMinutos: p.atrasoMinutos } : {}),
    ...(p.atrasoSegundos !== undefined ? { atrasoSegundos: p.atrasoSegundos } : {}),
    ...(p.texto !== undefined ? { texto: p.texto } : {}),
    ...(p.midiaId !== undefined ? { midiaId: p.midiaId } : {}),
    ...(p.botoes !== undefined ? { botoesJson: JSON.stringify(p.botoes) } : {}),
    ...(p.planos !== undefined ? { planIdsJson: JSON.stringify(p.planos) } : {}),
    ...(p.textoPlanos !== undefined ? { textoPlanos: p.textoPlanos } : {}),
    ...(p.descontoPct !== undefined ? { descontoPct: p.descontoPct } : {}),
    ...(p.audioUrl !== undefined ? { audioUrl: p.audioUrl } : {}),
    ...(p.ordem !== undefined ? { ordem: p.ordem } : {}),
    ...(p.ativo !== undefined ? { ativo: p.ativo } : {}),
    ...(p.spoiler !== undefined ? { spoiler: p.spoiler } : {}),
    ...(p.protegerConteudo !== undefined ? { protegerConteudo: p.protegerConteudo } : {}),
    ...(p.apagarAposSegundos !== undefined ? { apagarAposSegundos: p.apagarAposSegundos } : {}),
  };
}

/** Edição pelo editor do painel: etapa publicada → guarda em rascunho; rascunho → altera direto. */
export async function saveDraftEdit(botId: string, stepId: string, patch: StepPatch) {
  const cur = await prisma.flowStep.findFirst({ where: { id: stepId, botId } });
  if (!cur) throw new Error("Etapa não encontrada");
  const p = lerPatch(patch);
  const merged = { ...editorView(cur), ...p };
  await validateRefs(botId, [
    {
      midiaId: merged.midiaId,
      planos: merged.planos,
      botoes: merged.botoes,
      ...{ texto: merged.texto, gatilho: merged.gatilho, atrasoMinutos: merged.atrasoMinutos },
    },
  ]);
  if (!cur.publicado) {
    return editorView(await prisma.flowStep.update({ where: { id: stepId }, data: patchToData(p) }));
  }
  const draft = { ...parseJson<StepPatch>(cur.rascunhoJson, {}), ...p };
  return editorView(await prisma.flowStep.update({ where: { id: stepId }, data: { rascunhoJson: JSON.stringify(draft) } }));
}

/** Exclusão pelo editor: rascunho some na hora; publicada fica marcada até publicar. */
export async function deleteDraft(botId: string, stepId: string, desfazer = false) {
  const cur = await prisma.flowStep.findFirst({ where: { id: stepId, botId } });
  if (!cur) throw new Error("Etapa não encontrada");
  if (!cur.publicado) {
    await prisma.flowStep.delete({ where: { id: stepId } });
    return { removida: true };
  }
  await prisma.flowStep.update({ where: { id: stepId }, data: { excluirAoPublicar: !desfazer } });
  return { marcadaParaExcluir: !desfazer };
}

async function cancelStepJobs(botId: string, stepIds: string[]) {
  if (!stepIds.length) return 0;
  let total = 0;
  for (let i = 0; i < stepIds.length; i += 50) {
    const chunk = stepIds.slice(i, i + 50);
    const r = await prisma.followUp.updateMany({
      where: { botId, type: FLOW_TYPE, status: "pending", OR: chunk.map((id) => ({ payloadJson: { contains: `"stepId":"${id}"` } })) },
      data: { status: "cancelled" },
    });
    total += r.count;
  }
  return total;
}

/** Publica: aplica rascunhos, publica etapas novas e apaga as marcadas para exclusão. */
export async function publishFlow(botId: string) {
  const rows = await prisma.flowStep.findMany({ where: { botId } });
  const toDelete = rows.filter((r) => r.excluirAoPublicar).map((r) => r.id);
  const withDraft = rows.filter((r) => !r.excluirAoPublicar && r.rascunhoJson);
  const newOnes = rows.filter((r) => !r.excluirAoPublicar && !r.publicado);
  const now = new Date();
  await prisma.$transaction([
    ...withDraft.map((r) =>
      prisma.flowStep.update({
        where: { id: r.id },
        data: { ...patchToData(stepPatchSchema.parse(parseJson<StepPatch>(r.rascunhoJson, {}))), rascunhoJson: null },
      }),
    ),
    prisma.flowStep.updateMany({
      where: { botId, publicado: false, excluirAoPublicar: false },
      data: { publicado: true, publicadoEm: now },
    }),
    prisma.flowStep.deleteMany({ where: { id: { in: toDelete } } }),
  ]);
  const cancelados = await cancelStepJobs(botId, toDelete);
  return {
    publicadas: newOnes.length,
    alteradas: withDraft.length,
    excluidas: toDelete.length,
    enviosCancelados: cancelados,
    totalEtapas: rows.length - toDelete.length,
  };
}

/** Descarta o rascunho: apaga etapas não publicadas e desfaz alterações/exclusões pendentes. */
export async function discardDraft(botId: string) {
  const [del, upd] = await prisma.$transaction([
    prisma.flowStep.deleteMany({ where: { botId, publicado: false } }),
    prisma.flowStep.updateMany({
      where: { botId, OR: [{ rascunhoJson: { not: null } }, { excluirAoPublicar: true }] },
      data: { rascunhoJson: null, excluirAoPublicar: false },
    }),
  ]);
  return { removidas: del.count, restauradas: upd.count };
}

/** Exclui todas as etapas do bot (ou de um gatilho) e cancela os envios pendentes delas. */
export async function deleteBotFlow(input: { botId: string; gatilho?: Gatilho; confirmar: boolean }) {
  const rows = await prisma.flowStep.findMany({
    where: { botId: input.botId, ...(input.gatilho ? { gatilho: input.gatilho } : {}) },
    select: { id: true, gatilho: true },
  });
  const porGatilho: Record<string, number> = {};
  for (const r of rows) porGatilho[r.gatilho] = (porGatilho[r.gatilho] || 0) + 1;
  if (!input.confirmar) {
    return {
      preview: true,
      aviso: `Isso apaga ${rows.length} etapa(s)${input.gatilho ? ` do gatilho ${input.gatilho}` : ""} e cancela os envios pendentes delas. Chame de novo com confirmar: true.`,
      porGatilho,
    };
  }
  const ids = rows.map((r) => r.id);
  const cancelados = await cancelStepJobs(input.botId, ids);
  const del = await prisma.flowStep.deleteMany({ where: { id: { in: ids } } });
  return { excluidas: del.count, enviosCancelados: cancelados, porGatilho };
}

/**
 * testar_fluxo: sem confirmar → prévia; com confirmar → manda a 1ª etapa agora e agenda as demais
 * 1 por minuto (ignora os atrasos configurados, nunca 2 no mesmo minuto).
 */
export async function testFlow(input: { botId: string; telegramUserId: string; gatilho?: Gatilho; confirmar: boolean }) {
  const steps = (
    await prisma.flowStep.findMany({
      where: { botId: input.botId, ativo: true, publicado: true, ...(input.gatilho ? { gatilho: input.gatilho } : {}) },
    })
  ).sort(byGatilho);
  if (!steps.length) throw new Error("Nenhuma etapa ativa e publicada para testar");

  const preview = steps.map((s) => ({
    gatilho: s.gatilho,
    atrasoMinutos: s.atrasoMinutos,
    atrasoSegundos: s.atrasoSegundos ?? 0,
    texto: s.texto.slice(0, 200),
    temMidia: Boolean(s.midiaId),
  }));
  if (!input.confirmar) {
    return {
      preview: true,
      aviso: `Isso enviaria ${steps.length} mensagem(ns) para o Telegram ${input.telegramUserId}: a 1ª agora e as outras 1 por minuto. Chame de novo com confirmar: true.`,
      etapas: preview,
    };
  }

  const bot = await prisma.bot.findUnique({ where: { id: input.botId } });
  if (!bot) throw new Error("Bot não encontrado");
  const { createTelegramClient } = await import("./telegram");
  const tg = createTelegramClient(bot.tokenEnc);
  const [first, ...rest] = steps;
  const ok = await sendStep(tg.api, input.botId, Number(input.telegramUserId), first, { teste: true });
  if (!ok) return { enviadas: 0, erro: "O usuário bloqueou o bot (ou nunca deu /start nele)" };
  const now = Date.now();
  await prisma.followUp.createMany({
    data: rest.map((s, i) => ({
      botId: input.botId,
      telegramUserId: input.telegramUserId,
      type: FLOW_TYPE,
      runAt: new Date(now + (i + 1) * MIN_GAP_MS),
      payloadJson: JSON.stringify({ stepId: s.id, gatilho: s.gatilho, teste: true }),
    })),
  });
  return { enviadas: 1, agendadas: rest.length, total: steps.length, aviso: "As demais saem 1 por minuto (via cron, em até 5 min de atraso)." };
}

/** Quantas etapas cada bot tem (para o "N fluxos" do card). */
export async function stepCountsByBot() {
  const g = await prisma.flowStep.groupBy({ by: ["botId"], _count: true });
  return Object.fromEntries(g.map((x) => [x.botId, x._count]));
}
