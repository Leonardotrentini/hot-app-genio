import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { buildBatchCalendar, scheduleFolderBatch } = await import("@/lib/media/batch");

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i + 1}`, nome: `${i + 1}.jpg` }));

describe("agendar_lote_pasta", () => {
  beforeEach(() => vi.clearAllMocks());

  it("distribui em ordem nos horários, pulando os que já passaram no 1º dia", () => {
    const cal = buildBatchCalendar({
      items: items(5),
      inicio: "2026-12-12T10:00:00-03:00",
      postsPorDia: 2,
      horarios: ["21:00", "09:00", "14:00"],
      legendas: ["A", "B"],
    });
    expect(cal.map((c) => [c.midiaId, c.quando, c.legenda])).toEqual([
      ["m1", "2026-12-12T14:00:00-03:00", "A"], // 09:00 do dia 12 já passou
      ["m2", "2026-12-13T09:00:00-03:00", "B"],
      ["m3", "2026-12-13T14:00:00-03:00", "A"],
      ["m4", "2026-12-14T09:00:00-03:00", "B"],
      ["m5", "2026-12-14T14:00:00-03:00", "A"],
    ]);
  });

  it("valida horários e postsPorDia", () => {
    expect(() => buildBatchCalendar({ items: items(1), inicio: "2026-12-12T00:00:00-03:00", postsPorDia: 1, horarios: ["25:00"] })).toThrow(/Horário inválido/);
    expect(() => buildBatchCalendar({ items: items(1), inicio: "2026-12-12T00:00:00-03:00", postsPorDia: 3, horarios: ["09:00"] })).toThrow(/postsPorDia/);
  });

  it("dryRun devolve o calendário completo (sem limite de 40) e não grava nada", async () => {
    db.channel.findUnique.mockResolvedValue({ id: "c1", botId: "b1", chatId: "-100", title: "Canal" });
    db.media.findMany.mockResolvedValue(
      Array.from({ length: 120 }, (_, i) => ({ id: `m${i}`, nomeArquivo: `${i}.jpg`, status: i === 119 ? "pending" : "ready" })),
    );
    const r = await scheduleFolderBatch({
      channelId: "c1",
      botId: "b1",
      pasta: "p",
      inicio: "2026-12-12T00:00:00-03:00",
      postsPorDia: 3,
      horarios: ["09:00", "14:00", "21:00"],
      dryRun: true,
    });
    expect(r).toMatchObject({ dryRun: true, posts: 119, ignoradasNaoProntas: 1, primeiro: "2026-12-12T09:00:00-03:00" });
    expect(r.calendario).toHaveLength(119);
    expect(db.channelPost.createMany).not.toHaveBeenCalled();
  });

  it("sem dryRun grava em blocos", async () => {
    db.channel.findUnique.mockResolvedValue({ id: "c1", botId: "b1", chatId: "-100", title: "Canal" });
    db.media.findMany.mockResolvedValue(Array.from({ length: 450 }, (_, i) => ({ id: `m${i}`, nomeArquivo: `${i}`, status: "ready" })));
    const r = await scheduleFolderBatch({
      channelId: "c1", botId: "b1", pasta: "p", inicio: "2026-12-12T00:00:00-03:00",
      postsPorDia: 10, horarios: ["08:00","09:00","10:00","11:00","12:00","13:00","14:00","15:00","16:00","17:00"], dryRun: false,
    });
    expect(r).toMatchObject({ agendados: 450 });
    expect(db.channelPost.createMany).toHaveBeenCalledTimes(3);
    const first = db.channelPost.createMany.mock.calls[0][0].data[0];
    expect(first).toMatchObject({ status: "scheduled", mediaIdsJson: '["m0"]' });
  });

  it("recusa canal de outro bot", async () => {
    db.channel.findUnique.mockResolvedValue({ id: "c1", botId: "outro", chatId: "-100", title: "Canal" });
    await expect(
      scheduleFolderBatch({ channelId: "c1", botId: "b1", pasta: "p", inicio: "2026-12-12T00:00:00-03:00", postsPorDia: 1, horarios: ["09:00"], dryRun: true }),
    ).rejects.toThrow(/não pertence/);
  });
});
