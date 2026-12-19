import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = { ...fakePrisma(), inviteLink: { create: vi.fn() } };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn(), sendPhoto: vi.fn(), sendVideo: vi.fn(), sendDocument: vi.fn(), sendMediaGroup: vi.fn(), unbanChatMember: vi.fn() };
vi.mock("@/lib/telegram", () => ({
  createTelegramClient: () => ({ api }),
  createChannelInvite: async () => ({ invite_link: "https://t.me/+convite" }),
  kickMember: vi.fn(),
}));
const grantMembership = vi.fn<(input: Record<string, unknown>) => Promise<{ id: string }>>(async () => ({ id: "mb1" }));
vi.mock("@/lib/memberships", () => ({ grantMembership }));
vi.mock("@/lib/vault", () => ({ assertNotVaultChannels: async () => undefined }));

const { deliverPlanAccess } = await import("@/lib/delivery");
const { entregarBonus, validarBonus, limparBonus } = await import("@/lib/bonus-entrega");
const { bonusVazio, lerBonus } = await import("@/lib/bonus");
const { mensagemComLinks } = await import("@/lib/mensagem-entrega");

const b = (o: object) => ({ ...bonusVazio(), nome: "Pack", ...o });
const pedido = (...bonus: object[]) => ({
  botId: "b1",
  telegramUserId: "55",
  bot: { tokenEnc: "t" },
  plan: { id: "plano123", durationDays: 7, bonusJson: JSON.stringify(bonus) },
});
const textos = () => api.sendMessage.mock.calls.map((c) => c[1] as string);

beforeEach(() => {
  // reset: tira também os mockImplementationOnce que sobraram
  for (const f of Object.values(api)) f.mockReset().mockResolvedValue({ message_id: 1 });
  grantMembership.mockClear();
  db.channel.findUnique.mockResolvedValue({ id: "c2", botId: "b1", chatId: "-100", title: "Extra" });
  db.media.findMany.mockResolvedValue([{ id: "m1", botId: "b1", status: "ready", telegramFileId: "F", tipo: "photo", nomeArquivo: "a" }]);
});

describe("entrega do plano", () => {
  const plano = (deliveryMessage: string | null) => {
    db.plan.findUnique.mockResolvedValue({
      id: "plano123", name: "VIP", deliveryType: "channel", deliveryMessage, channelId: "c1", extraChannelIdsJson: "[]",
      durationDays: 7, accessMethod: "invite_link", bot: { id: "b1", tokenEnc: "t" },
    });
    db.channel.findMany.mockResolvedValue([{ id: "c1", botId: "b1", chatId: "-200", title: "Tamires | VIP" }]);
    return deliverPlanAccess({ botId: "b1", planId: "plano123", telegramUserId: "55" });
  };
  it("mensagem personalizada vai com o link do canal", async () => {
    await plano("Seja bem vindo! 🔥");
    expect(textos()[0]).toContain("Seja bem vindo! 🔥");
    expect(textos()[0]).toContain("https://t.me/+convite");
  });
  it("sem mensagem, usa o texto padrão com o link", async () => {
    await plano(null);
    expect(textos()[0]).toMatch(/Pagamento aprovado[\s\S]*https:\/\/t\.me\/\+convite/);
  });
  it("formatação inválida não deixa o cliente sem o link", async () => {
    api.sendMessage.mockRejectedValueOnce(new Error("Bad Request: can't parse entities"));
    await plano("amo vc <3");
    expect(textos()[1]).toContain("https://t.me/+convite");
    expect(api.sendMessage.mock.calls[1][2]).toBeUndefined();
  });
  it("não repete link que já está na mensagem", () => {
    expect(mensagemComLinks("veja https://x.y", "", [{ titulo: "T", url: "https://x.y" }])).toBe("veja https://x.y");
  });
});

describe("entrega dos bônus", () => {
  it("privado: só texto, ou a mídia com a legenda", async () => {
    await entregarBonus(pedido(b({ mensagem: "Aproveita 😈" }), b({ nome: "Foto", midiaIds: ["m1"] })));
    expect(textos()[0]).toBe("🎁 <b>Bônus: Pack</b>\n\nAproveita 😈");
    expect(api.sendPhoto).toHaveBeenCalledWith(55, "F", expect.objectContaining({ caption: "🎁 <b>Bônus: Foto</b>" }));
  });
  it("link e canal mandam o endereço; canal dura o mesmo que o plano", async () => {
    await entregarBonus(pedido(b({ entrega: "link", link: "https://drive/x" }), b({ entrega: "canal", canalId: "c2" })));
    expect(textos()[0]).toContain("https://drive/x");
    expect(textos()[1]).toContain("https://t.me/+convite");
    expect(grantMembership.mock.calls[0][0]).toMatchObject({ channelId: "c2", durationDays: 7, bonus: true, planId: null });
  });
  it("manual avisa o cliente e fica pendente", async () => {
    expect(await entregarBonus(pedido(b({ entrega: "manual" })))).toEqual({ manuais: ["Pack"], falhas: [] });
    expect(textos()[0]).toContain("no privado em breve");
  });
  it("bônus com falha não impede os outros", async () => {
    api.sendMessage.mockRejectedValueOnce(new Error("rede"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await entregarBonus(pedido(b({ nome: "A", mensagem: "a" }), b({ nome: "B", mensagem: "b" })));
    expect(r.falhas).toEqual(["A"]);
    expect(textos()).toHaveLength(2);
  });
  it("várias mídias vão num álbum, na ordem; documento sai separado", async () => {
    const m = (id: string, tipo: string) => ({ id, botId: "b1", status: "ready", telegramFileId: id.toUpperCase(), tipo, nomeArquivo: id });
    db.media.findMany.mockResolvedValue([m("v1", "video"), m("v2", "video"), m("d1", "document")]);
    await entregarBonus(pedido(b({ midiaIds: ["v2", "d1", "v1"] })));
    const album = api.sendMediaGroup.mock.calls[0][1];
    expect(album.map((x: { media: string }) => x.media)).toEqual(["V2", "V1"]);
    expect(album[0].caption).toContain("Bônus: Pack");
    expect(album[1].caption).toBeUndefined();
    expect(api.sendDocument).toHaveBeenCalledTimes(1);
  });
  it("bônus salvo no formato antigo (uma mídia) continua valendo", () => {
    expect(lerBonus('[{"nome":"A","entrega":"privado","midiaId":"m1"}]')[0].midiaIds).toEqual(["m1"]);
  });
  it("plano sem bônus não envia nada", async () => {
    await entregarBonus(pedido());
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});

describe("validação", () => {
  const p = { botId: "b1", channelId: "c1" };
  it("recusa incompleto, canal do próprio plano, canal e mídia de outro bot", async () => {
    await expect(validarBonus([b({})], p)).rejects.toThrow(/mensagem ou uma mídia/);
    await expect(validarBonus([b({ entrega: "link", link: "drive" })], p)).rejects.toThrow(/https/);
    await expect(validarBonus([b({ entrega: "canal", canalId: "c1" })], p)).rejects.toThrow(/já é o do plano/);
    await expect(validarBonus([b({ entrega: "canal", canalId: "c2" })], { botId: "b2" })).rejects.toThrow(/não pertence/);
    await expect(validarBonus([b({ midiaIds: ["m1"] })], { botId: "b2" })).rejects.toThrow(/outro bot/);
    await expect(validarBonus([b({ midiaIds: ["m1"] }), b({ entrega: "canal", canalId: "c2" })], p)).resolves.toBeUndefined();
  });
  it("guarda só o campo da entrega escolhida e lê JSON inválido como vazio", () => {
    expect(limparBonus([b({ entrega: "link", link: "https://x", midiaIds: ["m1"], canalId: "c2" })])[0]).toMatchObject({ link: "https://x", midiaIds: [], canalId: null });
    expect(lerBonus("{oi")).toEqual([]);
    expect(lerBonus(null)).toEqual([]);
  });
});
