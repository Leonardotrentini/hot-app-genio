import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = { ...fakePrisma(), modelo: fakePrisma().bot };
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const sendMessage = vi.fn().mockResolvedValue({});
vi.mock("@/lib/telegram", () => ({ createTelegramClient: () => ({ api: { sendMessage } }) }));
vi.mock("@/lib/flow-insights", () => ({
  insightsFluxo: vi.fn().mockResolvedValue({
    resumo: { receitaCents: 2580, pixPagos: 2, pixGerados: 8, taxaPagamentoPix: 25, leadsNovos: 40, conversaoLeadVenda: 5, bloqueios: 3 },
    resumoAnterior: { receitaCents: 1290, pixPagos: 1, leadsNovos: 40 },
    etapas: [{ bot: "@vip_bot", gatilho: "sem_compra", texto: "Oferta <3 dias>", vendas: 2, pix: 5 }],
  }),
}));
vi.mock("@/lib/channel-insights", () => ({
  canaisDosBots: vi.fn().mockResolvedValue([{ id: "C1", title: "Prévias", isActive: true }]),
  insightsCanais: vi.fn().mockResolvedValue({
    resumo: { postsEnviados: 10, starts: 6, vendas: 1, entradas: 4, saidas: 2 },
    posts: [{ canal: "Prévias", starts: 4, vendas: 1, reacoes: 0, texto: "Meia-noite" }],
    sacadas: [{ nivel: "atencao", texto: "Black: nada agendado" }, { nivel: "info", texto: "ignorada" }],
  }),
}));
const av = await import("@/lib/avisos");

const modelo = { id: "MOD", nome: "Thayna", avisoChatId: "555", avisoBotId: "B1", avisosJson: null, avisosEstadoJson: null };

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of Object.values(db)) {
    if (typeof m === "object" && "findMany" in m) {
      (m.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.groupBy as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
    }
  }
  db.bot.findUnique.mockResolvedValue({ modeloId: "MOD", tokenEnc: "x" });
});

describe("vínculo do chat", () => {
  it("gera código de 6 dígitos com validade", async () => {
    const r = await av.gerarCodigoAvisos("MOD");
    expect(r.codigo).toMatch(/^\d{6}$/);
    expect(db.modelo.update.mock.calls[0][0].data.avisoCodigo).toBe(r.codigo);
  });

  it("/avisos com código certo vincula o chat; errado ou expirado recusa", async () => {
    db.modelo.findUnique.mockResolvedValue({ ...modelo, avisoChatId: null, avisoCodigo: "123456", avisoCodigoExpira: new Date(Date.now() + 60_000) });
    expect(await av.vincularAvisos("B1", 999, "/avisos 000000")).toContain("inválido");
    expect(db.modelo.update).not.toHaveBeenCalled();
    expect(await av.vincularAvisos("B1", 999, "/avisos 123456")).toContain("Pronto");
    expect(db.modelo.update.mock.calls[0][0].data).toMatchObject({ avisoChatId: "999", avisoBotId: "B1", avisoCodigo: null });

    db.modelo.findUnique.mockResolvedValue({ ...modelo, avisoCodigo: "123456", avisoCodigoExpira: new Date(Date.now() - 1) });
    expect(await av.vincularAvisos("B1", 999, "/avisos 123456")).toContain("expirado");
    expect(await av.vincularAvisos("B1", 999, "oi")).toBeNull();
  });
});

describe("alertas", () => {
  it("cofre quebrado, canal sem agenda, post com falha e queda do PIX", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot", vaultChatId: "-1", vaultStatus: "quebrado", vaultError: "sem admin" }]);
    db.channelPost.groupBy.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === "sent" ? [{ channelId: "C1" }] : []));
    db.channelPost.findMany.mockResolvedValue([{ id: "P9", channelId: "C1", error: "chat not found" }]);
    db.event.groupBy.mockImplementation(async (a: { where: { createdAt: { lt?: Date } } }) =>
      a.where.createdAt.lt
        ? [{ tipo: "pix_gerado", _count: 20 }, { tipo: "pix_pago", _count: 8 }]
        : [{ tipo: "pix_gerado", _count: 20 }, { tipo: "pix_pago", _count: 2 }],
    );
    const chaves = (await av.calcularAlertas("MOD")).map((a) => a.chave);
    expect(chaves).toEqual(["cofre:B1", "agenda:C1", "postfalhou:P9", "pix:queda"]);
  });

  it("bot parado e muitos bloqueios", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot" }]);
    // ordem dos count: starts24, bloqueios24, starts12, startsSemana
    db.event.count.mockResolvedValueOnce(20).mockResolvedValueOnce(12).mockResolvedValueOnce(0).mockResolvedValueOnce(140);
    const chaves = (await av.calcularAlertas("MOD")).map((a) => a.chave);
    expect(chaves).toEqual(["bloqueios", "parado"]);
  });
});

describe("cron", () => {
  it("envia alertas novos, não repete dentro da espera e manda o relatório na hora", async () => {
    // segunda 13:00 UTC = 10:00 Brasília
    const agora = new Date("2026-12-14T13:00:00Z");
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot", vaultChatId: "-1", vaultStatus: "quebrado" }]);
    db.modelo.findMany.mockResolvedValue([
      { ...modelo, avisosEstadoJson: JSON.stringify({ enviados: { "cofre:B1": new Date(agora.getTime() - 3600_000).toISOString() } }) },
    ]);
    const r = await av.processarAvisos(agora);
    expect(r).toEqual([{ modelo: "Thayna", alertas: 0, relatorio: true }]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const texto = sendMessage.mock.calls[0][1] as string;
    expect(texto).toContain("Resumo dos últimos 7 dias — Thayna");
    expect(texto).toContain("R$ 25,80");
    expect(texto).toContain("(▲100%)");
    expect(texto).toContain("Oferta &lt;3 dias&gt;");
    expect(texto).toContain("Black: nada agendado");
    expect(texto).not.toContain("ignorada");
    const estado = JSON.parse(db.modelo.update.mock.calls[0][0].data.avisosEstadoJson);
    expect(estado.ultimoRelatorio).toBe(agora.toISOString());
  });

  it("relatório: só no dia/hora certos e uma vez por dia", () => {
    const cfg = { ...av.CONFIG_PADRAO };
    const seg10 = new Date("2026-12-14T13:00:00Z");
    expect(av.relatorioDevido(cfg, undefined, seg10)).toBe(7);
    expect(av.relatorioDevido(cfg, undefined, new Date("2026-12-14T11:00:00Z"))).toBeNull(); // 08h
    expect(av.relatorioDevido(cfg, undefined, new Date("2026-12-15T13:00:00Z"))).toBeNull(); // terça
    expect(av.relatorioDevido(cfg, "2026-12-14T12:05:00Z", seg10)).toBeNull();
    expect(av.relatorioDevido({ ...cfg, relatorio: "diario" }, "2026-12-13T12:05:00Z", seg10)).toBe(1);
    expect(av.relatorioDevido({ ...cfg, relatorio: "off" }, undefined, seg10)).toBeNull();
  });
});
