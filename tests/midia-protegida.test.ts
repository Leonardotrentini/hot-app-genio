import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));

// after() do Next: guarda o callback para o teste decidir se ele "roda" (ou se a função morreu antes)
const afterCbs: (() => Promise<unknown>)[] = [];
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof import("next/server")>()),
  after: (cb: () => Promise<unknown>) => afterCbs.push(cb),
}));

const tgApi = { deleteMessage: vi.fn() };
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api: tgApi }) }));

const { sendLibraryMedia } = await import("@/lib/media/send");
const { sendStep, stepInputSchema, stepPatchSchema, stepView } = await import("@/lib/flow-steps");
const { processarApagamentosVencidos, classificarErro } = await import("@/lib/pending-deletions");

let chat = 1000;
const nextChat = () => ++chat; // chat novo por teste: o throttle de 1 msg/s por chat não atrasa

const fakeApi = () => ({
  sendPhoto: vi.fn().mockResolvedValue({ message_id: 11 }),
  sendVideo: vi.fn().mockResolvedValue({ message_id: 12 }),
  sendDocument: vi.fn().mockResolvedValue({ message_id: 13 }),
  sendMessage: vi.fn().mockResolvedValue({ message_id: 20 }),
  sendMediaGroup: vi.fn().mockResolvedValue([{ message_id: 31 }, { message_id: 32 }]),
  sendAudio: vi.fn(),
  deleteMessage: vi.fn(),
});

const step = (o: Record<string, unknown> = {}) => ({
  id: "s", botId: "b1", gatilho: "apos_start", atrasoMinutos: 0, texto: "oi", midiaId: "m1",
  botoesJson: JSON.stringify([{ tipo: "mostrar_planos" }]), ordem: 0, ativo: true, planIdsJson: "[]", audioUrl: null, ...o,
});

const midia = (tipo = "photo") => [{ id: "m1", botId: "b1", status: "ready", telegramFileId: "FILE", tipo, nomeArquivo: "x" }];

describe("envio da mídia com spoiler e proteção", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    afterCbs.length = 0;
  });

  it("foto com spoiler + proteção: has_spoiler e protect_content só na mídia; botões à parte", async () => {
    const api = fakeApi();
    const kb = { inline_keyboard: [[{ text: "Ver planos", callback_data: "show_plans" }]] };
    const mediaMessageIds: number[] = [];
    const n = await sendLibraryMedia(api as never, 1, [{ tipo: "photo", fileId: "F" }], {
      text: "legenda", replyMarkup: kb as never, spoiler: true, proteger: true, botoesSeparados: true, mediaMessageIds,
    });
    expect(n).toBe(2);
    const extra = api.sendPhoto.mock.calls[0][2];
    expect(extra).toMatchObject({ caption: "legenda", has_spoiler: true, protect_content: true });
    expect(extra.reply_markup).toBeUndefined();
    expect(api.sendMessage).toHaveBeenCalledWith(1, "👇", { parse_mode: "HTML", reply_markup: kb });
    expect(mediaMessageIds).toEqual([11]);
  });

  it("vídeo recebe spoiler; documento não (o Telegram não aceita)", async () => {
    const api = fakeApi();
    await sendLibraryMedia(api as never, 1, [{ tipo: "video", fileId: "V" }], { spoiler: true });
    expect(api.sendVideo.mock.calls[0][2]).toMatchObject({ has_spoiler: true, supports_streaming: true });
    await sendLibraryMedia(api as never, 1, [{ tipo: "document", fileId: "D" }], { spoiler: true, proteger: true });
    expect(api.sendDocument.mock.calls[0][2]).toEqual({ protect_content: true });
  });

  it("álbum: spoiler em cada foto/vídeo e protect_content no grupo", async () => {
    const api = fakeApi();
    const ids: number[] = [];
    await sendLibraryMedia(api as never, 1, [{ tipo: "photo", fileId: "A" }, { tipo: "video", fileId: "B" }], {
      spoiler: true, proteger: true, mediaMessageIds: ids,
    });
    const [, group, extra] = api.sendMediaGroup.mock.calls[0];
    expect(group.every((g: { has_spoiler?: boolean }) => g.has_spoiler)).toBe(true);
    expect(extra).toEqual({ protect_content: true });
    expect(ids).toEqual([31, 32]);
  });

  it("etapa antiga (sem os campos novos) sai igual: botões na mídia, sem spoiler, sem apagar", async () => {
    db.media.findMany.mockResolvedValue(midia());
    const api = fakeApi();
    const ok = await sendStep(api as never, "b1", nextChat(), step());
    expect(ok).toBe(true);
    const extra = api.sendPhoto.mock.calls[0][2];
    expect(extra.reply_markup).toBeDefined();
    expect(extra.has_spoiler).toBeUndefined();
    expect(extra.protect_content).toBeUndefined();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(db.pendingDeletion.create).not.toHaveBeenCalled();
  });

  it("apagar em 25 s: grava a exclusão da mídia (não dos botões) e o after() apaga", async () => {
    db.media.findMany.mockResolvedValue(midia());
    db.pendingDeletion.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "pd1", ...data }));
    const api = fakeApi();
    const c = nextChat();
    const antes = Date.now();
    await sendStep(api as never, "b1", c, step({ spoiler: true, protegerConteudo: true, apagarAposSegundos: 25 }));

    expect(api.sendPhoto.mock.calls[0][2]).toMatchObject({ has_spoiler: true, protect_content: true });
    expect(api.sendPhoto.mock.calls[0][2].reply_markup).toBeUndefined();
    expect(api.sendMessage.mock.calls[0][2].reply_markup).toBeDefined(); // botões continuam no chat
    expect(db.pendingDeletion.create).toHaveBeenCalledTimes(1);
    const data = db.pendingDeletion.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ botId: "b1", chatId: String(c), messageId: 11 });
    const delta = (data.deleteAt as Date).getTime() - antes;
    expect(delta).toBeGreaterThanOrEqual(25_000);
    expect(delta).toBeLessThan(30_000);
    expect(afterCbs).toHaveLength(1);

    // o after() acorda e apaga (sem esperar 25 s de verdade)
    vi.useFakeTimers();
    db.pendingDeletion.updateMany.mockResolvedValue({ count: 1 });
    db.pendingDeletion.findUnique.mockResolvedValue({ id: "pd1", botId: "b1", chatId: String(c), messageId: 11, tentativas: 1 });
    const p = afterCbs[0]();
    await vi.advanceTimersByTimeAsync(30_000);
    await p;
    vi.useRealTimers();
    expect(api.deleteMessage).toHaveBeenCalledWith(String(c), 11);
    expect(db.pendingDeletion.update).toHaveBeenCalledWith({ where: { id: "pd1" }, data: { status: "apagada", erro: null } });
  });

  it("sem mídia, os campos são ignorados", async () => {
    const api = fakeApi();
    await sendStep(api as never, "b1", nextChat(), step({ midiaId: null, spoiler: true, protegerConteudo: true, apagarAposSegundos: 25 }));
    expect(api.sendMessage.mock.calls[0][2]).not.toHaveProperty("protect_content");
    expect(db.pendingDeletion.create).not.toHaveBeenCalled();
  });
});

describe("validação dos campos", () => {
  it("padrões desligados e limites de 5 a 3600 s", () => {
    const d = stepInputSchema.parse({ gatilho: "start" });
    expect(d).toMatchObject({ spoiler: false, protegerConteudo: false, apagarAposSegundos: null });
    expect(stepInputSchema.safeParse({ gatilho: "start", apagarAposSegundos: 4 }).success).toBe(false);
    expect(stepInputSchema.safeParse({ gatilho: "start", apagarAposSegundos: 3601 }).success).toBe(false);
    expect(stepPatchSchema.parse({ apagarAposSegundos: null })).toEqual({ apagarAposSegundos: null });
  });

  it("listar_fluxo devolve os campos (etapa antiga sai desligada)", () => {
    const v = stepView({ ...step(), spoiler: undefined } as never);
    expect(v).toMatchObject({ spoiler: false, protegerConteudo: false, apagarAposSegundos: null });
  });
});

describe("cron de segurança", () => {
  beforeEach(() => vi.clearAllMocks());

  const row = { id: "pd1", botId: "b1", chatId: "555", messageId: 11, tentativas: 1 };

  it("apaga o que venceu quando o after() não rodou (função morreu)", async () => {
    db.pendingDeletion.findMany.mockResolvedValue([{ id: "pd1" }]);
    db.pendingDeletion.updateMany.mockResolvedValue({ count: 1 });
    db.pendingDeletion.findUnique.mockResolvedValue(row);
    db.bot.findUnique.mockResolvedValue({ tokenEnc: "x" });
    tgApi.deleteMessage.mockResolvedValue(true);
    const r = await processarApagamentosVencidos();
    expect(db.pendingDeletion.findMany.mock.calls[0][0].where.deleteAt.lte).toBeInstanceOf(Date);
    expect(tgApi.deleteMessage).toHaveBeenCalledWith("555", 11);
    expect(r).toEqual({ apagadas: 1, erros: 0, repetir: 0 });
  });

  it("não apaga duas vezes: se outro processo já pegou a linha, pula", async () => {
    db.pendingDeletion.findMany.mockResolvedValue([{ id: "pd1" }]);
    db.pendingDeletion.updateMany.mockResolvedValue({ count: 0 });
    await processarApagamentosVencidos();
    expect(tgApi.deleteMessage).not.toHaveBeenCalled();
  });

  it("erros do Telegram não quebram: já apagada → apagada; bloqueou → erro; rede → tenta de novo", async () => {
    db.pendingDeletion.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }, { id: "c" }]);
    db.pendingDeletion.updateMany.mockResolvedValue({ count: 1 });
    db.pendingDeletion.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({ ...row, id: where.id }));
    db.bot.findUnique.mockResolvedValue({ tokenEnc: "x" });
    tgApi.deleteMessage
      .mockRejectedValueOnce({ error_code: 400, description: "Bad Request: message to delete not found" })
      .mockRejectedValueOnce({ error_code: 403, description: "Forbidden: bot was blocked by the user" })
      .mockRejectedValueOnce(new Error("fetch failed"));
    const r = await processarApagamentosVencidos();
    expect(r).toEqual({ apagadas: 1, erros: 1, repetir: 1 });
    const status = db.pendingDeletion.update.mock.calls.map((c) => [c[0].where.id, c[0].data.status]);
    expect(status).toEqual([["a", "apagada"], ["b", "erro"], ["c", "pendente"]]);
  });

  it("classifica chat não encontrado como erro final", () => {
    expect(classificarErro({ error_code: 400, description: "Bad Request: chat not found" }).status).toBe("erro");
  });
});
