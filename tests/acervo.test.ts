import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const assertVaultUsable = vi.fn();
vi.mock("@/lib/vault", () => ({ assertVaultUsable }));
const a = await import("@/lib/media/acervo");

const MB = 1024 * 1024;
const midia = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  botId: "B1",
  pasta: "videos",
  nomeArquivo: `${id}.mp4`,
  tipo: "video",
  mimeType: "video/mp4",
  ordem: 1,
  status: "ready",
  erro: null,
  tamanhoBytes: BigInt(10 * MB),
  tamanhoOriginalBytes: null,
  comprimido: false,
  duracaoSeg: 30,
  progresso: null,
  parte: null,
  partes: null,
  tentativas: 0,
  source: "gdrive",
  sourceRef: `drive-${id}`,
  createdAt: new Date("2026-12-01T12:00:00Z"),
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of Object.values(db)) {
    if (typeof m === "object" && "findMany" in m) (m.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  }
});

describe("uso das mídias", () => {
  it("junta /start, etapas e posts (enviados e agendados) por mídia", async () => {
    db.bot.findMany.mockResolvedValue([{ startMediaId: "M1" }]);
    db.flowStep.findMany.mockResolvedValue([
      { id: "S1", midiaId: "M1", gatilho: "apos_start", atrasoMinutos: 5, ativo: true, publicado: true, excluirAoPublicar: false },
      { id: "S2", midiaId: "M2", gatilho: "sem_compra", atrasoMinutos: 60, ativo: false, publicado: true, excluirAoPublicar: false },
    ]);
    db.channelPost.findMany.mockResolvedValue([
      { mediaIdsJson: '["M1","M3"]', status: "sent", sentAt: new Date("2026-12-10T12:00:00Z"), channel: { title: "Prévias" } },
      { mediaIdsJson: '["M1"]', status: "sent", sentAt: new Date("2026-12-12T12:00:00Z"), channel: { title: "VIP" } },
      { mediaIdsJson: '["M3"]', status: "scheduled", sentAt: null, channel: { title: "Prévias" } },
      { mediaIdsJson: "lixo", status: "sent", sentAt: null, channel: null },
    ]);
    const uso = await a.usoPorMidia(["B1"]);
    expect(uso.get("M1")).toMatchObject({ start: true, postsEnviados: 2, ultimoPost: "2026-12-12T12:00:00.000Z", canais: ["Prévias", "VIP"] });
    expect(uso.get("M1")!.fluxo).toEqual([{ stepId: "S1", gatilho: "apos_start", atrasoMinutos: 5, ativa: true }]);
    expect(uso.get("M2")!.fluxo[0].ativa).toBe(false);
    expect(uso.get("M3")).toMatchObject({ postsEnviados: 1, postsAgendados: 1 });
    expect(a.descreverUso(uso.get("M3")!)).toContain("1 post(s) agendado(s)");
    expect(a.descreverUso({ fluxo: [], start: false, postsEnviados: 0, postsAgendados: 0, canais: [], ultimoPost: null })).toBe("nunca usada");
  });
});

describe("listar acervo", () => {
  function cenario() {
    db.bot.findMany.mockImplementation(async (args: { select: Record<string, unknown> }) =>
      args.select.name
        ? [{ id: "B1", name: "Black", username: "black_bot", vaultChatId: "-100", vaultTitle: "Cofre Black", vaultStatus: "ok", modelo: { nome: "Thayna" } }]
        : [{ startMediaId: null }],
    );
    db.media.findMany.mockResolvedValue([midia("NOVA"), midia("FLUXO"), midia("VELHA"), midia("RECENTE"), midia("ERRO", { status: "error", erro: "x" })]);
    db.flowStep.findMany.mockResolvedValue([
      { id: "S1", midiaId: "FLUXO", gatilho: "start", atrasoMinutos: 0, ativo: true, publicado: true, excluirAoPublicar: false },
    ]);
    db.channelPost.findMany.mockResolvedValue([
      { mediaIdsJson: '["VELHA"]', status: "sent", sentAt: new Date(Date.now() - 60 * 86400_000), channel: { title: "C" } },
      { mediaIdsJson: '["RECENTE"]', status: "sent", sentAt: new Date(Date.now() - 2 * 86400_000), channel: { title: "C" } },
    ]);
  }

  it("mostra bot, modelo e cofre e resume o acervo", async () => {
    cenario();
    const r = await a.listarAcervo({ botIds: ["B1"] });
    expect(r.bots).toEqual([{ id: "B1", nome: "@black_bot", modelo: "Thayna", cofre: { status: "ok", titulo: "Cofre Black" } }]);
    expect(r.resumo).toMatchObject({ total: 5, prontas: 4, comErro: 1, nuncaUsadas: 1 });
    expect(r.itens[0]).toMatchObject({ id: "NOVA", botId: "B1", origem: "gdrive", tamanhoMB: 10 });
  });

  it("filtra por uso", async () => {
    cenario();
    const ids = async (uso: "nunca" | "fluxo" | "posts" | "sem_uso_recente", dias?: number) =>
      (await a.listarAcervo({ botIds: ["B1"], uso, dias })).itens.map((i) => i.id);
    expect(await ids("nunca")).toEqual(["NOVA", "ERRO"]);
    expect(await ids("fluxo")).toEqual(["FLUXO"]);
    expect(await ids("posts")).toEqual(["VELHA", "RECENTE"]);
    expect(await ids("sem_uso_recente", 30)).toEqual(["NOVA", "VELHA", "ERRO"]);
  });

  it("pagina e passa os filtros para o banco", async () => {
    cenario();
    const r = await a.listarAcervo({ botIds: ["B1"], limite: 2, offset: 2, status: "ativo", q: "praia", tipo: "video" });
    expect(r.itens.map((i) => i.id)).toEqual(["VELHA", "RECENTE"]);
    expect(r.filtrados).toBe(5);
    const where = db.media.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: expect.arrayContaining(["pending", "compress"]) });
    expect(where.nomeArquivo).toEqual({ contains: "praia", mode: "insensitive" });
    expect(where.tipo).toBe("video");
  });
});

describe("copiar mídias para outro bot", () => {
  beforeEach(() => {
    db.bot.findUnique.mockResolvedValue({ id: "B2", vaultChatId: "-200", vaultStatus: "ok" });
    db.mediaImportJob.create.mockResolvedValue({ id: "JOB" });
    db.media.groupBy.mockResolvedValue([{ pasta: "videos", _max: { ordem: 7 } }]);
  });

  it("cria no destino a partir do arquivo original, junta partes e copia envio do computador pelo Telegram", async () => {
    db.media.findMany.mockImplementation(async (args: { where: { botId?: string } }) =>
      args.where.botId === "B2"
        ? []
        : [
            midia("A"),
            midia("P1", { nomeArquivo: "grande (parte 1-2).mp4", parte: 1, partes: 2, sourceRef: "drive-G", comprimido: true, tamanhoOriginalBytes: BigInt(170 * MB) }),
            midia("P2", { nomeArquivo: "grande (parte 2-2).mp4", parte: 2, partes: 2, sourceRef: "drive-G" }),
            midia("UP", { source: "upload", sourceRef: "tmp/x", telegramFileId: "F" }),
            midia("UPG", { source: "upload", sourceRef: "tmp/y", telegramFileId: "F2", tamanhoBytes: BigInt(30 * MB) }),
            midia("UPE", { source: "upload", sourceRef: "tmp/z", status: "error" }),
          ],
    );
    const r = await a.copiarMidias({ ids: ["A", "P1", "P2", "UP", "UPG", "UPE", "SUMIU"], destinoBotId: "B2" });
    expect(assertVaultUsable).toHaveBeenCalled();
    expect(r).toMatchObject({ jobId: "JOB", copiadas: 3, paraComprimir: 1, jaNoDestino: 0, naoEncontradas: ["SUMIU"] });
    expect(r.ignoradas).toEqual([
      { id: "UPG", nome: "UPG.mp4", motivo: expect.stringContaining("20 MB") },
      { id: "UPE", nome: "UPE.mp4", motivo: expect.stringContaining("não está pronta") },
    ]);
    const data = db.media.createMany.mock.calls[0][0].data;
    expect(data).toEqual([
      expect.objectContaining({ botId: "B2", jobId: "JOB", nomeArquivo: "A.mp4", ordem: 8, status: "pending", sourceRef: "drive-A" }),
      expect.objectContaining({ nomeArquivo: "grande.mp4", ordem: 9, status: "compress", tamanhoBytes: BigInt(170 * MB) }),
      // envio do computador: o bot de origem baixa do próprio cofre (sourceRef = id da mídia de origem)
      expect.objectContaining({ nomeArquivo: "UP.mp4", ordem: 10, status: "pending", source: "telegram", sourceRef: "UP" }),
    ]);
  });

  it("pula o que já está no destino e reenfileira o que deu erro lá", async () => {
    db.media.findMany.mockImplementation(async (args: { where: { botId?: string } }) =>
      args.where.botId === "B2"
        ? [
            { id: "D1", source: "gdrive", sourceRef: "drive-A", status: "ready" },
            { id: "D2", source: "gdrive", sourceRef: "drive-B", status: "error" },
          ]
        : [midia("A"), midia("B")],
    );
    const r = await a.copiarMidias({ ids: ["A", "B"], destinoBotId: "B2", pasta: "previas" });
    expect(r).toMatchObject({ copiadas: 1, jaNoDestino: 1 });
    expect(db.media.createMany).not.toHaveBeenCalled();
    expect(db.media.update).toHaveBeenCalledWith({
      where: { id: "D2" },
      data: expect.objectContaining({ jobId: "JOB", status: "pending", tentativas: 0 }),
    });
  });

  it("nada a copiar não cria importação; cofre do destino é obrigatório", async () => {
    db.media.findMany.mockResolvedValue([midia("X", { botId: "B2" })]);
    expect(await a.copiarMidias({ ids: ["X"], destinoBotId: "B2" })).toMatchObject({ copiadas: 0 });
    expect(db.mediaImportJob.create).not.toHaveBeenCalled();
    assertVaultUsable.mockRejectedValueOnce(new Error("Cofre quebrado"));
    await expect(a.copiarMidias({ ids: ["X"], destinoBotId: "B2" })).rejects.toThrow("Cofre quebrado");
  });

  it("nome original sem o sufixo de parte", () => {
    expect(a.nomeOriginal("video (parte 2-3).mp4")).toBe("video.mp4");
    expect(a.nomeOriginal("video.mp4")).toBe("video.mp4");
  });
});
