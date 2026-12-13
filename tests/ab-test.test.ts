import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const { compararVersoes } = await import("@/lib/ab-test");
const { conteudoParaLead, varianteDoLead } = await import("@/lib/flow-steps");

const braco = (receberam: number, compraram: number, geraramPix = compraram) => ({
  receberam,
  geraramPix,
  compraram,
  receitaCents: 0,
  bloquearam: 0,
});

describe("sorteio A/B", () => {
  it("é fixo por lead e divide ~50/50", () => {
    expect(varianteDoLead("S1", "123")).toBe(varianteDoLead("S1", "123"));
    let b = 0;
    for (let i = 0; i < 2000; i++) if (varianteDoLead("cmstep1", String(100000 + i)) === "B") b++;
    expect(b).toBeGreaterThan(900);
    expect(b).toBeLessThan(1100);
  });

  it("sem teste manda a etapa; com teste, quem cai em B recebe texto/mídia/planos da B", () => {
    const step = { id: "S1", texto: "A", midiaId: "M1", planIdsJson: '["P1"]', abJson: null as string | null };
    expect(conteudoParaLead(step, "1")).toEqual({ step, variante: null });
    step.abJson = JSON.stringify({ texto: "B", midiaId: null, planos: ["P2"], desde: "2026-12-13T00:00:00Z" });
    const leadB = Array.from({ length: 50 }, (_, i) => String(i)).find((u) => varianteDoLead("S1", u) === "B")!;
    const leadA = Array.from({ length: 50 }, (_, i) => String(i)).find((u) => varianteDoLead("S1", u) === "A")!;
    const b = conteudoParaLead(step, leadB);
    expect(b.variante).toBe("B");
    expect(b.step).toMatchObject({ texto: "B", midiaId: null, planIdsJson: '["P2"]' });
    expect(conteudoParaLead(step, leadA)).toMatchObject({ variante: "A", step: { texto: "A" } });
  });
});

describe("veredito", () => {
  it("pouco dado: não aponta vencedora", () => {
    const v = compararVersoes(braco(20, 3), braco(20, 6));
    expect(v.lider).toBeNull();
    expect(v.confiavel).toBe(false);
    expect(v.texto).toContain("pouco dado");
  });

  it("diferença grande com volume: vencedora confiável", () => {
    const v = compararVersoes(braco(400, 12), braco(400, 36));
    expect(v.metrica).toBe("compra");
    expect(v.lider).toBe("B");
    expect(v.confiavel).toBe(true);
  });

  it("diferença pequena: na frente, mas ainda pode ser sorte; usa PIX quando há poucas compras", () => {
    const v = compararVersoes(braco(200, 2, 20), braco(200, 3, 24));
    expect(v.metrica).toBe("pix");
    expect(v.lider).toBe("B");
    expect(v.confiavel).toBe(false);
    expect(v.texto).toContain("sorte");
  });
});
