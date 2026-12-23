/** Auto-resposta quando o lead escreve no bot: motor de verdade num banco em memória, com relógio simulado. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bancoMemoria } from "./banco-memoria";

const { db, tab, limpar } = bancoMemoria();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("next/server", async (o) => ({ ...(await o<object>()), after: (f: () => Promise<unknown>) => void f() }));
type Botao = { text: string; callback_data?: string; copy_text?: { text: string } };
const saidas: { s: number; texto: string; botoes: Botao[] }[] = [];
let falha: ((opts: Record<string, unknown>) => Error | null) | null = null;
const T0 = new Date("2026-12-22T15:00:00Z").getTime();
vi.mock("@/lib/telegram", async (o) => ({
  ...(await o<object>()),
  createTelegramClient: () => ({
    api: {
      sendMessage: async (_chat: number, texto: string, opts: Record<string, unknown> = {}) => {
        const e = falha?.(opts);
        if (e) throw e;
        saidas.push({ s: (Date.now() - T0) / 1000, texto, botoes: (opts.reply_markup as { inline_keyboard: Botao[][] })?.inline_keyboard.flat() ?? [] });
        return { message_id: saidas.length };
      },
    },
  }),
}));
const logMessage = vi.fn<(m: { direction: string; text?: string }) => Promise<void>>(async () => undefined);
vi.mock("@/lib/conversations", () => ({ logMessage }));
vi.mock("@/lib/events", () => ({ registrarEvento: vi.fn(), registrarStart: vi.fn(), parseStartPayload: () => null, atribuicao: async () => ({}) }));
vi.mock("@/lib/tg-throttle", async (o) => ({ ...(await o<object>()), throttleSend: async () => undefined }));

const { handleBotUpdate } = await import("@/lib/funnel");
const { despacharEtapas, JANELA_CRON_MS } = await import("@/lib/flow-despacho");
const { processDueFollowUps } = await import("@/lib/followups");
const { AUTO_RESPOSTA_PIX_PADRAO } = await import("@/lib/auto-resposta-texto");

const U = "77";
const em = (s: number) => new Date(T0 + s * 1000);
const correr = (s: number) => vi.advanceTimersByTimeAsync(s * 1000);
async function escreve(texto: string, extra: object = {}, chat: object = {}) {
  const p = handleBotUpdate("b1", { message: { text: texto, from: { id: 77, first_name: "Ana" }, chat: { id: 77, type: "private", ...chat }, ...extra } });
  await correr(1);
  await p;
}
async function minutos(n: number) {
  for (let i = 0; i < n; i += 1) {
    const p = Promise.all([despacharEtapas({ janelaMs: JANELA_CRON_MS }), processDueFollowUps(undefined, { semFluxo: true })]);
    await correr(60);
    await p;
  }
}
const etapaEm = (s: number, status = "pending", gatilho = "sem_compra") =>
  tab("followUp").push({ id: `e${s}`, botId: "b1", telegramUserId: U, type: "flow_v2", orderId: null, status, runAt: em(s), createdAt: em(-3600), updatedAt: em(status === "sent" ? s : -3600), payloadJson: JSON.stringify({ stepId: "p1", gatilho }) });
const pix = (o: object = {}) =>
  tab("order").push({ id: "o1", botId: "b1", planId: "mes", telegramUserId: U, amountCents: 1990, status: "pending", createdAt: em(-300), expiresAt: em(1500), pixCopyPaste: "000201PIX", amplopayId: null, ...o });
const auto = () => saidas.filter((x) => x.texto !== "etapa" && x.texto !== "Planos");
const fila = () => tab("followUp").filter((f) => f.type === "auto_resposta");
const bot = () => tab("bot")[0];

beforeEach(() => {
  limpar();
  saidas.length = 0;
  falha = null;
  logMessage.mockClear();
  vi.useFakeTimers({ now: T0 });
  tab("bot").push({ id: "b1", tokenEnc: "t", isActive: true, funnelId: null, quietEnabled: false, quietStart: "00:00", quietEnd: "08:00", autoRespostaTexto: "Oi {nome}, escolhe <b>aqui</b> 👇", autoRespostaPixTexto: null });
  tab("lead").push({ id: "l1", botId: "b1", telegramUserId: U, status: "active", firstName: "Ana" });
  const plano = { botId: "b1", isActive: true, durationDays: 30 };
  tab("plan").push({ ...plano, id: "mes", name: "Mês", priceCents: 1990 }, { ...plano, id: "dia", name: "Dia", priceCents: 1250 }, { ...plano, id: "velho", name: "Velho", priceCents: 500, isActive: false });
  tab("flowStep").push({ id: "p1", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 4, atrasoSegundos: 0, texto: "etapa", botoesJson: "[]", planIdsJson: "[]", textoPlanos: "", descontoPct: 0, midiaId: null, audioUrl: null, ativo: true, publicado: true });
});
afterEach(() => vi.useRealTimers());

describe("auto-resposta", () => {
  it("responde na hora com o nome e os planos ativos, do mais barato ao mais caro", async () => {
    await escreve("oi");
    expect(saidas).toHaveLength(1);
    expect(saidas[0].s).toBeLessThan(5);
    expect(saidas[0].texto).toBe("Oi Ana, escolhe <b>aqui</b> 👇");
    expect(saidas[0].botoes.map((b) => b.callback_data)).toEqual(["buy:dia:0", "buy:mes:0"]);
  });

  it("grava na conversa o texto e os botões, depois da mensagem do lead", async () => {
    await escreve("oi");
    expect(logMessage.mock.calls.map(([m]) => m.direction)).toEqual(["in", "bot"]);
    expect(logMessage.mock.calls[1][0].text).toMatch(/^\[auto-resposta\] Oi Ana, escolhe aqui 👇\n\[Dia — R\$\s12,50\]\n\[Mês — R\$\s19,90\]$/);
  });

  it("não responde comando, mídia, grupo, bot sem texto nem bot pausado", async () => {
    await escreve("/ajuda");
    await escreve(undefined as never, { photo: [{}], caption: "olha" });
    await escreve("oi", {}, { type: "group" });
    bot().autoRespostaTexto = "  ";
    await escreve("oi");
    Object.assign(bot(), { autoRespostaTexto: "Oi", isActive: false });
    await escreve("oi");
    expect(saidas).toEqual([]);
    expect(fila()).toEqual([]);
  });

  it("no máximo uma a cada 30 minutos por lead", async () => {
    await escreve("oi");
    await escreve("tem alguém?");
    await correr(29 * 60);
    await escreve("oii");
    expect(saidas).toHaveLength(1);
    await correr(60);
    await escreve("voltei");
    expect(saidas).toHaveLength(2);
  });

  it("duas mensagens ao mesmo tempo dão uma resposta só", async () => {
    await Promise.all([escreve("oi"), escreve("tudo bem?")]);
    await correr(120);
    expect(saidas).toHaveLength(1);
  });

  it("com PIX pendente, ensina a pagar e reenvia Copiar e Já paguei do PIX dele", async () => {
    pix();
    await escreve("como paga?");
    expect(saidas[0].texto).toMatch(/^Ana, seu PIX de R\$\s19,90 já está pronto/);
    expect(saidas[0].botoes[0].copy_text).toEqual({ text: "000201PIX" });
    expect(saidas[0].botoes[1].callback_data).toBe("verify:o1");
    expect(AUTO_RESPOSTA_PIX_PADRAO).toContain("Copia e Cola");
  });

  it("texto do PIX configurável, com {plano} e {valor}; PIX vencido volta à resposta normal", async () => {
    bot().autoRespostaPixTexto = "{nome}: {plano} por {valor}";
    pix();
    await escreve("oi");
    expect(saidas[0].texto).toMatch(/^Ana: Mês por R\$\s19,90$/);
    await correr(1800);
    await escreve("oi");
    expect(saidas[1].texto).toContain("escolhe");
  });

  it("na recuperação, mantém o desconto que o lead já recebeu", async () => {
    pix({ status: "expired", createdAt: em(-3600), expiresAt: em(-1800) });
    const passo = (id: string, status: string, s: number, discountPct: number) =>
      tab("followUp").push({ id, botId: "b1", telegramUserId: U, type: "pix_recovery_late", orderId: "o1", status, runAt: em(s), createdAt: em(-3600), updatedAt: em(s), payloadJson: JSON.stringify({ step: { discountPct } }) });
    passo("r1", "sent", -1800, 10);
    passo("r2", "pending", 1800, 15);
    await escreve("oi");
    expect(saidas[0].botoes.map((b) => b.callback_data)).toEqual(["buy:dia:10", "buy:mes:10"]);
  });
});

describe("intervalo de 1 minuto e cadência", () => {
  it("logo depois de uma etapa, espera completar 1 minuto", async () => {
    etapaEm(-20, "sent");
    await escreve("oi");
    expect(saidas).toEqual([]);
    await correr(60);
    expect(auto()).toHaveLength(1);
    expect(auto()[0].s).toBeGreaterThanOrEqual(40);
    expect(auto()[0].s).toBeLessThan(45);
  });

  it("com etapa para sair no próximo minuto, sai depois dela; a etapa sai na hora marcada", async () => {
    etapaEm(30);
    await escreve("oi");
    await minutos(3);
    expect(saidas.map((x) => x.texto.slice(0, 5))).toEqual(["etapa", "Oi An"]);
    expect(saidas[0].s).toBeLessThan(35);
    expect(saidas[1].s - saidas[0].s).toBeGreaterThanOrEqual(60);
  });

  it("não cancela, não pula e não muda o horário de nenhuma etapa", async () => {
    etapaEm(90);
    etapaEm(600);
    await escreve("oi");
    expect(auto()).toHaveLength(1);
    await minutos(11);
    const etapas = saidas.filter((x) => x.texto === "etapa").map((x) => x.s);
    expect(etapas).toHaveLength(2);
    expect(etapas[0]).toBeGreaterThanOrEqual(90);
    expect(etapas[0]).toBeLessThan(95);
    expect(etapas[1]).toBeLessThan(605);
  });

  it("etapa que a recuperação vai pular não segura a resposta", async () => {
    pix();
    etapaEm(30);
    await escreve("oi");
    expect(auto()).toHaveLength(1);
  });

  it("se outra mensagem entra na frente durante a espera, espera de novo", async () => {
    etapaEm(-20, "sent");
    await escreve("oi");
    etapaEm(35, "sent");
    await minutos(3);
    expect(auto()).toHaveLength(1);
    expect(auto()[0].s).toBeGreaterThanOrEqual(95);
  });

  it("sem vaga em 10 minutos, não responde", async () => {
    for (let s = 30; s < 800; s += 60) etapaEm(s);
    await escreve("oi");
    expect(fila()).toEqual([]);
  });
});

describe("falhas", () => {
  it("formatação inválida: manda sem formatação, com os botões", async () => {
    falha = (o) => (o.parse_mode ? new Error("Bad Request: can't parse entities") : null);
    await escreve("oi");
    expect(saidas[0].texto).toBe("Oi Ana, escolhe aqui 👇");
    expect(saidas[0].botoes).toHaveLength(2);
  });

  it("lead que bloqueou é marcado e nada mais sai", async () => {
    etapaEm(600);
    falha = () => Object.assign(new Error("Forbidden"), { error_code: 403 });
    await escreve("oi");
    expect(tab("lead")[0].status).toBe("blocked");
    expect(tab("followUp").every((f) => f.status === "cancelled")).toBe(true);
  });

  it("desligada durante a espera: não sai", async () => {
    etapaEm(-20, "sent");
    await escreve("oi");
    bot().autoRespostaTexto = null;
    await minutos(2);
    expect(auto()).toEqual([]);
    expect(fila()[0].status).toBe("cancelled");
  });
});

describe("MCP", () => {
  it("atualizar_bot grava os dois textos, e vazio desliga", async () => {
    const { tools } = await import("@/lib/mcp/tools");
    const t = tools.find((x) => x.name === "atualizar_bot")! as unknown as { run: (i: object) => Promise<unknown> };
    await t.run({ botId: "b1", textoAutoResposta: "Olá {nome}", textoAutoRespostaPix: "Falta pagar" });
    expect(bot()).toMatchObject({ autoRespostaTexto: "Olá {nome}", autoRespostaPixTexto: "Falta pagar" });
    await t.run({ botId: "b1", textoAutoResposta: "" });
    await escreve("oi");
    expect(saidas).toEqual([]);
  });
});
