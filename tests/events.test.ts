import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const ev = await import("@/lib/events");
const { markBlocked } = await import("@/lib/flow-steps");

const criados = () => db.event.create.mock.calls.map((c) => (c[0] as { data: Record<string, unknown> }).data);

beforeEach(() => vi.clearAllMocks());

describe("payload do /start", () => {
  it("lê o código depois do /start", () => {
    expect(ev.parseStartPayload("/start p_abc123")).toBe("p_abc123");
    expect(ev.parseStartPayload("/start@thayna_bot previas")).toBe("previas");
  });
  it("sem código ou texto estranho", () => {
    expect(ev.parseStartPayload("/start")).toBeNull();
    expect(ev.parseStartPayload("oi")).toBeNull();
    expect(ev.parseStartPayload("/start <script>")).toBe("script");
  });
  it("post ↔ origem", () => {
    expect(ev.postIdFromOrigem(ev.postOrigem("ck123"))).toBe("ck123");
    expect(ev.postIdFromOrigem("previas")).toBeNull();
  });
});

describe("links do post com o código do post", () => {
  it("troca previas/previa/vazio pelo id do post", () => {
    const msg =
      'oi <a href="https://t.me/thayna_bot?start=previas">vem</a> e <a href="https://t.me/outro_bot?start=previa">aqui</a> https://t.me/x_bot?start=';
    expect(ev.tagPostLinks(msg, "P1")).toBe(
      'oi <a href="https://t.me/thayna_bot?start=p_P1">vem</a> e <a href="https://t.me/outro_bot?start=p_P1">aqui</a> https://t.me/x_bot?start=p_P1',
    );
  });
  it("não mexe em payload personalizado nem em link sem start", () => {
    const msg = '<a href="https://t.me/thayna_bot?start=promo_natal">x</a> https://t.me/canal';
    expect(ev.tagPostLinks(msg, "P1")).toBe(msg);
  });
});

describe("gravação", () => {
  it("erro ao gravar evento não derruba nada", async () => {
    db.event.create.mockRejectedValueOnce(new Error("tabela não existe"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(ev.registrarEvento({ tipo: "start", botId: "b" })).resolves.toBeUndefined();
    spy.mockRestore();
  });

  it("\"Gerenciar bot\" do x1 não conta como start", async () => {
    await ev.registrarStart({ botId: "b", telegramUserId: "42", text: "/start bizChat123" });
    expect(db.event.create).not.toHaveBeenCalled();
  });

  it("start de post: grava origem, post e canal; origem vira Lead.source só no 1º toque", async () => {
    db.channelPost.findUnique.mockResolvedValue({ channelId: "C1" });
    await ev.registrarStart({ botId: "b", telegramUserId: "42", text: "/start p_P9" });
    expect(db.lead.updateMany).toHaveBeenCalledWith({
      where: { botId: "b", telegramUserId: "42", source: null },
      data: { source: "p_P9" },
    });
    expect(criados()[0]).toMatchObject({ tipo: "start", origem: "p_P9", postId: "P9", channelId: "C1" });
  });

  it("start sem código: evento sem origem e Lead.source intocado", async () => {
    await ev.registrarStart({ botId: "b", telegramUserId: "42", text: "/start" });
    expect(db.lead.updateMany).not.toHaveBeenCalled();
    expect(criados()[0]).toMatchObject({ tipo: "start", origem: null, postId: null });
  });

  it("pix pago herda origem e etapa do pix gerado", async () => {
    db.event.findFirst.mockResolvedValue({ origem: "p_P9", stepId: "S3" });
    const createdAt = new Date("2026-12-12T10:00:00Z");
    await ev.registrarPixPago({
      id: "O1", botId: "b", telegramUserId: "42", amountCents: 1990, type: "principal", planId: "PL",
      createdAt, paidAt: new Date("2026-12-12T10:07:00Z"),
    });
    expect(criados()[0]).toMatchObject({ tipo: "pix_pago", orderId: "O1", valorCents: 1990, origem: "p_P9", stepId: "S3" });
    expect(JSON.parse(criados()[0].metaJson as string)).toMatchObject({ minutosAtePagar: 7 });
  });

  it("reações: acha o post pelo message_id e soma o total", async () => {
    db.channel.findFirst.mockResolvedValue({ id: "C1" });
    db.channelPost.findMany.mockResolvedValue([
      { id: "P1", telegramMessageIdsJson: "[10]" },
      { id: "P2", telegramMessageIdsJson: "[20,21]" },
    ]);
    await ev.registrarReacoes("b", {
      chat: { id: -100 },
      message_id: 21,
      reactions: [
        { type: { type: "emoji", emoji: "🔥" }, total_count: 5 },
        { type: { type: "emoji", emoji: "❤" }, total_count: 2 },
      ],
    });
    expect(criados()[0]).toMatchObject({ tipo: "post_reacoes", postId: "P2", channelId: "C1", quantidade: 7 });
  });

  it("bloqueio só gera evento na primeira vez", async () => {
    db.lead.updateMany.mockResolvedValueOnce({ count: 1 });
    await markBlocked("b", "42");
    db.lead.updateMany.mockResolvedValueOnce({ count: 0 });
    await markBlocked("b", "42");
    expect(criados().filter((e) => e.tipo === "bloqueou_bot")).toHaveLength(1);
  });
});
