import { describe, expect, it } from "vitest";
import { clickIdFromPayload, clickPayload, fbcFromFbclid, montarNomeEvento, novoClickId } from "../src/lib/tracking";

describe("tracking", () => {
  it("nome do evento com bot/canal, sem acento e até 40 chars", () => {
    expect(montarNomeEvento("Start_{bot}", { bot: "Thayná VIP 🔥" })).toBe("Start_Thayna_VIP");
    expect(montarNomeEvento("Entrou_{canal}", { canal: "Prévias — Grátis" })).toBe("Entrou_Previas_Gratis");
    expect(montarNomeEvento("Purchase", {})).toBe("Purchase");
    expect(montarNomeEvento("X_{bot}", { bot: "a".repeat(80) }).length).toBe(40);
  });

  it("payload de clique ida e volta", () => {
    const id = novoClickId();
    expect(id).toMatch(/^[a-z0-9]{12}$/);
    expect(clickPayload(id).length).toBeLessThanOrEqual(32);
    expect(clickIdFromPayload(clickPayload(id))).toBe(id);
    expect(clickIdFromPayload("p_abc")).toBeNull();
    expect(clickIdFromPayload("previas")).toBeNull();
    expect(clickIdFromPayload(null)).toBeNull();
  });

  it("fbc no formato do Meta", () => {
    expect(fbcFromFbclid("ABC", 1700000000000)).toBe("fb.1.1700000000000.ABC");
  });
});
