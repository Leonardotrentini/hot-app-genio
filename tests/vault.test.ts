import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const vault = await import("@/lib/vault");
type VaultApi = import("@/lib/vault").VaultApi;
const { importFromUrl } = await import("@/lib/media/library");

const ADMIN = { status: "administrator", can_post_messages: true, can_delete_messages: true, can_invite_users: true };

function fakeApi(over: Partial<VaultApi> = {}): VaultApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    getMe: vi.fn(async () => ({ id: 42 })),
    getChat: vi.fn(async (chatId: string) => ({ id: Number(chatId), type: "channel", title: "Cofre Teste" })),
    getChatMember: vi.fn(async () => ADMIN),
    sendMessage: vi.fn(async () => ({ message_id: 7 })),
    deleteMessage: vi.fn(async () => true),
    ...over,
  } as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.channel.findMany.mockResolvedValue([]);
  db.plan.findMany.mockResolvedValue([]);
  db.membership.count.mockResolvedValue(0);
  db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: null, vaultStatus: null });
});

describe("detecção via my_chat_member", () => {
  it("adicionado como admin: grava o chat com as permissões", async () => {
    await vault.recordChatMember("b1", { id: -100111, type: "channel", title: "Meu cofre" }, ADMIN);
    const args = db.detectedChat.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ botId_chatId: { botId: "b1", chatId: "-100111" } });
    expect(args.create).toMatchObject({
      title: "Meu cofre",
      type: "channel",
      botStatus: "administrator",
      canPostMessages: true,
      canDeleteMessages: true,
      canInviteUsers: true,
    });
  });

  it("promovido (member → administrator): atualiza status e permissões", async () => {
    await vault.recordChatMember("b1", { id: -100111, type: "supergroup", title: "Grupo" }, { status: "member" });
    expect(db.detectedChat.upsert.mock.calls[0][0].update).toMatchObject({ botStatus: "member", canPostMessages: false });
    await vault.recordChatMember("b1", { id: -100111, type: "supergroup", title: "Grupo" }, {
      status: "administrator",
      can_delete_messages: true,
    });
    // em grupo, admin pode postar mesmo sem o campo can_post_messages
    expect(db.detectedChat.upsert.mock.calls[1][0].update).toMatchObject({
      botStatus: "administrator",
      canPostMessages: true,
      canDeleteMessages: true,
    });
  });

  it("removido do cofre: atualiza o status, marca o cofre como quebrado e registra alerta", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100111", vaultStatus: "ok" });
    await vault.recordChatMember("b1", { id: -100111, type: "channel", title: "Meu cofre" }, { status: "left" });
    expect(db.detectedChat.upsert.mock.calls[0][0].update).toMatchObject({ botStatus: "left", canPostMessages: false });
    expect(db.bot.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "b1" }, data: expect.objectContaining({ vaultStatus: "quebrado" }) }),
    );
    expect(db.auditLog.create.mock.calls[0][0].data).toMatchObject({ botId: "b1", action: vault.VAULT_ALERT_ACTION });
  });

  it("removido de um chat que não é cofre: não mexe no cofre", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100999", vaultStatus: "ok" });
    await vault.recordChatMember("b1", { id: -100111, type: "channel", title: "Outro" }, { status: "kicked" });
    expect(db.bot.update).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });
});

describe("definir_canal_cofre", () => {
  it("resolve pelo título entre os chats detectados, valida e faz o teste de envio + remoção", async () => {
    db.detectedChat.findMany.mockResolvedValue([
      { chatId: "-100111", title: "Cofre Prévias" },
      { chatId: "-100222", title: "Canal de Vendas" },
    ]);
    const api = fakeApi();
    const r = await vault.setVaultChannel({ botId: "b1", titulo: "cofre prévias" }, api);
    expect(r).toMatchObject({ ok: true, cofre: { chatId: "-100111", status: "ok" } });
    expect(api.sendMessage).toHaveBeenCalledWith("-100111", expect.any(String), expect.anything());
    expect(api.deleteMessage).toHaveBeenCalledWith("-100111", 7);
    expect(db.bot.update.mock.calls[0][0].data).toMatchObject({ vaultChatId: "-100111", vaultStatus: "ok" });
  });

  it("título ambíguo: erro claro listando as opções", async () => {
    db.detectedChat.findMany.mockResolvedValue([
      { chatId: "-1", title: "Cofre A" },
      { chatId: "-2", title: "Cofre B" },
    ]);
    await expect(vault.setVaultChannel({ botId: "b1", titulo: "cofre" }, fakeApi())).rejects.toThrow(/Mais de um chat/);
  });

  it("falha no teste real: não salva e devolve o erro do Telegram", async () => {
    const api = fakeApi({ deleteMessage: vi.fn(async () => Promise.reject({ description: "Bad Request: message can't be deleted" })) });
    await expect(vault.setVaultChannel({ botId: "b1", chatId: "-100111" }, api)).rejects.toThrow(/message can't be deleted/);
    expect(db.bot.update).not.toHaveBeenCalled();
  });

  it("sem permissão de apagar: recusa", async () => {
    const api = fakeApi({ getChatMember: vi.fn(async () => ({ status: "administrator", can_post_messages: true })) });
    await expect(vault.setVaultChannel({ botId: "b1", chatId: "-100111" }, api)).rejects.toThrow(/apagar/);
  });
});

describe("canal de venda não pode ser cofre", () => {
  it("bloqueia no cadastro", async () => {
    db.channel.findMany.mockResolvedValue([{ id: "ch1", title: "VIP" }]);
    db.plan.findMany.mockResolvedValue([{ name: "VIP 30 dias" }]);
    const api = fakeApi();
    await expect(vault.setVaultChannel({ botId: "b1", chatId: "-100111" }, api)).rejects.toThrow(
      /esse canal tem clientes; use um canal privado separado/,
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(db.bot.update).not.toHaveBeenCalled();
  });

  it("bloqueia também na importação", async () => {
    db.bot.findUnique.mockResolvedValue({ id: "b1", vaultChatId: "-100111", vaultStatus: "ok" });
    db.channel.findMany.mockResolvedValue([{ id: "ch1", title: "VIP" }]);
    db.membership.count.mockResolvedValue(3);
    await expect(
      importFromUrl({ botId: "b1", url: "https://drive.google.com/drive/folders/X" }, vi.fn()),
    ).rejects.toThrow(/canal de venda/);
  });
});

describe("cofre quebrado bloqueia a importação", () => {
  it("recusa com o motivo e não lista o Drive", async () => {
    db.bot.findUnique.mockResolvedValue({
      id: "b1",
      vaultChatId: "-100111",
      vaultStatus: "quebrado",
      vaultError: "o bot não é administrador do chat (status: left)",
    });
    const fetchFn = vi.fn();
    await expect(
      importFromUrl({ botId: "b1", url: "https://drive.google.com/drive/folders/X" }, fetchFn),
    ).rejects.toThrow(/Cofre quebrado.*status: left/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("verificar_cofres", () => {
  it("valida todos os cofres e devolve o relatório (ok e quebrado)", async () => {
    db.bot.findMany.mockResolvedValue([
      { id: "b1", name: "A", username: "a_bot", vaultChatId: "-1001" },
      { id: "b2", name: "B", username: "b_bot", vaultChatId: "-1002" },
    ]);
    db.bot.findUnique.mockResolvedValue({ vaultStatus: "ok", vaultChatId: "-1002" });
    const apis: Record<string, VaultApi> = {
      b1: fakeApi(),
      b2: fakeApi({ getChatMember: vi.fn(async () => ({ status: "left" })) }),
    };
    const r = await vault.verifyAllVaults({ apiFor: async (id) => apis[id] });
    expect(r).toMatchObject({ verificados: 2, quebrados: 1 });
    expect(r.cofres[0]).toMatchObject({ bot: "@a_bot", status: "ok", cofre: "Cofre Teste" });
    expect(r.cofres[1]).toMatchObject({ bot: "@b_bot", status: "quebrado" });
    expect(r.cofres[1].erro).toMatch(/não é administrador/);
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("modo diário: só busca cofres não verificados nas últimas 24h", async () => {
    db.bot.findMany.mockResolvedValue([]);
    await vault.verifyAllVaults({ olderThanMs: 24 * 3600_000 });
    expect(db.bot.findMany.mock.calls[0][0].where.OR).toEqual([
      { vaultCheckedAt: null },
      { vaultCheckedAt: { lt: expect.any(Date) } },
    ]);
  });
});

describe("cofre nunca é canal de entrega", () => {
  const plansRoute = () => import("@/app/api/plans/route");
  const planRoute = () => import("@/app/api/plans/[id]/route");
  const post = (body: unknown) =>
    new Request("http://x/api/plans", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

  beforeEach(() => {
    db.bot.findMany.mockResolvedValue([{ vaultChatId: "-100COFRE" }]);
    db.channel.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
      (where.id?.in || []).map((id) => ({ id, chatId: id === "chCofre" ? "-100COFRE" : "-100VENDA", title: id === "chCofre" ? "Cofre VIP" : "VIP" })),
    );
  });

  it("assertNotVaultChannels recusa o canal que é cofre e aceita os outros", async () => {
    await expect(vault.assertNotVaultChannels(["chCofre"])).rejects.toThrow(/canal-cofre/);
    await expect(vault.assertNotVaultChannels(["chVenda", null])).resolves.toBeUndefined();
  });

  it("criar_plano (POST /api/plans) com canal-cofre → 400 e nada é criado", async () => {
    const { POST } = await plansRoute();
    const res = await POST(post({ botId: "b1", name: "VIP", priceCents: 1590, channelId: "chCofre", syncAmploPay: false }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/canal-cofre/);
    expect(db.plan.create).not.toHaveBeenCalled();
  });

  it("criar_plano com cofre como canal extra também é recusado", async () => {
    const { POST } = await plansRoute();
    const res = await POST(post({ botId: "b1", name: "VIP", priceCents: 1590, channelId: "chVenda", extraChannelIds: ["chCofre"], syncAmploPay: false }));
    expect(res.status).toBe(400);
  });

  it("atualizar_plano (PATCH /api/plans/:id) com canal-cofre → 400 e nada é alterado", async () => {
    const { PATCH } = await planRoute();
    const req = new Request("http://x/api/plans/p1", { method: "PATCH", body: JSON.stringify({ channelId: "chCofre" }) });
    const res = await PATCH(req, { params: Promise.resolve({ id: "p1" }) });
    expect(res.status).toBe(400);
    expect(db.plan.update).not.toHaveBeenCalled();
  });
});
