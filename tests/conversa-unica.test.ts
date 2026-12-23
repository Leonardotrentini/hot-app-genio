/**
 * Regras "uma conversa por lead" (R1 a R9), com o motor de verdade rodando num banco em memória e relógio simulado.
 * Para ver as linhas do tempo: LINHA_DO_TEMPO=1 npx vitest run tests/conversa-unica.test.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bancoMemoria } from "./banco-memoria";

const { db, tab, limpar } = bancoMemoria();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next/server", async (o) => ({ ...(await o<object>()), after: (f: () => Promise<unknown>) => void f() }));
type Botao = { text: string; callback_data?: string };
const saidas: { min: number; chat: number; bot: string; texto: string; botoes: string[] }[] = [];
let bloqueado = false;
const T0 = new Date("2026-12-21T15:00:00Z").getTime(); // 12:00 em São Paulo
const minuto = () => (Date.now() - T0) / 60_000;
vi.mock("@/lib/telegram", async (o) => ({
  ...(await o<object>()),
  kickMember: async () => undefined,
  createChannelInvite: async () => ({ invite_link: "https://t.me/+x" }),
  createTelegramClient: (tokenEnc: string) => ({
    api: {
      unbanChatMember: async () => true,
      sendMessage: async (chat: number, texto: string, opts?: { reply_markup?: { inline_keyboard: Botao[][] } }) => {
        if (bloqueado) throw Object.assign(new Error("Forbidden"), { error_code: 403 });
        const botoes = (opts?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data ?? b.text);
        saidas.push({ min: minuto(), chat, bot: tokenEnc, texto, botoes });
        return { message_id: saidas.length };
      },
    },
  }),
}));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
vi.mock("@/lib/events", () => ({ registrarEvento: vi.fn(), registrarPixPago: vi.fn(), registrarReacoes: vi.fn(), registrarStart: vi.fn(), atribuicao: async () => ({}) }));
vi.mock("@/lib/tracking", () => ({ dispararConversao: vi.fn() }));
// o limitador guarda horários entre os testes, e aqui o relógio volta ao começo em cada um
vi.mock("@/lib/tg-throttle", async (o) => ({ ...(await o<object>()), throttleSend: async () => undefined }));
let cobrancas = 0;
vi.mock("@/lib/amplopay", async (o) => ({
  ...(await o<object>()),
  createPixCharge: async (i: { amountCents: number }) => ({ id: `mock_${(cobrancas += 1)}`, identifier: "", amountCents: i.amountCents, copyPaste: "000201", mock: true, expiresAt: new Date(Date.now() + 30 * 60_000) }),
}));

const { onStartFlow, onMembershipFlow, markBlocked, enviarEtapaPorBotao } = await import("@/lib/flow-steps");
const { despacharEtapas, JANELA_CRON_MS } = await import("@/lib/flow-despacho");
const { processDueFollowUps, processFollowUp } = await import("@/lib/followups");
const { createAndSendPix, expirePendingOrdersAndDownsell, markOrderPaid } = await import("@/lib/funnel");
const { grantMembership, moveMembership, expireDueMemberships } = await import("@/lib/memberships");
const { recoveryStepSchema } = await import("@/lib/pix-recovery");

const H = 60;
const D = 24 * H;
const LEAD = 77;
const U = String(LEAD);
const ESPIADINHA = "espiadinha";
const TODINHA = "todinha";

// ── Configuração do @Tamires_gomess_x1_bot (gatilhos, atrasos, planos e descontos; o texto vira o nome da etapa) ──
const SEM_COMPRA = [4, 12, 30, 60, 2 * H, 5 * H, 10 * H, 20 * H, 30 * H, 44 * H, 60 * H, 4 * D, 6 * D, 9 * D, 13 * D, 18 * D, 25 * D, 30 * D];
const nome = (min: number) => (min < 60 ? `${min} min` : min <= 60 * H && min !== 2 * D ? `${min / H} h` : `${min / D} dias`);
const etapa = (gatilho: string, atrasoMinutos: number, o: object = {}) => ({
  id: `${gatilho}-${atrasoMinutos}`, botId: "b1", gatilho, atrasoMinutos, atrasoSegundos: 0, texto: `${gatilho} ${nome(atrasoMinutos)}`, midiaId: null, audioUrl: null,
  botoesJson: "[]", planIdsJson: JSON.stringify([ESPIADINHA, TODINHA]), textoPlanos: "Planos", descontoPct: 0, ordem: 0, ativo: true, publicado: true, excluirAoPublicar: false, ...o,
});
const rec = (when: string, delayMinutes: number, discountPct: number | null = null) => ({
  id: `${when}${delayMinutes}`, when, delayMinutes, text: `${when === "after_pix" ? "PIX +" : "venceu +"}${delayMinutes} min`, pixButtons: when === "after_pix", showPlans: when !== "after_pix", discountPct,
});
const RECUPERACAO = [rec("after_pix", 2), rec("after_pix", 8), rec("after_pix", 20), rec("after_expiry", 0, 10), rec("after_expiry", 60, 15), rec("after_expiry", 1440, 20)];

function montar(o: { quiet?: boolean; recuperacao?: boolean } = {}) {
  const quiet = { quietEnabled: Boolean(o.quiet), quietStart: "00:00", quietEnd: "08:00" };
  for (const id of ["b1", "b2"]) tab("bot").push({ id, name: id, tokenEnc: id, isActive: true, funnelId: "f", ...quiet });
  tab("channel").push({ id: "vip", botId: "b1", chatId: "-1", title: "VIP" }, { id: "novo", botId: "b1", chatId: "-2", title: "Novo" });
  for (const [id, priceCents, durationDays] of [[ESPIADINHA, 1250, 3], [TODINHA, 1990, 30]] as const) {
    tab("plan").push({ id, name: id, botId: "b1", priceCents, durationDays, isActive: true, channelId: "vip", extraChannelIdsJson: "[]", deliveryType: "channel", bonusJson: "[]" });
  }
  tab("pixSettings").push({ id: "default", humanizedMode: true, instructionMessage: "PIX gerado", copyLabel: "", disableQr: true, expireMessage: "vence", verifyButton: "v", copyButton: "c" });
  tab("lead").push({ id: "l1", botId: "b1", telegramUserId: U, status: "active", firstName: "Ana" });
  tab("automation").push({ id: "a", botId: "b1", triggerType: "pix_unpaid", isActive: o.recuperacao !== false, graphJson: JSON.stringify({ steps: RECUPERACAO }) });
  tab("flowStep").push(
    etapa("start", 0, { atrasoSegundos: 10, texto: "start 10 s", planIdsJson: "[]" }),
    etapa("start", 0, { id: "start-50", atrasoSegundos: 50, texto: "start 50 s" }),
    ...SEM_COMPRA.map((m) => etapa("sem_compra", m)),
    etapa("vencendo", D), etapa("vencendo", 3 * H),
    ...[H, D, 3 * D].map((m) => etapa("vencido", m, { descontoPct: 25 })), etapa("vencido", 7 * D),
  );
}

// ── Relógio: os crons de 1 e de 5 minutos, como na Vercel ──
let tique = 0;
const venceAte = (t: number) =>
  tab("followUp").some((f) => f.status === "pending" && (f.runAt as Date).getTime() <= t) ||
  tab("order").some((x) => x.status === "pending" && (x.expiresAt as Date).getTime() <= t) ||
  tab("membership").some((x) => x.status === "active" && (x.expiresAt as Date).getTime() <= t);
async function cron() {
  const cinco = tique % 5 === 0;
  const p = Promise.all([
    despacharEtapas({ janelaMs: JANELA_CRON_MS }),
    processDueFollowUps(undefined, { semFluxo: true }),
    cinco ? expirePendingOrdersAndDownsell().then(() => Promise.all([expireDueMemberships(), processDueFollowUps()])) : null,
  ]);
  await vi.advanceTimersByTimeAsync(60_000);
  await p;
}
/** Roda até o minuto pedido, pulando os minutos sem nada para fazer. */
async function ate(min: number) {
  for (; tique < min; tique += 1) {
    if (venceAte(T0 + tique * 60_000 + 5 * 60_000)) await cron();
    else vi.setSystemTime(T0 + (tique + 1) * 60_000);
  }
}
const comEspera = async <T,>(p: Promise<T>) => (await vi.advanceTimersByTimeAsync(0), p);
const gerarPix = (planId: string, discountPct?: number) => comEspera(createAndSendPix({ botId: "b1", planId, chatId: LEAD, discountPct, type: discountPct ? "downsell" : "principal" }));

const AUTOMATICA = /^(start|sem_compra|vencendo|vencido|PIX \+|venceu \+)/;
/** Mensagens automáticas: [minuto, etapa, descontos oferecidos]. */
function enviadas() {
  const r: { min: number; etapa: string; desconto: number | null }[] = [];
  for (const s of saidas) {
    const pct = s.botoes.filter((b) => b.startsWith("buy:")).map((b) => Number(b.split(":")[2]));
    if (AUTOMATICA.test(s.texto)) r.push({ min: s.min, etapa: s.texto.split("\n")[0], desconto: pct[0] ?? null });
    else if (pct.length && r.length) r[r.length - 1].desconto = pct[0];
  }
  return r;
}
const nomes = () => enviadas().map((e) => e.etapa);
const gravadas = (status: string) => tab("followUp").filter((f) => f.status === status).map((f) => {
  const p = JSON.parse(f.payloadJson as string);
  const s = tab("flowStep").find((x) => x.id === p.stepId);
  return { runAt: f.runAt as Date, etapa: (s?.texto ?? p.step?.text) as string, motivo: p.motivo as string | undefined, orderId: f.orderId };
});
const puladas = () => gravadas("skipped");
function semRajada() {
  const e = enviadas();
  for (let i = 1; i < e.length; i += 1) {
    if (e[i].etapa.startsWith("start")) continue; // 10 s e 50 s: ritmo configurado na própria sequência
    expect(e[i].min - e[i - 1].min, `${e[i - 1].etapa} → ${e[i].etapa}`).toBeGreaterThanOrEqual(0.99);
  }
}
function imprimir(titulo: string) {
  if (!process.env.LINHA_DO_TEMPO) return;
  const min = (m: number) => `${m.toFixed(1).padStart(8)} min (${(m / D).toFixed(2)} d)`;
  const linhas = [
    ...enviadas().map((e) => ({ t: e.min, s: `ENVIADA ${e.etapa}${e.desconto ? ` [${e.desconto}%]` : ""}` })),
    ...puladas().map((p) => ({ t: (p.runAt.getTime() - T0) / 60_000, s: `pulada  ${p.etapa} (${p.motivo})` })),
    ...gravadas("cancelled").map((p) => ({ t: (p.runAt.getTime() - T0) / 60_000, s: `cancelada ${p.etapa}` })),
  ].sort((a, b) => a.t - b.t);
  process.stdout.write(`\n== ${titulo}\n${linhas.map((l) => `${min(l.t)}  ${l.s}`).join("\n")}\n`);
}

beforeEach(() => {
  limpar();
  saidas.length = 0;
  tique = 0;
  bloqueado = false;
  vi.useFakeTimers({ now: T0 });
});
afterEach(() => vi.useRealTimers());

describe("regras", () => {
  it("R1: com PIX pendente ou recuperação em andamento, só a recuperação fala", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    await ate(2 + 30 + 1440 + 5);
    expect(nomes()).toEqual(["start 10 s", "start 50 s", "PIX +2 min", "PIX +8 min", "PIX +20 min", "venceu +0 min", "venceu +60 min", "venceu +1440 min"]);
  });

  it("R1: avisos de acesso também calam durante a recuperação", async () => {
    montar();
    await onMembershipFlow({ id: "m1", botId: "b1", telegramUserId: U, expiresAt: new Date(T0 + D * 60_000 + 40 * 60_000) });
    tab("membership").push({ id: "m1", botId: "b1", telegramUserId: U, channelId: "vip", status: "active", expiresAt: new Date(T0 + D * 60_000 + 40 * 60_000) });
    await gerarPix(TODINHA);
    await ate(60);
    expect(nomes().some((x) => x.startsWith("vencendo"))).toBe(false);
    expect(puladas()).toMatchObject([{ etapa: "vencendo 24 h", motivo: "recuperacao_pix" }]);
  });

  it("R1: recuperação cancelada ou desligada devolve a conversa quando o PIX vence", async () => {
    montar({ recuperacao: false });
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    saidas.length = 0;
    await ate(65);
    expect(nomes()).toEqual(["sem_compra 1 h"]);
    expect(puladas().map((p) => p.etapa)).toEqual(["sem_compra 4 min", "sem_compra 12 min", "sem_compra 30 min"]);
  });

  it("R2: start, apos_start e sem_compra que vencem na recuperação são puladas, sem voltar para a fila", async () => {
    montar();
    tab("flowStep").push(etapa("apos_start", 6));
    await onStartFlow("b1", LEAD);
    await gerarPix(ESPIADINHA);
    const horarios = new Map(tab("followUp").map((f) => [f.id, (f.runAt as Date).getTime()]));
    await ate(40);
    expect(puladas().map((p) => p.etapa)).toEqual(["start 10 s", "start 50 s", "sem_compra 4 min", "apos_start 6 min", "sem_compra 12 min", "sem_compra 30 min"]);
    expect(new Set(puladas().map((p) => p.motivo))).toEqual(new Set(["recuperacao_pix"]));
    for (const f of tab("followUp").filter((x) => x.type === "flow_v2")) expect((f.runAt as Date).getTime()).toBe(horarios.get(f.id));
  });

  it("R3: terminou sem pagar, a sequência segue na próxima etapa, no horário original e sem rajada", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    await ate(44 * H + 5);
    const depois = enviadas().filter((e) => e.etapa.startsWith("sem_compra"));
    expect(depois.map((e) => [e.etapa, Math.round(e.min)])).toEqual([["sem_compra 30 h", 30 * H], ["sem_compra 44 h", 44 * H]]);
    semRajada();
  });

  it("R3: etapa que venceu junto com a última da recuperação não sai logo depois dela", async () => {
    montar();
    await gerarPix(ESPIADINHA);
    tab("followUp").push({ id: "junto", botId: "b1", telegramUserId: U, type: "flow_v2", status: "pending", runAt: new Date(T0 + 1470 * 60_000), createdAt: new Date(), updatedAt: new Date(), payloadJson: JSON.stringify({ stepId: "sem_compra-4", gatilho: "sem_compra" }) });
    await ate(1475);
    expect(nomes().at(-1)).toBe("venceu +1440 min");
    expect(puladas()).toMatchObject([{ etapa: "sem_compra 4 min", motivo: "recuperacao_pix" }]);
  });

  it("R4: PIX novo cancela a recuperação dos anteriores, antes e depois de vencer", async () => {
    montar();
    const um = await gerarPix(ESPIADINHA);
    await ate(5); // antes de vencer
    const dois = await gerarPix(TODINHA);
    await ate(50); // depois de vencer
    const tres = await gerarPix(ESPIADINHA, 10);
    expect(new Set(gravadas("pending").map((f) => f.orderId))).toEqual(new Set([tres!.id]));
    expect(gravadas("cancelled").filter((f) => f.orderId === um!.id)).toHaveLength(5);
    expect(gravadas("cancelled").filter((f) => f.orderId === dois!.id)).toHaveLength(2);
  });

  it("R4: agendamento ou envio atrasado de um PIX antigo não ressuscita a recuperação dele", async () => {
    montar();
    const um = await gerarPix(ESPIADINHA);
    const antigo = tab("followUp").find((f) => f.orderId === um!.id)!;
    await ate(1);
    const dois = await gerarPix(TODINHA);
    const { scheduleRecovery } = await import("@/lib/pix-recovery");
    await scheduleRecovery({ botId: "b1", orderId: um!.id, telegramUserId: U });
    expect(new Set(gravadas("pending").map((f) => f.orderId))).toEqual(new Set([dois!.id]));
    antigo.status = "pending"; // já tinha sido pego por outro processo quando o PIX novo nasceu
    expect(await processFollowUp(antigo.id as string)).toBe("skipped");
    expect(antigo.status).toBe("cancelled");
  });

  it("R5: PIX gerado com 15% → a etapa de 10% oferece 15%, e a de 20% continua 20%", async () => {
    montar();
    await gerarPix(ESPIADINHA, 15);
    await ate(1475);
    expect(enviadas().filter((e) => e.etapa.startsWith("venceu")).map((e) => e.desconto)).toEqual([15, 15, 20]);
  });

  it("R6: renovar cancela os avisos do vencimento antigo e agenda os do novo", async () => {
    montar();
    const dar = (durationDays: number) => grantMembership({ botId: "b1", channelId: "vip", telegramUserId: U, planId: ESPIADINHA, durationDays });
    await dar(3);
    await ate(30 * H);
    const m = await dar(30);
    expect(m.expiresAt.getTime()).toBe(T0 + 33 * D * 60_000);
    expect(gravadas("cancelled")).toHaveLength(6);
    expect(gravadas("pending").map((p) => (p.runAt.getTime() - T0) / 60_000).sort((a, b) => a - b)).toEqual([32 * D, 33 * D - 3 * H, 33 * D + H, 34 * D, 36 * D, 40 * D]);
    await ate(31 * D);
    expect(enviadas()).toEqual([]);
  });

  it("R6: mudar de canal mantém os avisos no vencimento certo e apaga os do canal antigo", async () => {
    montar();
    const m = await grantMembership({ botId: "b1", channelId: "vip", telegramUserId: U, planId: ESPIADINHA, durationDays: 3 });
    await ate(30);
    await comEspera(moveMembership({ membershipId: m.id, targetChannelId: "novo" }));
    await ate(4 * D + 60);
    expect(enviadas().map((e) => [e.etapa, Math.round(e.min)])).toEqual([["vencendo 24 h", 2 * D], ["vencendo 3 h", 3 * D - 3 * H], ["vencido 1 h", 3 * D + H], ["vencido 24 h", 4 * D]]);
  });

  it("R7: o silêncio não empurra 'vencendo' para depois do vencimento: a etapa é pulada", async () => {
    montar({ quiet: true });
    // vence às 07:00: o aviso de 24 h (07:00) vai para as 08:00 da véspera; o de 3 h (04:00) cairia às 08:00, tarde demais
    const expiresAt = new Date("2026-12-24T10:00:00Z");
    await onMembershipFlow({ id: "m1", botId: "b1", telegramUserId: U, expiresAt });
    expect(puladas()).toMatchObject([{ etapa: "vencendo 3 h", motivo: "silencio_vencida" }]);
    const fila = gravadas("pending");
    expect(fila.find((f) => f.etapa === "vencendo 24 h")!.runAt).toEqual(new Date("2026-12-23T11:00:00Z"));
    expect(fila.find((f) => f.etapa === "vencido 1 h")!.runAt).toEqual(new Date("2026-12-24T11:00:00Z")); // sem prazo: desloca como antes
  });

  it("R7: silêncio ligado depois do agendamento também não passa do vencimento", async () => {
    montar();
    const expiresAt = new Date("2026-12-22T10:00:00Z");
    tab("membership").push({ id: "m1", botId: "b1", telegramUserId: U, channelId: "vip", status: "active", expiresAt });
    await onMembershipFlow({ id: "m1", botId: "b1", telegramUserId: U, expiresAt });
    tab("bot")[0].quietEnabled = true;
    await ate(19 * H); // até o vencimento
    expect(enviadas()).toEqual([]);
    expect(puladas()).toMatchObject([{ etapa: "vencendo 3 h", motivo: "silencio_vencida" }]);
  });

  it("start sai 24 h por dia: o silêncio só segura as etapas seguintes", async () => {
    montar({ quiet: true });
    vi.setSystemTime(T0 + 13 * H * 60_000); // 01:00
    tique = 13 * H;
    await onStartFlow("b1", LEAD);
    await ate(20 * H - 1); // 07:59
    expect(nomes()).toEqual(["start 10 s", "start 50 s"]);
    expect(enviadas()[1].min - 13 * H).toBeLessThan(3);
    await ate(20 * H + 3);
    expect(nomes()).toEqual(["start 10 s", "start 50 s", "sem_compra 4 min"]);
  });

  describe("carência do silêncio (02:00–07:00)", () => {
    const START_17H = 5 * H; // T0 é 12:00
    async function startAs17(quietGraceHours: number) {
      montar({ quiet: true });
      Object.assign(tab("bot")[0], { quietStart: "02:00", quietEnd: "07:00", quietGraceHours });
      vi.setSystemTime(T0 + START_17H * 60_000);
      tique = START_17H;
      await onStartFlow("b1", LEAD);
    }
    const agendada = (etapa: string) => gravadas("pending").find((f) => f.etapa === etapa)!.runAt;
    const saiuAs = (etapa: string) => enviadas().find((e) => e.etapa === etapa)!.min;

    it("24 h: a etapa de 10 h sai às 03:00 e a de 60 h (05:00 do 3º dia) espera as 07:00", async () => {
      await startAs17(24);
      expect(agendada("sem_compra 10 h")).toEqual(new Date("2026-12-22T06:00:00Z")); // 03:00
      expect(agendada("sem_compra 60 h")).toEqual(new Date("2026-12-24T10:00:00Z")); // 07:00
      await ate(START_17H + 63 * H);
      // enviadas de verdade: o motor não segura de novo a de 03:00 nem solta a de 05:00
      expect(saiuAs("sem_compra 10 h") - START_17H - 10 * H).toBeLessThan(3);
      expect(saiuAs("sem_compra 60 h") - START_17H).toBeGreaterThanOrEqual(62 * H);
      expect(saiuAs("sem_compra 60 h") - START_17H - 62 * H).toBeLessThan(3);
    });

    it("0: como antes, a etapa de 10 h espera as 07:00", async () => {
      await startAs17(0);
      expect(agendada("sem_compra 10 h")).toEqual(new Date("2026-12-22T10:00:00Z"));
    });

    it("no limite exato (X horas depois do /start) já é segurada; vale também para apos_start", async () => {
      montar({ quiet: true });
      Object.assign(tab("bot")[0], { quietStart: "02:00", quietEnd: "07:00", quietGraceHours: 10 });
      tab("flowStep").push(etapa("apos_start", 9 * H + 30), etapa("apos_start", 10 * H + 30));
      vi.setSystemTime(T0 + START_17H * 60_000);
      await onStartFlow("b1", LEAD);
      expect(agendada("sem_compra 10 h")).toEqual(new Date("2026-12-22T10:00:00Z"));
      expect(agendada(`apos_start ${(9 * H + 30) / H} h`)).toEqual(new Date("2026-12-22T05:30:00Z")); // 02:30
      expect(agendada(`apos_start ${(10 * H + 30) / H} h`).getTime()).toBeGreaterThanOrEqual(Date.parse("2026-12-22T10:00:00Z"));
    });

    it("não muda vencendo e vencido (R7)", async () => {
      montar({ quiet: true });
      Object.assign(tab("bot")[0], { quietGraceHours: 720 });
      await onMembershipFlow({ id: "m1", botId: "b1", telegramUserId: U, expiresAt: new Date("2026-12-24T10:00:00Z") });
      expect(puladas()).toMatchObject([{ etapa: "vencendo 3 h", motivo: "silencio_vencida" }]);
      expect(gravadas("pending").find((f) => f.etapa === "vencido 1 h")!.runAt).toEqual(new Date("2026-12-24T11:00:00Z"));
    });
  });

  it("R7: lembretes do PIX não são deslocados pelo silêncio", async () => {
    montar({ quiet: true });
    vi.setSystemTime(T0 + 13 * H * 60_000); // 01:00
    tique = 13 * H;
    await gerarPix(ESPIADINHA);
    await ate(13 * H + 28);
    expect(enviadas().map((e) => [e.etapa, Math.round(e.min - 13 * H)])).toEqual([["PIX +2 min", 2], ["PIX +8 min", 8], ["PIX +20 min", 20]]);
  });

  it("R8: fluxo, recuperação e acesso no mesmo horário saem com pelo menos 1 min entre eles", async () => {
    montar();
    const pix = await gerarPix(ESPIADINHA);
    tab("order")[0].status = "expired";
    const expiresAt = new Date(T0 - 10 * 60_000);
    tab("membership").push({ id: "m1", botId: "b1", telegramUserId: U, channelId: "vip", status: "expired", expiresAt });
    tab("followUp").length = 0;
    const em = (id: string, type: string, payload: object, orderId: string | null = null) =>
      tab("followUp").push({ id, botId: "b1", telegramUserId: U, type, orderId, status: "pending", runAt: new Date(T0 + 59_000), createdAt: new Date(), updatedAt: new Date(0), payloadJson: JSON.stringify(payload) });
    // apos_compra é a única etapa do fluxo que pode falar junto com a recuperação
    tab("flowStep").push(etapa("apos_compra", 1, { texto: "sem_compra fingida" }));
    em("r", "pix_recovery_late", { step: recoveryStepSchema.parse(rec("after_expiry", 0, 10)) }, pix!.id);
    em("f", "flow_v2", { stepId: "apos_compra-1", gatilho: "apos_compra" });
    em("v", "flow_v2", { stepId: `vencido-${H}`, gatilho: "vencido", membershipId: "m1", expiresAt: expiresAt.toISOString() });
    await ate(10);
    expect(nomes()).toHaveLength(2); // o vencido perdeu a vez para a recuperação (R1)
    semRajada();
    em("f2", "flow_v2", { stepId: "apos_compra-1", gatilho: "apos_compra", rapida: true });
    em("v2", "flow_v2", { stepId: `vencido-${H}`, gatilho: "vencido", membershipId: "m1", expiresAt: expiresAt.toISOString() });
    for (const f of tab("followUp").slice(-2)) f.runAt = new Date(T0 + 10.5 * 60_000);
    await ate(20);
    expect(nomes()).toHaveLength(4);
    semRajada();
  });

  it("R8: dois processos ao mesmo tempo não mandam duas mensagens juntas para o mesmo lead", async () => {
    montar();
    tab("flowStep").push(etapa("apos_compra", 1, { texto: "sem_compra fingida" }));
    for (const id of ["x", "y"]) tab("followUp").push({ id, botId: "b1", telegramUserId: U, type: "flow_v2", status: "pending", runAt: new Date(T0), createdAt: new Date(), updatedAt: new Date(0), payloadJson: JSON.stringify({ stepId: "apos_compra-1", gatilho: "apos_compra" }) });
    const p = Promise.all([processFollowUp("x"), processFollowUp("y")]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await p).sort()).toEqual(["sent", "skipped"]);
    expect(nomes()).toHaveLength(1);
  });

  describe("recuperação com 30 etapas", () => {
    /** 25 etapas de 1 em 1 min antes de vencer e 5 depois, com o desconto subindo. */
    const TRINTA = [...Array.from({ length: 25 }, (_, i) => rec("after_pix", i + 1)), ...[0, 1, 2, 3, 4].map((m, i) => rec("after_expiry", m, 10 + i * 5))];
    const usar = (steps: object[]) => (tab("automation")[0].graphJson = JSON.stringify({ steps }));
    const ofertas = () => enviadas().map((e) => e.desconto).filter((d) => d !== null);

    it("as 30 saem, em ordem, a 1 min uma da outra e no horário", async () => {
      montar();
      usar(TRINTA);
      await gerarPix(ESPIADINHA);
      await ate(45);
      expect(nomes()).toEqual(TRINTA.map((s) => s.text));
      for (const [i, s] of TRINTA.entries()) {
        const hora = s.delayMinutes + (s.when === "after_expiry" ? 30 : 0);
        expect(enviadas()[i].min - hora, s.text).toBeLessThanOrEqual(1);
      }
      semRajada();
      expect(ofertas()).toEqual([10, 15, 20, 25, 30]);
    });

    it("todas no mesmo horário: uma por minuto, sem trocar a ordem nem baixar o desconto", async () => {
      montar();
      usar(Array.from({ length: 30 }, (_, i) => ({ ...rec("after_expiry", 0, i * 3), id: `e${i}`, text: `venceu +0 min etapa ${i}` })));
      await gerarPix(ESPIADINHA);
      await ate(30 + 32);
      expect(nomes()).toEqual(Array.from({ length: 30 }, (_, i) => `venceu +0 min etapa ${i}`));
      semRajada();
    });

    it("mensagem de outra fila segura a primeira: as seguintes não passam na frente", async () => {
      montar();
      usar([rec("after_expiry", 0, 10), rec("after_expiry", 1, 20), rec("after_expiry", 2, 30)]);
      await gerarPix(ESPIADINHA);
      await ate(29);
      tab("flowStep").push(etapa("apos_compra", 1, { texto: "sem_compra fingida", planIdsJson: "[]" }));
      tab("followUp").push({ id: "x", botId: "b1", telegramUserId: U, type: "flow_v2", status: "pending", runAt: new Date(T0 + 29.6 * 60_000), createdAt: new Date(), updatedAt: new Date(0), payloadJson: JSON.stringify({ stepId: "apos_compra-1", gatilho: "apos_compra" }) });
      await ate(40);
      expect(nomes()).toEqual(["sem_compra fingida", "venceu +0 min", "venceu +1 min", "venceu +2 min"]);
      expect(ofertas()).toEqual([10, 20, 30]);
      expect(enviadas().at(-1)!.min).toBeLessThanOrEqual(34);
      semRajada();
    });

    it("60 pessoas com PIX ao mesmo tempo: ninguém acumula", async () => {
      montar();
      usar(TRINTA);
      const chats = Array.from({ length: 60 }, (_, i) => 1000 + i);
      for (const chatId of chats) {
        tab("lead").push({ id: `l${chatId}`, botId: "b1", telegramUserId: String(chatId), status: "active", firstName: "Ana" });
        await comEspera(createAndSendPix({ botId: "b1", planId: ESPIADINHA, chatId, type: "principal" }));
      }
      saidas.length = 0;
      await ate(12);
      for (const c of chats) {
        const min = saidas.filter((s) => s.chat === c && s.texto.startsWith("PIX +")).map((s) => s.min);
        expect(min).toHaveLength(11);
        min.forEach((m, i) => expect(m - (i + 1)).toBeLessThanOrEqual(1));
      }
    }, 20_000);
  });

  it("R9: compra cancela sem_compra, apos_start e recuperação em todos os bots do funil", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    const pix = await gerarPix(ESPIADINHA);
    const pend = (id: string, type: string, gatilho?: string) =>
      tab("followUp").push({ id, botId: "b2", telegramUserId: U, type, status: "pending", runAt: new Date(T0 + 1e7), createdAt: new Date(), updatedAt: new Date(), payloadJson: JSON.stringify({ gatilho }) });
    pend("o1", "flow_v2", "apos_start");
    pend("o2", "flow_v2", "sem_compra");
    pend("o3", "pix_recovery");
    pend("o4", "pix_recovery_late");
    await comEspera(markOrderPaid(pix!.id));
    for (const id of ["o1", "o2", "o3", "o4"]) expect(tab("followUp").find((f) => f.id === id)!.status).toBe("cancelled");
    const ficou = gravadas("pending").map((f) => f.etapa).filter((e) => !/^(start|vencendo|vencido)/.test(e));
    expect(ficou).toEqual([]);
  });

  it("R9: quem bloqueou o bot não recebe nada, nem da recuperação", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    await markBlocked("b1", U);
    expect(gravadas("pending")).toEqual([]);
    const depois = saidas.length;
    tab("followUp").find((f) => f.type === "pix_recovery")!.status = "pending"; // sobrou na mão de outro processo
    await ate(10);
    expect(saidas).toHaveLength(depois);
  });

  it("R9: 403 no meio da recuperação cancela todo o resto", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    bloqueado = true;
    await ate(6);
    expect(gravadas("pending")).toEqual([]);
    expect(tab("lead")[0].status).toBe("blocked");
  });

  it("tocar em 'Quero ver mais' durante a recuperação continua respondendo", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    expect(await comEspera(enviarEtapaPorBotao("b1", LEAD, null))).toBe("enviada");
  });
});

describe("reentrega automática", () => {
  const reentregar = async () => comEspera((await import("@/lib/payment-sync")).retryMissingDeliveries());
  const comprar = async (planId: string) => {
    const pix = await gerarPix(planId);
    await comEspera(markOrderPaid(pix!.id));
  };
  const acesso = () => tab("membership")[0];

  it("plano de 3 dias que venceu não é liberado de novo, e os avisos de vencido saem", async () => {
    montar();
    await comprar(ESPIADINHA);
    for (let h = 0; h <= 7 * 24; h += 1) {
      await ate(h * H);
      expect((await reentregar()).retried).toBe(0);
    }
    expect((acesso().expiresAt as Date).getTime()).toBe(T0 + 3 * D * 60_000);
    expect(nomes()).toEqual(["vencendo 24 h", "vencendo 3 h", "vencido 1 h", "vencido 24 h", "vencido 3 dias"]);
  });

  it("quem foi removido antes do fim não volta sozinho", async () => {
    montar();
    await comprar(TODINHA);
    acesso().status = "revoked";
    expect((await reentregar()).retried).toBe(0);
  });

  it("entrega que falhou é refeita uma vez só, também na recompra depois de vencer", async () => {
    montar();
    await comprar(ESPIADINHA);
    tab("membership").length = 0; // a entrega não chegou a gravar o acesso
    expect((await reentregar()).retried).toBe(1);
    expect((await reentregar()).retried).toBe(0);
    await ate(4 * D);
    const antigo = { ...acesso() };
    await comprar(ESPIADINHA);
    Object.assign(acesso(), antigo); // falhou: o acesso continua o vencido
    expect((await reentregar()).retried).toBe(1);
    expect((acesso().expiresAt as Date).getTime()).toBe(T0 + 7 * D * 60_000);
  });
});

describe("linhas do tempo com a configuração do bot", () => {
  it("A: /start e nunca gera PIX", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(31 * D);
    imprimir("A) /start, nunca gera PIX");
    const e = enviadas();
    expect(e.map((x) => x.etapa)).toEqual(["start 10 s", "start 50 s", ...SEM_COMPRA.map((m) => `sem_compra ${nome(m)}`)]);
    expect(e.slice(2).map((x) => Math.round(x.min))).toEqual(SEM_COMPRA);
    expect(puladas()).toEqual([]);
    semRajada();
  });

  it("B: PIX da Espiadinha aos 2 min, não paga; no dia seguinte gera outro com 20% e não paga", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    await gerarPix(ESPIADINHA);
    await ate(1480); // recebeu os 20% no minuto 1472 e tocou no botão
    await gerarPix(ESPIADINHA, 20);
    await ate(31 * D);
    imprimir("B) dois PIX sem pagar");
    const e = enviadas();
    expect(e.map((x) => [x.etapa, Math.round(x.min), x.desconto || 0])).toEqual([
      ["start 10 s", 0, 0], ["start 50 s", 1, 0],
      ["PIX +2 min", 4, 0], ["PIX +8 min", 10, 0], ["PIX +20 min", 22, 0], ["venceu +0 min", 32, 10], ["venceu +60 min", 92, 15], ["venceu +1440 min", 1472, 20],
      ["PIX +2 min", 1482, 0], ["PIX +8 min", 1488, 0], ["PIX +20 min", 1500, 0], ["venceu +0 min", 1510, 20], ["venceu +60 min", 1570, 20], ["venceu +1440 min", 2950, 20],
      ...SEM_COMPRA.filter((m) => m > 2950).map((m) => [`sem_compra ${nome(m)}`, m, 0]),
    ]);
    expect(puladas().map((p) => p.etapa)).toEqual(SEM_COMPRA.filter((m) => m < 2950).map((m) => `sem_compra ${nome(m)}`));
    semRajada();
  });

  it("C: compra a Espiadinha e, no 2º dia, o Todinha Sua", async () => {
    montar();
    await onStartFlow("b1", LEAD);
    await ate(2);
    const um = await gerarPix(ESPIADINHA);
    await ate(3);
    await comEspera(markOrderPaid(um!.id));
    await ate(30 * H);
    const dois = await gerarPix(TODINHA);
    await ate(30 * H + 1);
    await comEspera(markOrderPaid(dois!.id));
    await ate(42 * D);
    imprimir("C) compra e renova");
    const fim = 33 * D + 3;
    expect(enviadas().map((x) => [x.etapa, Math.round(x.min), x.desconto || 0])).toEqual([
      ["start 10 s", 0, 0], ["start 50 s", 1, 0],
      ["vencendo 24 h", fim - D, 0], ["vencendo 3 h", fim - 3 * H, 0],
      ["vencido 1 h", fim + H, 25], ["vencido 24 h", fim + D, 25], ["vencido 3 dias", fim + 3 * D, 25], ["vencido 7 dias", fim + 7 * D, 0],
    ]);
    semRajada();
  });
});
