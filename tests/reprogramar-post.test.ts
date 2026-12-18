import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { reschedulePost } = await import("@/lib/channel-posts");
const { tools } = await import("@/lib/mcp/tools");
const { createMcpServer } = await import("@/lib/mcp/protocol");
const reprogramarRoute = await import("@/app/api/channel-posts/reprogramar/route");

const amanha = () => new Date(Date.now() + 86_400_000);

const enviado = (o: Record<string, unknown> = {}) => ({
  id: "p1", status: "sent", botId: "b1", channelId: "c1", message: "texto original", mediaType: "video", mediaUrl: null,
  mediaIdsJson: '["m1"]', telegramMessageIdsJson: "[55]", sentAt: new Date("2026-12-15T12:00:00Z"),
  bot: { tokenEnc: "x", vaultChatId: "-100cofre" }, channel: { chatId: "-100canal", title: "VIP" }, ...o,
});

function apiFalsa(fwd: object | Error = { message_id: 9, video: { file_id: "FILE_VIDEO" } }) {
  return {
    forwardMessage: vi.fn(async () => {
      if (fwd instanceof Error) throw fwd;
      return fwd as { message_id: number };
    }),
    deleteMessage: vi.fn(async () => true),
  };
}

describe("reprogramar post já enviado", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.channelPost.findUnique.mockResolvedValue(enviado());
    db.channelPost.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "novo", ...data }));
    db.media.findMany.mockResolvedValue([{ id: "m1" }]);
  });

  it("mídia ainda na Biblioteca: novo post agendado igual, original intacto", async () => {
    const quando = amanha();
    const api = apiFalsa();
    const r = await reschedulePost({ postId: "p1", quando }, { api });
    expect(db.channelPost.create.mock.calls[0][0].data).toEqual({
      botId: "b1", channelId: "c1", message: "texto original", mediaUrl: null, mediaType: "video",
      mediaIdsJson: '["m1"]', status: "scheduled", scheduledAt: quando,
    });
    expect(r.novo).toMatchObject({ id: "novo", midia: "Biblioteca", canal: "VIP" });
    expect(api.forwardMessage).not.toHaveBeenCalled();
    expect(db.channelPost.update).not.toHaveBeenCalled();
    expect(db.channelPost.delete).not.toHaveBeenCalled();
  });

  it("mídia apagada da Biblioteca: recupera do canal pelo cofre e apaga a cópia do cofre", async () => {
    db.media.findMany.mockResolvedValue([]);
    const api = apiFalsa();
    const r = await reschedulePost({ postId: "p1", quando: amanha(), texto: "novo texto" }, { api });
    expect(api.forwardMessage).toHaveBeenCalledWith("-100cofre", "-100canal", 55, { disable_notification: true });
    expect(api.deleteMessage).toHaveBeenCalledWith("-100cofre", 9);
    expect(db.channelPost.create.mock.calls[0][0].data).toMatchObject({
      message: "novo texto", mediaUrl: "FILE_VIDEO", mediaType: "video", mediaIdsJson: "[]",
    });
    expect(r.novo.midia).toBe("recuperada do canal");
  });

  it("foto recuperada usa o maior tamanho", async () => {
    db.media.findMany.mockResolvedValue([]);
    const api = apiFalsa({ message_id: 9, photo: [{ file_id: "P" }, { file_id: "GRANDE" }] });
    await reschedulePost({ postId: "p1", quando: amanha() }, { api });
    expect(db.channelPost.create.mock.calls[0][0].data).toMatchObject({ mediaUrl: "GRANDE", mediaType: "photo" });
  });

  it("post apagado do canal: erro claro e nada é criado", async () => {
    db.media.findMany.mockResolvedValue([]);
    const api = apiFalsa(new Error("Bad Request: message to forward not found"));
    await expect(reschedulePost({ postId: "p1", quando: amanha() }, { api })).rejects.toThrow(/não existe mais no canal/);
    expect(db.channelPost.create).not.toHaveBeenCalled();
  });

  it("recusa: horário passado, post ainda agendado, álbum sem mídia e mídia para canal de outro bot", async () => {
    const api = apiFalsa();
    await expect(reschedulePost({ postId: "p1", quando: new Date(Date.now() - 3_600_000) }, { api })).rejects.toThrow(/já passou/);

    db.channelPost.findUnique.mockResolvedValue(enviado({ status: "scheduled" }));
    await expect(reschedulePost({ postId: "p1", quando: amanha() }, { api })).rejects.toThrow(/editar_post_canal/);

    db.channelPost.findUnique.mockResolvedValue(enviado({ mediaType: "album", mediaIdsJson: '["m1","m2"]', telegramMessageIdsJson: "[1,2]" }));
    db.media.findMany.mockResolvedValue([]);
    await expect(reschedulePost({ postId: "p1", quando: amanha() }, { api })).rejects.toThrow(/Álbum/);

    db.channelPost.findUnique.mockResolvedValue(enviado());
    db.media.findMany.mockResolvedValue([{ id: "m1" }]);
    db.channel.findUnique.mockResolvedValue({ id: "c9", botId: "b2", chatId: "-100outro", title: "Outro", bot: { tokenEnc: "y", vaultChatId: null } });
    await expect(reschedulePost({ postId: "p1", quando: amanha(), channelId: "c9" }, { api })).rejects.toThrow(/canal-cofre/);
    expect(db.channelPost.create).not.toHaveBeenCalled();
  });

  it("canal de outro bot: copia a mídia para o cofre do bot novo", async () => {
    db.media.findMany.mockResolvedValue([{ id: "m1", telegramFileId: "FILE_B1" }]);
    db.channel.findUnique.mockResolvedValue({
      id: "c9", botId: "b2", chatId: "-100outro", title: "Outro", bot: { tokenEnc: "tok2", vaultChatId: "-100cofre2" },
    });
    const transfer = vi.fn(async () => "FILE_B2");
    const r = await reschedulePost({ postId: "p1", quando: amanha(), channelId: "c9" }, { api: apiFalsa(), transfer });
    expect(transfer).toHaveBeenCalledWith({ fromTokenEnc: "x", toTokenEnc: "tok2", toVaultChatId: "-100cofre2", fileId: "FILE_B1", tipo: "video" });
    expect(db.channelPost.create.mock.calls[0][0].data).toMatchObject({
      botId: "b2", channelId: "c9", mediaUrl: "FILE_B2", mediaType: "video", mediaIdsJson: "[]",
    });
    expect(r.novo.midia).toMatch(/copiada/);

    // erro da cópia (arquivo acima de 20 MB) chega ao usuário e nada é criado
    db.channelPost.create.mockClear();
    const falha = vi.fn(async () => {
      throw new Error("O Telegram só deixa o bot baixar arquivos de até 20 MB");
    });
    await expect(reschedulePost({ postId: "p1", quando: amanha(), channelId: "c9" }, { transfer: falha })).rejects.toThrow(/20 MB/);
    expect(db.channelPost.create).not.toHaveBeenCalled();
  });

  it("post com link já enviado usa o link (vale em qualquer bot), sem recuperar do canal", async () => {
    const link = "https://abc.supabase.co/storage/v1/object/public/previas-media/x.mp4";
    db.channelPost.findUnique.mockResolvedValue(enviado({ mediaIdsJson: "[]", mediaUrl: link }));
    db.channel.findUnique.mockResolvedValue({ id: "c9", botId: "b2", chatId: "-100outro", title: "Outro", bot: { tokenEnc: "y", vaultChatId: null } });
    const api = apiFalsa();
    const transfer = vi.fn();
    await reschedulePost({ postId: "p1", quando: amanha(), channelId: "c9" }, { api, transfer });
    expect(api.forwardMessage).not.toHaveBeenCalled();
    expect(transfer).not.toHaveBeenCalled();
    expect(db.channelPost.create.mock.calls[0][0].data).toMatchObject({ botId: "b2", mediaUrl: link, mediaType: "video" });
  });

  it("post só de texto vai para outro canal (inclusive de outro bot)", async () => {
    db.channelPost.findUnique.mockResolvedValue(enviado({ mediaType: "none", mediaIdsJson: "[]" }));
    db.channel.findUnique.mockResolvedValue({ id: "c9", botId: "b2", chatId: "-100outro", title: "Outro" });
    const r = await reschedulePost({ postId: "p1", quando: amanha(), channelId: "c9" }, { api: apiFalsa() });
    expect(db.channelPost.create.mock.calls[0][0].data).toMatchObject({ botId: "b2", channelId: "c9", mediaType: "none" });
    expect(r.novo.canal).toBe("Outro");
  });

  it("MCP: reprogramar_post aparece com os campos e interpreta horário de Brasília", async () => {
    const server = createMcpServer({ name: "t", version: "0", tools });
    const lista = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
      result: { tools: { name: string; inputSchema: { properties: object; required?: string[] } }[] };
    };
    const t = lista.result.tools.find((x) => x.name === "reprogramar_post");
    expect(Object.keys(t!.inputSchema.properties)).toEqual(["postId", "agendarPara", "texto", "channelId", "botoes"]);
    expect(t!.inputSchema.required).toEqual(["postId", "agendarPara"]);

    const ano = new Date().getFullYear() + 1;
    const r = (await server.handle({
      jsonrpc: "2.0", id: 2, method: "tools/call",
      params: { name: "reprogramar_post", arguments: { postId: "p1", agendarPara: `${ano}-01-02T21:00` } },
    })) as { result: { isError?: boolean } };
    expect(r.result.isError).toBeFalsy();
    expect(db.channelPost.create.mock.calls[0][0].data.scheduledAt).toEqual(new Date(`${ano}-01-03T00:00:00Z`));
  });

  it("rota do painel: reprograma, e recusa post ou canal fora do alcance", async () => {
    const ano = new Date().getFullYear() + 1;
    const req = (body: object) =>
      new Request("http://x/api/channel-posts/reprogramar", { method: "POST", body: JSON.stringify(body) });

    db.channelPost.findFirst.mockResolvedValue({ id: "p1" });
    const ok = await reprogramarRoute.POST(req({ id: "p1", scheduledAt: `${ano}-01-02T21:00` }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).novo.id).toBe("novo");
    expect(db.channelPost.create.mock.calls[0][0].data.scheduledAt).toEqual(new Date(`${ano}-01-03T00:00:00Z`));

    db.channel.findFirst.mockResolvedValue(null);
    expect((await reprogramarRoute.POST(req({ id: "p1", scheduledAt: `${ano}-01-02T21:00`, channelId: "x" }))).status).toBe(404);

    db.channelPost.findFirst.mockResolvedValue(null);
    expect((await reprogramarRoute.POST(req({ id: "p1", scheduledAt: `${ano}-01-02T21:00` }))).status).toBe(404);
    expect((await reprogramarRoute.POST(req({ id: "p1" }))).status).toBe(400);

    db.channelPost.findFirst.mockResolvedValue({ id: "p1" });
    const passado = await reprogramarRoute.POST(req({ id: "p1", scheduledAt: "2020-01-01T10:00" }));
    expect(passado.status).toBe(400);
    expect((await passado.json()).error).toMatch(/já passou/);
  });

  it("rota do painel: postar agora cria a cópia e envia na hora", async () => {
    const req = (body: object) =>
      new Request("http://x/api/channel-posts/reprogramar", { method: "POST", body: JSON.stringify(body) });
    db.channelPost.findFirst.mockResolvedValue({ id: "p1" });
    // envio simulado: a cópia "novo" já consta como enviada
    db.channelPost.updateMany.mockResolvedValue({ count: 0 });
    db.channelPost.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
      where.id === "novo" ? { id: "novo", status: "sent", sentAt: new Date() } : enviado(),
    );
    const r = await reprogramarRoute.POST(req({ id: "p1", sendNow: true }));
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.enviadoAgora).toBe(true);
    expect(d.novo.status).toBe("sent");
    const criado = db.channelPost.create.mock.calls[0][0].data.scheduledAt as Date;
    expect(Math.abs(criado.getTime() - Date.now())).toBeLessThan(5000);

    expect((await reprogramarRoute.POST(req({ id: "p1" }))).status).toBe(400);
  });
});
