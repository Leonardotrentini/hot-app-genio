import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/flow-insights", () => ({
  insightsFluxo: vi.fn().mockResolvedValue({
    resumo: { receitaCents: 2580, pixPagos: 2 },
    resumoAnterior: null,
    leadsNaCadencia: 12,
    etapas: [
      { stepId: "S1", bot: "@vip", gatilho: "sem_compra", texto: "a", leads: 30, pix: 5, vendas: 2, receitaCents: 2580, taxaVenda: 6.7 },
      { stepId: "S2", bot: "@vip", gatilho: "apos_start", texto: "b", leads: 30, pix: 0, vendas: 0, receitaCents: 0, taxaVenda: 0 },
      { stepId: "S3", bot: "@vip", gatilho: "start", texto: "c", leads: 30, pix: 3, vendas: 0, receitaCents: 0, taxaVenda: 0 },
    ],
  }),
}));
vi.mock("@/lib/channel-insights", () => ({
  canaisDosBots: vi.fn().mockResolvedValue([{ id: "C1", title: "Prévias", isActive: true }]),
  insightsCanais: vi.fn().mockResolvedValue({
    resumo: { postsEnviados: 10 },
    resumoAnterior: null,
    posts: [
      { id: "P1", canal: "Prévias", sentAt: "x", texto: "t", midias: [], starts: 0, vendas: 0, reacoes: 0, receitaCents: 0 },
      { id: "P2", canal: "Prévias", sentAt: "x", texto: "t", midias: [], starts: 3, vendas: 0, reacoes: 0, receitaCents: 0 },
    ],
    sacadas: [{ nivel: "atencao", texto: "Black: nada agendado para as próximas 48 h." }, { nivel: "bom", texto: "Vídeos trazem mais" }],
  }),
}));
vi.mock("@/lib/ab-test", () => ({ listarTestesAB: vi.fn().mockResolvedValue({ andamento: [], encerrados: [] }) }));
const rel = await import("@/lib/relatorio");

beforeEach(() => {
  vi.clearAllMocks();
  for (const m of Object.values(db)) {
    if (typeof m === "object" && "findMany" in m) {
      (m.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.groupBy as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      (m.count as ReturnType<typeof vi.fn>).mockResolvedValue(0);
    }
  }
});

describe("alertas", () => {
  it("cofre quebrado, canal sem agenda, post com falha e queda do PIX (críticos primeiro)", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot", vaultChatId: "-1", vaultStatus: "quebrado", vaultError: "sem admin" }]);
    db.channelPost.groupBy.mockImplementation(async (a: { where: { status: string } }) => (a.where.status === "sent" ? [{ channelId: "C1" }] : []));
    db.channelPost.findMany.mockResolvedValue([{ id: "P9", channelId: "C1", error: "chat not found" }]);
    db.event.groupBy.mockImplementation(async (a: { where: { createdAt: { lt?: Date } } }) =>
      a.where.createdAt.lt
        ? [{ tipo: "pix_gerado", _count: 20 }, { tipo: "pix_pago", _count: 8 }]
        : [{ tipo: "pix_gerado", _count: 20 }, { tipo: "pix_pago", _count: 2 }],
    );
    const a = await rel.alertasDosBots(["B1"]);
    expect(a.map((x) => x.tipo)).toEqual(["cofre", "post", "agenda", "pix"]);
    expect(a[0].texto).toContain("@vip_bot");
  });

  it("bot parado e muitos bloqueios; nada quando está tudo normal", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot" }]);
    // ordem: starts24, bloqueios24, starts12, startsSemana
    db.event.count.mockResolvedValueOnce(20).mockResolvedValueOnce(12).mockResolvedValueOnce(0).mockResolvedValueOnce(140);
    expect((await rel.alertasDosBots(["B1"])).map((x) => x.tipo)).toEqual(["parado", "bloqueios"]);
    db.event.count.mockResolvedValue(5);
    expect(await rel.alertasDosBots(["B1"])).toEqual([]);
  });
});

describe("relatório", () => {
  it("junta vendas, etapas que venderam/geraram PIX, melhores posts, sacadas sem duplicar a agenda e alertas", async () => {
    db.bot.findMany.mockResolvedValue([{ id: "B1", username: "vip_bot" }]);
    const r = await rel.relatorio({ botIds: ["B1"], periodo: { desde: new Date("2026-12-01"), ate: new Date("2026-12-08") } });
    expect(r.etapasQueMaisVenderam.map((e) => e.stepId)).toEqual(["S1", "S3"]);
    expect(r.melhoresPosts.map((p) => p.id)).toEqual(["P2"]);
    expect(r.sacadas).toEqual([{ nivel: "bom", texto: "Vídeos trazem mais" }]);
    expect(r.leadsNaCadencia).toBe(12);
    expect(r.alertas).toEqual([]);
  });
});
