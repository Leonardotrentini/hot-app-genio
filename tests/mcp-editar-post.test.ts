import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { tools } = await import("@/lib/mcp/tools");
const { createMcpServer } = await import("@/lib/mcp/protocol");
const server = createMcpServer({ name: "t", version: "0", tools });

async function chamar(name: string, args: unknown) {
  const r = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })) as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { erro: Boolean(r.result.isError), texto: r.result.content[0].text };
}

const post = (o: Record<string, unknown> = {}) => ({
  id: "p", status: "scheduled", mediaType: "none", mediaUrl: null, mediaIdsJson: "[]", botId: "b1", channelId: "c1",
  message: "oi", scheduledAt: new Date(Date.now() + 86_400_000), channel: { title: "Prévias" }, bot: { name: "Bot" }, ...o,
});

describe("MCP: editar_post_canal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.channelPost.findFirst.mockResolvedValue(post());
    db.channelPost.findUnique.mockResolvedValue(post());
    db.channelPost.updateMany.mockResolvedValue({ count: 1 });
    db.channel.findFirst.mockResolvedValue({ id: "c2", botId: "b1", chatId: "-1002" });
  });

  it("muda só o que foi informado e devolve como ficou", async () => {
    const r = await chamar("editar_post_canal", { postId: "p", texto: "novo" });
    expect(r.erro).toBe(false);
    expect(db.channelPost.updateMany.mock.calls[0][0].data).toEqual({ message: "novo" });
    expect(JSON.parse(r.texto).post).toMatchObject({ id: "p", canal: "Prévias" });
  });

  it("horário com e sem fuso = Brasília, e troca de canal", async () => {
    const ano = new Date().getFullYear() + 1;
    for (const h of [`${ano}-01-02T21:00`, `${ano}-01-02T21:00:00-03:00`]) {
      db.channelPost.updateMany.mockClear();
      expect((await chamar("editar_post_canal", { postId: "p", agendarPara: h, channelId: "c2" })).erro).toBe(false);
      expect(db.channelPost.updateMany.mock.calls[0][0].data).toEqual({
        scheduledAt: new Date(`${ano}-01-03T00:00:00Z`), channelId: "c2", botId: "b1",
      });
    }
  });

  it("sem nada para mudar ou post já enviado: erro e nada é gravado", async () => {
    expect((await chamar("editar_post_canal", { postId: "p" })).texto).toMatch(/Informe texto/);
    db.channelPost.findFirst.mockResolvedValue(post({ status: "sent" }));
    const r = await chamar("editar_post_canal", { postId: "p", texto: "x" });
    expect(r.erro).toBe(true);
    expect(r.texto).toMatch(/já saiu/);
    expect(db.channelPost.updateMany).not.toHaveBeenCalled();
  });

  it("listar_posts_canal: texto inteiro no agendado, cortado no enviado", async () => {
    const longo = "a".repeat(500);
    db.channelPost.findMany.mockResolvedValue([post({ message: longo }), post({ message: longo, status: "sent" })]);
    const lista = JSON.parse((await chamar("listar_posts_canal", {})).texto);
    expect(lista.map((p: { texto: string }) => p.texto.length)).toEqual([500, 200]);
  });

  it("aparece em tools/list com os campos", async () => {
    const r = (await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
      result: { tools: { name: string; inputSchema: { properties: object } }[] };
    };
    const t = r.result.tools.find((x) => x.name === "editar_post_canal");
    expect(Object.keys(t!.inputSchema.properties)).toEqual(["postId", "texto", "agendarPara", "channelId", "botoes"]);
  });
});
