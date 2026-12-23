import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn(), sendPhoto: vi.fn(), sendVideo: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
const { DEFAULT_RECOVERY, recoveryStepSchema, sendRecoveryStep } = await import("@/lib/pix-recovery");
const { processDueFollowUps } = await import("@/lib/followups");
const { tools } = await import("@/lib/mcp/tools");
const { GET } = await import("@/app/api/cron/pending-deletions/route");

const daqui = (min: number) => new Date(Date.now() + min * 60_000);
const base = { id: "e", when: "after_pix", delayMinutes: 2, text: "Oi", pixButtons: true };
const pedido = (o: object = {}) => ({ id: "o1", status: "pending", amountCents: 1990, createdAt: daqui(-5), expiresAt: daqui(25), pixCopyPaste: "000201", plan: { name: "VIP" }, ...o });
/** Etapa como está gravada (sem os campos novos, a não ser que o teste passe). */
const enviar = (etapa: object, order: object = {}) =>
  sendRecoveryStep({ tg: { api }, botId: "b1", chatId: 5, step: recoveryStepSchema.parse({ ...base, ...etapa }), order: pedido(order) });
const foto = { mediaUrl: "https://a.b/f.jpg", mediaType: "photo" };

beforeEach(() => {
  vi.clearAllMocks();
  db.order.count.mockResolvedValue(0);
  db.followUp.findMany.mockResolvedValue([]);
});

describe("spoiler e proteção", () => {
  it("etapa antiga, sem os campos: foto e vídeo saem com os dois; o código do PIX continua copiável", async () => {
    await enviar(foto);
    expect(api.sendPhoto.mock.calls[0][2]).toMatchObject({ caption: "Oi", has_spoiler: true, protect_content: true });
    await enviar({ mediaUrl: "https://a.b/v.mp4", mediaType: "video" });
    expect(api.sendVideo.mock.calls[0][2]).toMatchObject({ has_spoiler: true, protect_content: true });
    // sem mensagem à parte com o código: o botão copia
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(api.sendPhoto.mock.calls[0][2].reply_markup.inline_keyboard.flat()[0]).toEqual({ text: "📋 Copiar PIX", copy_text: { text: "000201" } });
  });

  it("código grande demais para o botão: vai por escrito, como antes", async () => {
    const pixCopyPaste = "0".repeat(257);
    await enviar(foto, { pixCopyPaste });
    expect(api.sendPhoto.mock.calls[0][2].reply_markup.inline_keyboard.flat()[0].callback_data).toBe("copypix:o1");
    expect(api.sendMessage.mock.calls[0][1]).toContain(pixCopyPaste);
  });

  it("desligados: não vão no envio", async () => {
    await enviar({ ...foto, spoiler: false, protegerConteudo: false });
    expect(api.sendPhoto.mock.calls[0][2]).not.toHaveProperty("has_spoiler");
    expect(api.sendPhoto.mock.calls[0][2]).not.toHaveProperty("protect_content");
  });

  it("mídia da Biblioteca também", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m1", botId: "b1", status: "ready", telegramFileId: "f", tipo: "photo", nomeArquivo: "a" }]);
    await enviar({ mediaId: "m1" });
    expect(api.sendPhoto.mock.calls[0][2]).toMatchObject({ has_spoiler: true, protect_content: true });
  });

  it("MCP: padrão ligado, aceita desligar e mostra na lista", async () => {
    const salvar = tools.find((t) => t.name === "salvar_recuperacao_pix")!;
    const listar = tools.find((t) => t.name === "listar_recuperacao_pix")!;
    db.bot.findUnique.mockResolvedValue({ id: "b1" });
    const etapa = { quando: "apos_gerar_pix", esperarMinutos: 2, texto: "Oi" };
    await salvar.run(salvar.input.parse({ botId: "b1", ativo: true, etapas: [etapa, { ...etapa, spoiler: false, protegerConteudo: false }] }) as never);
    const graphJson = db.automation.create.mock.calls[0][0].data.graphJson as string;
    expect(JSON.parse(graphJson).steps.map((s: { spoiler: boolean; protegerConteudo: boolean }) => [s.spoiler, s.protegerConteudo])).toEqual([[true, true], [false, false]]);
    db.automation.findFirst.mockResolvedValue({ isActive: true, graphJson });
    const r = (await listar.run({ botId: "b1" } as never)) as { etapas: object[] };
    expect(r.etapas[1]).toMatchObject({ spoiler: false, protegerConteudo: false });
  });
});

describe("cron de 1 minuto", () => {
  it("chama a recuperação sem pegar as etapas do fluxo; o cron de 5 min continua pegando tudo", async () => {
    vi.stubEnv("CRON_SECRET", "s");
    const r = await (await GET(new Request("http://x", { headers: { authorization: "Bearer s" } }))).json();
    expect(r).toMatchObject({ ok: true, recuperacao: { due: 0, sent: 0 } });
    expect(db.followUp.findMany.mock.calls.some((c) => c[0].where.type?.not === "flow_v2")).toBe(true);
    db.followUp.findMany.mockClear();
    await processDueFollowUps();
    expect(db.followUp.findMany.mock.calls[0][0].where).not.toHaveProperty("type");
    vi.unstubAllEnvs();
  });

  it("outro cron já pegou o envio: não manda de novo", async () => {
    db.followUp.findMany.mockResolvedValue([{ id: "f1" }]);
    db.followUp.updateMany.mockResolvedValue({ count: 0 });
    expect(await processDueFollowUps(undefined, { semFluxo: true })).toEqual({ due: 1, sent: 0, skipped: 1 });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("PIX venceu, mas o pedido ainda está pending: sem lembrete e sem botões do PIX", async () => {
    const vencido = { expiresAt: daqui(-1) };
    expect(await enviar({}, vencido)).toBe(false);
    expect(await enviar({ ...DEFAULT_RECOVERY.steps[2], showPlans: false, pixButtons: true }, vencido)).toBe(true);
    expect(api.sendMessage).toHaveBeenCalledTimes(1);
    expect(api.sendMessage.mock.calls[0][2].reply_markup).toBeUndefined();
  });
});
