import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { GET, PUT } = await import("@/app/api/bots/[id]/recovery/route");
const { tools } = await import("@/lib/mcp/tools");
const { corpoDoPainel, daBiblioteca, enviadoDireto, tambemUsadaEm } = await import("@/lib/recuperacao-editor");
const { pastasDaGrade } = await import("@/lib/media/pastas");

const ctx = { params: Promise.resolve({ id: "b1" }) };
type Passo = { id: string; when: "after_pix" | "after_expiry"; delayMinutes: number; text: string; mediaId?: string | null; mediaUrl?: string | null; mediaType?: "photo" | "video" | null };
const passo = (i: number, o: object = {}): Passo => ({ id: `mcp${i}`, when: "after_expiry", delayMinutes: i, text: `etapa ${i}`, ...o });
const lista = (n: number) => Array.from({ length: n }, (_, i) => passo(i + 1, { mediaId: `m${i + 1}` }));

/** Uma linha na tabela, como no banco: cada gravação muda o updatedAt. */
let linha: { id: string; isActive: boolean; graphJson: string; updatedAt: Date } | null;
let relogio: number;
const gravar = (steps: object[]) => (linha = { id: "a", isActive: true, graphJson: JSON.stringify({ steps }), updatedAt: new Date((relogio += 1000)) });
const gravadas = () => JSON.parse(linha!.graphJson).steps as Passo[];
const abrir = async () => (await GET(new Request("http://x"), ctx)).json();
const salvar = async (corpo: unknown) => {
  const r = await PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(corpo) }), ctx);
  return { status: r.status, corpo: await r.json() };
};

beforeEach(() => {
  vi.clearAllMocks();
  linha = null;
  relogio = Date.parse("2026-12-23T12:00:00Z");
  db.bot.findUnique.mockResolvedValue({ id: "b1", startMediaId: null });
  db.flowStep.findMany.mockResolvedValue([]);
  db.media.findMany.mockImplementation(async ({ where }: { where: { id?: { in: string[] } } }) =>
    (where.id?.in ?? ["m1", "m2"]).map((id) => ({ id, botId: id.startsWith("outro") ? "b2" : "b1", status: "ready", telegramFileId: "f", tipo: "video", nomeArquivo: `${id}.mp4`, pasta: "previas/start", ordem: 1, duracaoSeg: 20 })));
  db.automation.findFirst.mockImplementation(async () => linha);
  const mudar = async ({ data }: { data: { isActive: boolean; graphJson: string } }) => (linha = { id: "a", ...data, updatedAt: new Date((relogio += 1000)) });
  db.automation.create.mockImplementation(mudar);
  db.automation.update.mockImplementation(mudar);
});

describe("até 30 etapas", () => {
  it("painel: salva 30 com mídia e recusa 31", async () => {
    const r = await salvar(corpoDoPainel({ enabled: true, steps: lista(30) }, null));
    expect(r.status).toBe(200);
    expect(r.corpo.config.steps).toHaveLength(30);
    expect(gravadas().map((s) => s.mediaId)).toEqual(lista(30).map((s) => s.mediaId));
    expect((await salvar(corpoDoPainel({ enabled: true, steps: lista(31) }, r.corpo.versao))).status).toBe(400);
    expect(gravadas()).toHaveLength(30);
  });

  it("MCP: salva 30 e recusa 31", async () => {
    const t = tools.find((x) => x.name === "salvar_recuperacao_pix")!;
    const etapas = (n: number) => ({ botId: "b1", ativo: true, etapas: lista(n).map((s) => ({ quando: "apos_vencer_pix", esperarMinutos: s.delayMinutes, texto: s.text, midiaId: s.mediaId })) });
    expect(await t.run(t.input.parse(etapas(30)) as never)).toMatchObject({ ok: true, etapas: 30 });
    expect(t.input.safeParse(etapas(31)).success).toBe(false);
    expect(t.description).toContain("até 30 etapas");
  });
});

describe("salvar pelo painel não apaga a mídia", () => {
  it("abrir, mudar só o texto e salvar: a mídia escolhida pelo MCP continua", async () => {
    gravar(lista(10));
    const { config, versao } = await abrir();
    config.steps[3].text = "outro texto";
    expect((await salvar(corpoDoPainel(config, versao))).status).toBe(200);
    expect(gravadas()[3].text).toBe("outro texto");
    expect(gravadas().map((s) => s.mediaId)).toEqual(lista(10).map((s) => s.mediaId));
  });

  it("corpo sem o campo mediaId: fica a que estava gravada", async () => {
    gravar(lista(2));
    await salvar({ enabled: true, steps: [passo(1), passo(2, { mediaUrl: "https://a.b/f.jpg", mediaType: "photo" })] });
    expect(gravadas()[0].mediaId).toBe("m1");
    expect(gravadas()[1]).toMatchObject({ mediaUrl: "https://a.b/f.jpg" }); // trocada por um arquivo enviado
  });

  it("tela aberta antes de o MCP salvar: recusa e não grava por cima", async () => {
    gravar([passo(1)]);
    const antiga = await abrir();
    gravar(lista(10));
    const r = await salvar(corpoDoPainel(antiga.config, antiga.versao));
    expect(r.status).toBe(409);
    expect(gravadas()).toHaveLength(10);
  });

  it("mídia que ficou indisponível não impede de salvar o resto e não some", async () => {
    gravar(lista(1));
    db.media.findMany.mockResolvedValue([]);
    const { config, versao } = await abrir();
    expect((await salvar(corpoDoPainel(config, versao))).status).toBe(200);
    expect(gravadas()[0].mediaId).toBe("m1");
  });

  it("Remover tira de verdade", async () => {
    gravar(lista(1));
    const { config, versao } = await abrir();
    config.steps[0] = { ...config.steps[0], ...daBiblioteca(null) };
    await salvar(corpoDoPainel(config, versao));
    expect(gravadas()[0].mediaId).toBeNull();
  });
});

describe("seletor", () => {
  it("escolher da Biblioteca grava midiaId, não mediaUrl", async () => {
    gravar([passo(1, { mediaUrl: "https://a.b/f.jpg", mediaType: "photo" })]);
    const { config, versao, midias } = await abrir();
    expect(midias[0]).toMatchObject({ id: "m1", pasta: "previas/start", nome: "m1.mp4", duracaoSeg: 20 });
    config.steps[0] = { ...config.steps[0], ...daBiblioteca(midias[0].id) };
    await salvar(corpoDoPainel(config, versao));
    expect(gravadas()[0]).toMatchObject({ mediaId: "m1", mediaUrl: null, mediaType: null });
  });
  it("o envio direto continua valendo e troca a mídia da Biblioteca", async () => {
    gravar(lista(1));
    const { config, versao } = await abrir();
    config.steps[0] = { ...config.steps[0], ...enviadoDireto("https://a.b/v.mp4", "video") };
    await salvar(corpoDoPainel(config, versao));
    expect(gravadas()[0]).toMatchObject({ mediaId: null, mediaUrl: "https://a.b/v.mp4", mediaType: "video" });
  });
  it("mídia de outro bot é recusada", async () => {
    expect((await salvar(corpoDoPainel({ enabled: true, steps: [passo(1, { mediaId: "outro1" })] }, null))).status).toBe(400);
    expect(linha).toBeNull();
  });
  it("a pasta previas mostra o que está em previas/start", () => {
    expect(pastasDaGrade([{ pasta: "previas/start" }, { pasta: "previas/start" }, { pasta: "videos" }, { pasta: "" }])).toEqual([["", 1], ["previas", 2], ["previas/start", 2], ["videos", 1]]);
  });
});

it("também usada em: outras etapas da recuperação, do fluxo e o /start", async () => {
  db.bot.findUnique.mockResolvedValue({ id: "b1", startMediaId: "m1" });
  const e = { gatilho: "sem_compra", atrasoMinutos: 30, atrasoSegundos: 0, midiaId: "m2", rascunhoJson: null, abJson: null };
  db.flowStep.findMany.mockResolvedValue([e, { ...e, atrasoMinutos: 60, midiaId: null, rascunhoJson: '{"midiaId":"m1"}', abJson: "quebrado" }]);
  const { usos } = await abrir();
  const etapas = [passo(1, { mediaId: "m1" }), passo(2, { mediaId: "m2" }), passo(3, { mediaId: "m1" }), passo(4)];
  expect(tambemUsadaEm(etapas[0], etapas, usos)).toEqual(["etapa 3 da recuperação", "mensagem do /start", "fluxo sem compra, 1 h"]);
  expect(tambemUsadaEm(etapas[1], etapas, usos)).toEqual(["fluxo sem compra, 30 min"]);
  expect(tambemUsadaEm(etapas[3], etapas, usos)).toEqual([]);
});
