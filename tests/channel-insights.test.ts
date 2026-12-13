import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const ci = await import("@/lib/channel-insights");

const periodo = { desde: new Date("2026-12-01T03:00:00Z"), ate: new Date("2026-12-08T02:59:59Z") };
const canal = { id: "C1", title: "Prévias", botId: "B1", chatId: "-1001", isActive: true, bot: { username: "previas_bot", name: "Prévias" } };

function post(id: string, sentAt: string, extra: Record<string, unknown> = {}) {
  return { id, botId: "B1", channelId: "C1", message: 'Oi <a href="https://t.me/x_bot?start=p_' + id + '">vem</a>', mediaType: "library", mediaIdsJson: '["M1"]', sentAt: new Date(sentAt), ...extra };
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of Object.values(db)) {
    if (typeof m === "object" && "findMany" in m) {
      (m.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.groupBy as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
    }
  }
  db.bot.findMany.mockResolvedValue([{ vaultChatId: "-100cofre" }]);
  db.channel.findMany.mockResolvedValue([canal]);
});

describe("insights dos canais", () => {
  it("exclui o canal-cofre da lista", async () => {
    await ci.canaisDosBots(["B1"]);
    expect(db.channel.findMany.mock.calls[0][0].where.chatId).toEqual({ notIn: ["-100cofre"] });
  });

  it("soma por post: reações (último total por mensagem), /start, PIX e vendas pelo código do post", async () => {
    // 21h BRT de quarta (00h UTC de quinta)
    const posts = [post("P1", "2026-12-03T00:10:00Z"), post("P2", "2026-12-03T15:00:00Z", { mediaIdsJson: "[]", mediaType: "none", message: "só texto" })];
    db.channelPost.findMany.mockImplementation(async (args: { where: { status?: unknown; sentAt?: unknown } }) =>
      args.where.sentAt && (args.where.sentAt as { gte?: Date }).gte ? posts : [{ id: "OLD", mediaIdsJson: '["M1"]', sentAt: new Date("2026-11-01") }, posts[0]],
    );
    db.event.findMany.mockImplementation(async (args: { where: { tipo: unknown } }) => {
      if (args.where.tipo === "post_reacoes")
        return [
          { postId: "P1", quantidade: 2, metaJson: '{"messageId":10}', createdAt: new Date() },
          { postId: "P1", quantidade: 5, metaJson: '{"messageId":10}', createdAt: new Date() },
          { postId: "P1", quantidade: 1, metaJson: '{"messageId":11}', createdAt: new Date() },
        ];
      if (JSON.stringify(args.where.tipo).includes("pix_gerado"))
        return [
          { tipo: "pix_gerado", origem: "p_P1", valorCents: 1290 },
          { tipo: "pix_gerado", origem: "p_P1", valorCents: 1290 },
          { tipo: "pix_pago", origem: "p_P1", valorCents: 1290 },
        ];
      return [
        { tipo: "canal_entrou", channelId: "C1", createdAt: new Date("2026-12-03T12:00:00Z") },
        { tipo: "canal_saiu", channelId: "C1", createdAt: new Date("2026-12-04T12:00:00Z") },
      ];
    });
    db.event.groupBy.mockImplementation(async (args: { by: string[] }) => (args.by[0] === "postId" ? [{ postId: "P1", _count: 4 }] : []));
    db.media.findMany.mockResolvedValue([{ id: "M1", nomeArquivo: "praia.mp4", tipo: "video" }]);

    const r = await ci.insightsCanais({ botIds: ["B1"], periodo, comparar: false });
    expect(r.resumo).toMatchObject({ postsEnviados: 2, reacoes: 6, starts: 4, pix: 2, vendas: 1, receitaCents: 1290, entradas: 1, saidas: 1, conversao: 25 });
    const p1 = r.posts.find((p) => p.id === "P1")!;
    expect(p1).toMatchObject({ tipo: "video", hora: 21, diaSemana: 3, temLink: true, midias: ["praia.mp4"], usoDaMidia: 2 });
    expect(r.posts.find((p) => p.id === "P2")).toMatchObject({ tipo: "texto", temLink: false, usoDaMidia: null });
    expect(r.posts[0].id).toBe("P1"); // ranking por /start
    expect(r.mapaCalor).toContainEqual({ dia: 3, hora: 21, posts: 1, starts: 4, reacoes: 6, vendas: 1 });
    expect(r.fadiga).toEqual([expect.objectContaining({ grupo: "2ª vez", posts: 1 })]);
    expect(r.porLink.map((g) => g.grupo).sort()).toEqual(["com link do bot", "sem link"]);
    expect(r.crescimento.find((d) => d.dia === "2026-12-03")).toMatchObject({ entradas: 1, posts: 1 });
  });

  it("sacadas: não compara horários com pouco volume e avisa canal sem agenda e bot sem permissão", async () => {
    db.channelPost.findMany.mockImplementation(async (args: { where: { status?: unknown; sentAt?: unknown } }) =>
      args.where.sentAt ? [post("P1", "2026-12-03T00:10:00Z")] : [],
    );
    db.channelPost.groupBy.mockResolvedValue([{ channelId: "C1", _max: { sentAt: new Date("2026-12-03T00:10:00Z") } }]);
    db.event.groupBy.mockImplementation(async (args: { by: string[] }) => (args.by[0] === "postId" ? [{ postId: "P1", _count: 1 }] : []));
    db.detectedChat.findMany.mockResolvedValue([{ botId: "B1", chatId: "-1001", botStatus: "administrator", canPostMessages: false }]);
    const r = await ci.insightsCanais({ botIds: ["B1"], periodo, comparar: false });
    const textos = r.sacadas.map((s) => s.texto).join("\n");
    expect(textos).toContain("não é admin com permissão de postar");
    expect(textos).toContain("nada agendado para as próximas 48 h");
    expect(textos).toContain("ainda pouco para comparar");
    expect(textos).not.toContain("× mais");
  });

  it("sacadas: melhor faixa de horário com volume suficiente", async () => {
    const posts = [
      ...[0, 1, 2].map((i) => post(`N${i}`, `2026-12-0${2 + i}T00:30:00Z`)), // 21h BRT
      ...[0, 1, 2].map((i) => post(`T${i}`, `2026-12-0${2 + i}T17:30:00Z`)), // 14h BRT
    ];
    db.channelPost.findMany.mockImplementation(async (args: { where: { sentAt?: unknown } }) => (args.where.sentAt ? posts : []));
    db.event.groupBy.mockImplementation(async (args: { by: string[] }) =>
      args.by[0] === "postId" ? [{ postId: "N0", _count: 4 }, { postId: "N1", _count: 3 }, { postId: "N2", _count: 3 }, { postId: "T0", _count: 0 }] : [],
    );
    const r = await ci.insightsCanais({ botIds: ["B1"], periodo, comparar: false });
    expect(r.sacadas.find((s) => s.nivel === "bom")?.texto).toMatch(/Posts das 21h–23h59 geram 2,0× mais \/start/);
  });

  it("compara com o período anterior", async () => {
    const r = await ci.insightsCanais({ botIds: ["B1"], periodo });
    expect(r.resumoAnterior).toMatchObject({ postsEnviados: 0 });
  });
});

describe("anti-repetição", () => {
  it("conta usos no canal e no total e avisa repetição em menos de 14 dias", async () => {
    db.channelPost.findMany.mockResolvedValue([
      { channelId: "C1", mediaIdsJson: '["M1"]', sentAt: new Date("2026-12-05T12:00:00Z"), scheduledAt: null },
      { channelId: "C2", mediaIdsJson: '["M1","M2"]', sentAt: new Date("2026-11-01T12:00:00Z"), scheduledAt: null },
      { channelId: "C1", mediaIdsJson: '["M2"]', sentAt: new Date("2026-10-01T12:00:00Z"), scheduledAt: null },
    ]);
    db.media.findMany.mockResolvedValue([{ id: "M1", nomeArquivo: "praia.mp4" }, { id: "M2", nomeArquivo: "sol.mp4" }]);
    const uso = await ci.usoDeMidiasNoCanal("C1", ["M1", "M2", "M3"]);
    expect(uso.get("M1")).toMatchObject({ vezesNoCanal: 1, vezesTotal: 2 });
    expect(uso.get("M3")).toMatchObject({ vezesNoCanal: 0, vezesTotal: 0, ultimoNoCanal: null });
    const avisos = await ci.avisosRepeticao("C1", [{ mediaIds: ["M1", "M2"], quando: new Date("2026-12-10T12:00:00Z") }]);
    expect(avisos).toEqual([expect.stringContaining('"praia.mp4" já foi usada neste canal há 5 dia(s)')]);
  });
});
