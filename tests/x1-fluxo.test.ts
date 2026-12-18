import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/crypto", () => ({ decrypt: (v: string) => v, encrypt: (v: string) => v }));

let chat = 5000;
const nextChat = () => ++chat; // chat novo por teste: o throttle de 1 msg/s por chat não atrasa

const fakeApi = () => ({
  sendPhoto: vi.fn().mockResolvedValue({ message_id: 11 }),
  sendVideo: vi.fn().mockResolvedValue({ message_id: 12 }),
  sendDocument: vi.fn().mockResolvedValue({ message_id: 13 }),
  sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }),
  sendMediaGroup: vi.fn().mockResolvedValue([{ message_id: 31 }]),
  sendAudio: vi.fn(),
  sendVoice: vi.fn(),
});
let tgApi = fakeApi();
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api: tgApi }) }));

const flow = await import("@/lib/flow-steps");
const x1 = await import("@/lib/x1");

const COD = "ab12cd34ef56";
const CTX = { conexao: "bc1", botUsername: "thayna_acesso_vip_bot", payload: `c_${COD}` };
const etapa = (o: Record<string, unknown> = {}) => ({
  id: "s1", botId: "B1", gatilho: "x1", atrasoMinutos: 0, texto: "oi", midiaId: null, botoesJson: "[]", ordem: 0,
  ativo: true, publicado: true, planIdsJson: "[]", audioUrl: null, ...o,
});

beforeEach(() => {
  vi.resetAllMocks();
  tgApi = fakeApi();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  db.followUp.findMany.mockResolvedValue([]);
  db.followUp.createMany.mockResolvedValue({ count: 0 });
  db.followUp.updateMany.mockResolvedValue({ count: 0 });
  db.flowStep.findMany.mockResolvedValue([]);
  db.lead.findFirst.mockResolvedValue(null);
  db.order.findFirst.mockResolvedValue(null);
  db.order.count.mockResolvedValue(0);
  db.followUp.count.mockResolvedValue(0);
  db.bot.findUnique.mockResolvedValue({ id: "B1", tokenEnc: "t", username: "thayna_acesso_vip_bot", isActive: true, funnelId: null });
});

describe("links do x1", () => {
  it("link do bot ganha o código da conversa; outros links ficam iguais", () => {
    const t =
      '<a href="https://t.me/thayna_acesso_vip_bot?start=previas">Entra</a> e ' +
      '<a href="https://t.me/thayna_acesso_vip_bot">aqui</a> ou <a href="https://t.me/+convite">grupo</a>';
    expect(flow.tagX1Links(t, "@thayna_acesso_vip_bot", "c_X")).toBe(
      '<a href="https://t.me/thayna_acesso_vip_bot?start=c_X">Entra</a> e ' +
        '<a href="https://t.me/thayna_acesso_vip_bot?start=c_X">aqui</a> ou <a href="https://t.me/+convite">grupo</a>',
    );
  });
});

describe("etapa enviada no x1", () => {
  it("sai pela conta conectada; botão de plano vira link para o bot; produtos idem", async () => {
    db.plan.findMany.mockResolvedValue([{ id: "P1", name: "VIP", priceCents: 1290, botId: "B1", isActive: true }]);
    const c = nextChat();
    await flow.sendStep(
      tgApi as never,
      "B1",
      c,
      etapa({
        texto: 'Vem <a href="https://t.me/thayna_acesso_vip_bot?start=previas">comprar</a>',
        botoesJson: JSON.stringify([{ tipo: "mostrar_planos" }, { tipo: "plano", planId: "P1", texto: "Quero" }]),
        planIdsJson: JSON.stringify(["P1"]),
      }),
      { x1: CTX },
    );
    const [, texto, opts] = tgApi.sendMessage.mock.calls[0];
    expect(texto).toContain(`?start=c_${COD}`);
    expect(opts.business_connection_id).toBe("bc1");
    const botoes = opts.reply_markup.inline_keyboard.flat();
    expect(botoes.every((b: { url?: string }) => b.url === `https://t.me/thayna_acesso_vip_bot?start=c_${COD}`)).toBe(true);
    const [, , produtos] = tgApi.sendMessage.mock.calls[1];
    expect(produtos.business_connection_id).toBe("bc1");
    expect(produtos.reply_markup.inline_keyboard[0][0]).toMatchObject({ url: `https://t.me/thayna_acesso_vip_bot?start=c_${COD}` });
  });

  it("mídia da Biblioteca sai pela conta, sem apagar depois", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m1", botId: "B1", status: "ready", telegramFileId: "FILE", tipo: "video", nomeArquivo: "v" }]);
    await flow.sendStep(tgApi as never, "B1", nextChat(), etapa({ midiaId: "m1", apagarAposSegundos: 25 }), { x1: CTX });
    expect(tgApi.sendVideo.mock.calls[0][2]).toMatchObject({ business_connection_id: "bc1", caption: "oi" });
    // agendar a exclusão usaria prisma.pendingDeletion, que não existe no banco simulado: chegar aqui prova que não agendou
  });

  it("fora do x1 nada muda: botões continuam gerando o PIX no bot", async () => {
    await flow.sendStep(tgApi as never, "B1", nextChat(), etapa({ botoesJson: JSON.stringify([{ tipo: "mostrar_planos" }]) }));
    const opts = tgApi.sendMessage.mock.calls[0][2];
    expect(opts.business_connection_id).toBeUndefined();
    expect(opts.reply_markup.inline_keyboard[0][0]).toMatchObject({ callback_data: "show_plans" });
  });
});

describe("áudio da etapa", () => {
  it(".ogg sai como mensagem de voz; .mp3 como arquivo de áudio", async () => {
    const ogg = "https://x.supabase.co/storage/v1/object/public/previas-media/a/audio-01.ogg";
    const mp3 = "https://x.supabase.co/storage/v1/object/public/previas-media/a/audio-01.mp3";
    await flow.sendStep(tgApi as never, "B1", nextChat(), etapa({ gatilho: "apos_start", audioUrl: ogg }));
    await flow.sendStep(tgApi as never, "B1", nextChat(), etapa({ gatilho: "apos_start", audioUrl: mp3 }));
    expect(tgApi.sendVoice.mock.calls.map((c) => c[1])).toEqual([ogg]);
    expect(tgApi.sendAudio.mock.calls.map((c) => c[1])).toEqual([mp3]);
    expect(flow.ehAudioDeVoz(`${ogg}?token=1`)).toBe(true);
    expect(flow.ehAudioDeVoz("não é url")).toBe(false);
  });
});

describe("começo e fim do fluxo do x1", () => {
  it("1ª etapa na hora, as outras agendadas com a conversa", async () => {
    db.flowStep.findMany.mockResolvedValue([etapa(), etapa({ id: "s2", atrasoMinutos: 30, ordem: 1 })]);
    const c = nextChat();
    const r = await flow.onX1Flow("B1", String(c), CTX);
    expect(r).toEqual({ agendadas: 1, enviadaNaHora: true });
    expect(tgApi.sendMessage.mock.calls[0][2].business_connection_id).toBe("bc1");
    const agendada = db.followUp.createMany.mock.calls[0][0].data[0];
    expect(JSON.parse(agendada.payloadJson)).toMatchObject({ stepId: "s2", gatilho: "x1", x1: CTX });
  });

  it("job do x1: não sai se a pessoa comprou ou se a conta foi desconectada; senão sai pela conta", async () => {
    const job = (c: number) => ({
      id: "j", botId: "B1", telegramUserId: String(c), createdAt: new Date(Date.now() - 60_000),
      payloadJson: JSON.stringify({ stepId: "s1", gatilho: "x1", x1: CTX }),
    });
    db.flowStep.findUnique.mockResolvedValue(etapa());
    db.order.count.mockResolvedValueOnce(1);
    expect(await flow.runFlowJob(job(nextChat()))).toBe("skipped");

    db.x1Account.findFirst.mockResolvedValue(null);
    expect(await flow.runFlowJob(job(nextChat()))).toBe("skipped");

    db.x1Account.findFirst.mockResolvedValue({ id: "A1" });
    expect(await flow.runFlowJob(job(nextChat()))).toBe("sent");
    expect(tgApi.sendMessage.mock.calls[0][2].business_connection_id).toBe("bc1");
  });

  it("compra cancela as etapas do x1", async () => {
    db.followUp.findMany.mockResolvedValue([{ id: "f1", payloadJson: JSON.stringify({ gatilho: "x1" }) }]);
    const r = await flow.onPaidFlow("B1", "42");
    expect(r.cancelled).toBe(1);
    expect(db.followUp.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: { in: ["f1"] } }, data: { status: "cancelled" } });
  });

  it("atraso acima de 23 h no x1 é recusado", async () => {
    db.flowStep.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", botId: "B1", ...data }));
    await expect(flow.createSteps("B1", [{ gatilho: "x1", atrasoMinutos: 24 * 60, texto: "oi" }])).rejects.toThrow(/23 h/);
    await expect(flow.createSteps("B1", [{ gatilho: "sem_compra", atrasoMinutos: 24 * 60, texto: "oi" }])).resolves.toBeDefined();
  });
});

describe("conversa do x1", () => {
  const conta = { id: "A1", nome: "Thayna x1", username: "thayna", botId: "B1", businessConnectionId: "bc1", telegramUserId: "999" };
  const msg = (text: string, o: Record<string, unknown> = {}) => ({
    business_message: { business_connection_id: "bc1", chat: { id: 42 }, from: { id: 42, first_name: "João" }, text, ...o },
  });
  beforeEach(() => {
    db.x1Account.findUnique.mockResolvedValue(conta);
    db.x1Conversa.createMany.mockResolvedValue({ count: 1 });
    db.x1Conversa.updateMany.mockResolvedValue({ count: 1 });
    db.trackingClick.findUnique.mockResolvedValue({ id: COD, linkId: "L1", telegramUserId: "42", createdAt: new Date() });
    db.smartLink.findUnique.mockResolvedValue({ x1AccountId: "A1", trackingPixelId: null, name: "x1" });
    db.trackingPixel.findMany.mockResolvedValue([]);
    db.flowStep.findMany.mockResolvedValue([etapa()]);
  });

  it("1ª mensagem com o código do anúncio começa o fluxo pela conta", async () => {
    await x1.tratarUpdateX1("B1", msg(`Oi! (cód. c_${COD})`), vi.fn());
    expect(tgApi.sendMessage).toHaveBeenCalledTimes(1);
    expect(tgApi.sendMessage.mock.calls[0][0]).toBe(42);
    expect(tgApi.sendMessage.mock.calls[0][2].business_connection_id).toBe("bc1");
  });

  it("sem código (contato antigo) não recebe nada", async () => {
    await x1.tratarUpdateX1("B1", msg("oi"), vi.fn());
    expect(tgApi.sendMessage).not.toHaveBeenCalled();
  });

  it("dono respondendo à mão para o fluxo; mensagem do próprio bot não para", async () => {
    db.followUp.findMany.mockResolvedValue([{ id: "f1", payloadJson: JSON.stringify({ gatilho: "x1" }) }]);
    const doDono = { business_message: { business_connection_id: "bc1", chat: { id: 42 }, from: { id: 999 }, text: "oi" } };
    await x1.tratarUpdateX1("B1", doDono, vi.fn());
    expect(db.followUp.updateMany).toHaveBeenCalledTimes(1);

    db.followUp.updateMany.mockClear();
    const doBot = { business_message: { ...doDono.business_message, sender_business_bot: { id: 7, is_bot: true } } };
    await x1.tratarUpdateX1("B1", doBot, vi.fn());
    expect(db.followUp.updateMany).not.toHaveBeenCalled();
  });

  it("/start vindo do x1 é reconhecido", async () => {
    expect(await x1.startDoX1(`c_${COD}`)).toBe(true);
    expect(await x1.startDoX1("x1")).toBe(true);
    expect(await x1.startDoX1("previas")).toBe(false);
    db.smartLink.findUnique.mockResolvedValue({ x1AccountId: null });
    expect(await x1.startDoX1(`c_${COD}`)).toBe(false);
  });
});
