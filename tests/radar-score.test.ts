import { describe, expect, it } from "vitest";
import { ITENS_CHECKLIST, PESOS, type ItemChecklist, type Resposta } from "@/lib/radar/config";
import { calcularScore, faixaDoScore, interpolar, tendencia, type Checklist, type Medicao, type RedeMedida } from "@/lib/radar/score";

const checklist = (p: Partial<Record<ItemChecklist, Resposta>> = {}) =>
  ({ ...Object.fromEntries(ITENS_CHECKLIST.map((i) => [i, "NAO_VERIFICADO"])), ...p }) as Checklist;
const rede = (p: Partial<RedeMedida> = {}): RedeMedida => ({
  rede: "INSTAGRAM", seguidores: null, curtidas: null, comentarios: null, views: null, postsSemana: null, ...p,
});
const med = (dia: string, p: Partial<Medicao> = {}): Medicao => ({
  medidoEm: `${dia}T15:00:00Z`, redes: [], canalMembros: null, canalViews: null, anunciosAtivos: null, anuncioDiasNoAr: null, ...p,
});
const nota = (s: ReturnType<typeof calcularScore>, c: string) => s.criterios.find((x) => x.criterio === c)!.nota;

/** crescimento 5% → 50; engajamento 3% → 60; canal 1.000 e 25% → 50; escala 5 (60), 30 dias (70), 3 posts (50) → 62 */
const COMPLETO = [
  med("2026-11-01", { canalMembros: 1000, redes: [rede({ seguidores: 10_000 })] }),
  med("2026-12-01", {
    canalMembros: 1000, canalViews: 250, anunciosAtivos: 5, anuncioDiasNoAr: 30,
    redes: [rede({ seguidores: 10_500, curtidas: 300, comentarios: 15, postsSemana: 3 })],
  }),
];
/** 15 + 25 = 40 de 100 */
const FUNIL = checklist({ temLp: "SIM", temBotCheckout: "SIM", temPrevias: "NAO", temDoisPlanos: "NAO", temOrderBump: "NAO", temDownsell: "NAO", temRecuperacaoPix: "NAO" });

describe("interpolação e faixas", () => {
  it("é linear entre os pontos e limitada nas pontas", () => {
    const c = [[0, 20], [5, 50], [15, 80]] as const;
    expect([-3, 0, 2.5, 5, 10, 99].map((v) => interpolar(v, c))).toEqual([20, 20, 35, 50, 65, 80]);
  });
  it("75 prioridade, 74,9 observar, 49,9 arquivar", () => {
    expect([75, 74.9, 50, 49.9, 0].map(faixaDoScore)).toEqual(["prioridade", "observar", "observar", "arquivar", "arquivar"]);
  });
  it("os pesos de cada objetivo somam 100", () => {
    for (const p of Object.values(PESOS)) expect(Object.values(p).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe("score nos dois objetivos", () => {
  it("MODELAR_OFERTA com todos os dados", () => {
    const s = calcularScore("MODELAR_OFERTA", FUNIL, COMPLETO);
    expect(s.criterios.map((c) => c.nota)).toEqual([50, 60, 50, 40, 62]);
    expect(s.score).toBe(51.8); // (25*50 + 20*60 + 20*50 + 20*40 + 15*62) / 100
    expect(s).toMatchObject({ confianca: 100, provisorio: false, faixa: "observar" });
  });
  it("PARCERIA inverte a nota de Oferta", () => {
    const s = calcularScore("PARCERIA", FUNIL, COMPLETO);
    expect(nota(s, "oferta")).toBe(60);
    expect(s.score).toBe(56.2); // (25*50 + 30*60 + 15*50 + 20*60 + 10*62) / 100
  });
});

describe("dado faltando e confiança", () => {
  it("sem nenhum dado: sem score", () => {
    expect(calcularScore("PARCERIA", checklist(), [])).toMatchObject({ score: null, confianca: 0, provisorio: false, faixa: null });
  });
  it("redistribui o peso, também dentro do critério, e fica provisório", () => {
    const s = calcularScore("MODELAR_OFERTA", checklist({ temBotCheckout: "SIM", temLp: "NAO" }), [med("2026-12-01", { canalMembros: 1000 })]);
    expect(nota(s, "canal")).toBe(40);
    expect(nota(s, "oferta")).toBe(62.5); // 25 de 40 pontos verificados
    expect(s.score).toBe(51.3); // (20*40 + 20*62,5) / 40
    expect(s.confianca).toBe(18); // 20 * 50% + 20 * 40%
    expect(s.provisorio).toBe(true);
  });
  it("zero informado conta; vazio não", () => {
    const so = (p: Partial<Medicao>) => calcularScore("MODELAR_OFERTA", checklist(), [med("2026-12-01", p)]);
    expect(so({ anunciosAtivos: 0 }).score).toBe(0);
    expect(so({}).score).toBeNull();
    expect(so({ redes: [rede({ seguidores: 0, curtidas: 0, comentarios: 0 })] }).score).toBeNull();
    expect(so({ redes: [rede({ seguidores: 100, curtidas: 5 })] }).score).toBeNull(); // comentários: não sei
  });
  it("campo vazio na medição nova usa o último valor conhecido", () => {
    const s = calcularScore("MODELAR_OFERTA", checklist(), [med("2026-12-01", { canalMembros: 1000 }), med("2026-12-03", { anunciosAtivos: 5 })]);
    expect(nota(s, "canal")).toBe(40);
    expect(nota(s, "escala")).toBe(60);
  });
  it("anúncios zerados descartam os dias no ar de antes", () => {
    const s = calcularScore("MODELAR_OFERTA", checklist(), [
      med("2026-12-01", { anunciosAtivos: 5, anuncioDiasNoAr: 60 }),
      med("2026-12-05", { anunciosAtivos: 0 }),
    ]);
    expect(nota(s, "escala")).toBe(0);
  });
});

describe("engajamento", () => {
  const de = (...redes: RedeMedida[]) => nota(calcularScore("PARCERIA", checklist(), [med("2026-12-01", { redes })]), "engajamento");
  it("TikTok é por view e vale a melhor rede", () => {
    const tiktok = rede({ rede: "TIKTOK", seguidores: 10, views: 1000, curtidas: 90, comentarios: 10 });
    expect(de(tiktok)).toBe(85);
    expect(de(rede({ seguidores: 100, curtidas: 1, comentarios: 0 }), tiktok)).toBe(85);
    expect(de(rede({ seguidores: 100, curtidas: 10, comentarios: 0 }), tiktok)).toBe(100);
  });
});

describe("crescimento", () => {
  const cresc = (...ms: Medicao[]) => nota(calcularScore("MODELAR_OFERTA", checklist(), ms), "crescimento");
  const membros = (dia: string, n: number) => med(dia, { canalMembros: n });
  it("1 medição, ou 2 com menos de 7 dias: sem nota", () => {
    expect(cresc(membros("2026-12-01", 100))).toBeNull();
    expect(cresc(membros("2026-12-01", 100), membros("2026-12-07", 200))).toBeNull();
  });
  it("2 medições com 7 dias: normaliza para 30", () => {
    const ms = [membros("2026-12-08", 1035), membros("2026-12-01", 1000)];
    expect(tendencia(ms)).toMatchObject({ dias: 7, origem: "membros do canal" });
    expect(tendencia(ms)!.variacao30d).toBeCloseTo(15);
    expect(cresc(...ms)).toBe(80);
  });
  it("parado vale 20 e queda vale 0", () => {
    expect(cresc(membros("2026-11-01", 100), membros("2026-12-01", 100))).toBe(20);
    expect(cresc(membros("2026-11-01", 100), membros("2026-12-01", 99))).toBe(0);
  });
  it("usa a maior variação e compara cada rede só com ela mesma", () => {
    const t = tendencia([
      med("2026-11-01", { canalMembros: 1000, redes: [rede({ seguidores: 100 })] }),
      med("2026-12-01", { canalMembros: 900, redes: [rede({ rede: "TIKTOK", seguidores: 9000 }), rede({ seguidores: 105 })] }),
    ]);
    expect(t).toMatchObject({ origem: "seguidores no Instagram" });
    expect(t!.variacao30d).toBeCloseTo(5);
  });
  it("compara com a medição mais próxima de 30 dias antes e ignora desconsideradas", () => {
    const ms = [membros("2026-06-01", 10), membros("2026-11-01", 1000), membros("2026-11-20", 1), membros("2026-12-01", 1050)];
    expect(tendencia(ms)!.variacao30d).toBeCloseTo(5);
    ms[1].desconsideradaEm = "2026-12-02T00:00:00Z";
    expect(tendencia(ms)!.dias).toBe(11);
  });
});
