import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { quietEndFor, shiftQuiet, localMinuteOfDay } = await import("@/lib/quiet-hours");
const { fillVars, onPaidFlow, runFlowJob, spaceRunAts } = await import("@/lib/flow-steps");
const { setQuietHours } = await import("@/lib/funnels");

const cfg = { quietEnabled: true, quietStart: "00:00", quietEnd: "08:00" };
// 2026-12-12 03:10 em São Paulo (UTC-3) = 06:10Z
const t0310 = Date.parse("2026-12-12T06:10:00Z");
const t0800 = Date.parse("2026-12-12T11:00:00Z");

describe("horário de silêncio", () => {
  it("usa o fuso de São Paulo", () => {
    expect(localMinuteOfDay(t0310)).toBe(3 * 60 + 10);
  });

  it("dentro do silêncio → vai para as 08:00; fora → não mexe", () => {
    expect(quietEndFor(t0310, cfg)).toBe(t0800);
    expect(quietEndFor(Date.parse("2026-12-12T12:00:00Z"), cfg)).toBeNull(); // 09:00
    expect(quietEndFor(t0310, { ...cfg, quietEnabled: false })).toBeNull();
  });

  it("intervalo que cruza a meia-noite (22:00–07:00)", () => {
    const c = { quietEnabled: true, quietStart: "22:00", quietEnd: "07:00" };
    const t2330 = Date.parse("2026-12-12T02:30:00Z"); // 23:30 do dia 11
    expect(quietEndFor(t2330, c)).toBe(Date.parse("2026-12-12T10:00:00Z"));
    expect(quietEndFor(Date.parse("2026-12-11T23:00:00Z"), c)).toBeNull(); // 20:00
  });

  it("várias etapas no silêncio saem às 08:00 a cada 5 min, mantendo a ordem", () => {
    const times = [t0310 + 20 * 60_000, t0310, Date.parse("2026-12-12T13:00:00Z"), t0310 + 60_000];
    const out = shiftQuiet(times, cfg);
    expect(out.map((x) => x.quiet)).toEqual([true, true, false, true]);
    expect(out[1].at).toBe(t0800);
    expect(out[3].at).toBe(t0800 + 5 * 60_000);
    expect(out[0].at).toBe(t0800 + 10 * 60_000);
    expect(out[2].at).toBe(times[2]);
  });

  it("espaçamento de 5 min também em relação a etapas já agendadas", () => {
    const out = spaceRunAts([t0800], [t0800 + 60_000], 60_000, [5 * 60_000]);
    expect(Math.abs(out[0] - (t0800 + 60_000))).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it("job que acorda no silêncio é reagendado para o fim dele", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(t0310);
    db.flowStep.findUnique.mockResolvedValue({ id: "s", ativo: true, publicado: true, gatilho: "apos_start", texto: "oi", botoesJson: "[]" });
    db.lead.findFirst.mockResolvedValue({ status: "active" });
    db.bot.findUnique.mockResolvedValue({ quietEnabled: true, quietStart: "00:00", quietEnd: "08:00", funnelId: null });
    db.followUp.count.mockImplementation(async ({ where }: { where: { type: string } }) => (where.type === "flow_v2" ? 2 : 0));
    const r = await runFlowJob({ id: "f", botId: "b1", telegramUserId: "5", createdAt: new Date(), payloadJson: JSON.stringify({ stepId: "s", gatilho: "apos_start" }) });
    vi.useRealTimers();
    expect(r).toBe("rescheduled");
    expect(db.followUp.update).toHaveBeenCalledWith({ where: { id: "f" }, data: { status: "pending", runAt: new Date(t0800 + 10 * 60_000) } });
  });

  it("carência só aceita horas inteiras, de 0 a 720", async () => {
    await expect(setQuietHours({ botId: "b1", carenciaHoras: 1.5 })).rejects.toThrow(/Carência/);
    await expect(setQuietHours({ botId: "b1", carenciaHoras: -1 })).rejects.toThrow(/Carência/);
    db.bot.update.mockResolvedValue({ id: "b1", quietEnabled: true, quietStart: "02:00", quietEnd: "07:00", quietGraceHours: 24 });
    expect(await setQuietHours({ botId: "b1", carenciaHoras: 24 })).toMatchObject({ carenciaHoras: 24, inicio: "02:00" });
    expect(db.bot.update.mock.calls.at(-1)![0].data).toEqual({ quietGraceHours: 24 });
  });

  it("valida HH:MM", async () => {
    await expect(setQuietHours({ botId: "b1", inicio: "25:00" })).rejects.toThrow(/inválido/);
  });
});

describe("variáveis", () => {
  it("{nome} com fallback amor, {plano} e {valor}, escapando HTML", () => {
    expect(fillVars("Oi {nome}, o {plano} sai por {valor}", { nome: "", plano: "VIP <30d>", valor: "R$ 9,90" })).toBe(
      "Oi amor, o VIP &lt;30d&gt; sai por R$ 9,90",
    );
    expect(fillVars("Oi {nome}", { nome: "Ana" })).toBe("Oi Ana");
  });
});

describe("funil entre bots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.followUp.findMany.mockResolvedValue([]);
    db.flowStep.findMany.mockResolvedValue([]);
  });

  it("compra num bot cancela apos_start/sem_compra pendentes do lead nos outros bots do funil", async () => {
    db.bot.findUnique.mockResolvedValue({ funnelId: "fun", quietEnabled: false, quietStart: "00:00", quietEnd: "08:00" });
    db.bot.findMany.mockResolvedValue([{ id: "b2" }, { id: "b3" }]);
    db.followUp.findMany.mockImplementation(async ({ where }: { where: { botId: string } }) =>
      where.botId === "b2"
        ? [
            { id: "x1", payloadJson: JSON.stringify({ gatilho: "sem_compra" }) },
            { id: "x2", payloadJson: JSON.stringify({ gatilho: "apos_start" }) },
            { id: "x3", payloadJson: JSON.stringify({ gatilho: "vencendo" }) },
          ]
        : [],
    );
    const r = await onPaidFlow("b1", "555");
    expect(db.bot.findMany.mock.calls[0][0].where).toEqual({ funnelId: "fun", id: { not: "b1" } });
    expect(db.followUp.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["x1", "x2"] } }, data: { status: "cancelled" } });
    expect(r.cancelledFunnel).toBe(2);
  });

  it("etapa sem_compra não sai se o lead já comprou em outro bot do funil", async () => {
    db.flowStep.findUnique.mockResolvedValue({ id: "s", ativo: true, publicado: true, gatilho: "sem_compra" });
    db.order.count.mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    db.bot.findUnique.mockResolvedValue({ funnelId: "fun" });
    db.bot.findMany.mockResolvedValue([{ id: "b2" }]);
    const r = await runFlowJob({ id: "f", botId: "b1", telegramUserId: "5", createdAt: new Date(), payloadJson: JSON.stringify({ stepId: "s", gatilho: "sem_compra" }) });
    expect(r).toBe("skipped");
  });
});
