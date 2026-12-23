import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

type Linha = Record<string, unknown> & { id: string };
type Op = Linha & { links: Linha[]; planos: Linha[]; medicoes: Linha[] };
let ops: Op[] = [];
let seq = 0;
const novos = (l: { create?: object[] } | undefined) => (l?.create ?? []).map((x) => ({ id: `x${++seq}`, ...x }) as Linha);

/** Banco do RADAR em memória, com o mínimo que src/lib/radar/operacoes.ts usa. */
const db = {
  ...fakePrisma(),
  radarOperacao: {
    findMany: async () => ops,
    findUnique: async ({ where }: { where: { id: string } }) => ops.find((o) => o.id === where.id) ?? null,
    create: async ({ data }: { data: Record<string, never> }) => {
      const op = {
        fotoPath: null, prints: [], tags: [], nicho: null, objetivo: "MODELAR_OFERTA", status: "ACHADA", vamosTestar: null, createdAt: new Date(),
        ...data, id: `op${++seq}`, links: novos(data.links), planos: novos(data.planos), medicoes: [],
      } as unknown as Op;
      ops.push(op);
      return op;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, { deleteMany?: object; create?: object[] }> }) => {
      const op = ops.find((o) => o.id === where.id)!;
      const { links, planos, ...resto } = data;
      Object.assign(op, resto);
      if (links) op.links = [...(links.deleteMany ? [] : op.links), ...novos(links)];
      if (planos) op.planos = novos(planos);
      return op;
    },
  },
  radarLink: {
    findMany: async ({ where }: { where: { chave: { in: string[] }; operacaoId?: { not: string } } }) =>
      ops.filter((o) => o.id !== where.operacaoId?.not).flatMap((o) =>
        o.links.filter((l) => where.chave.in.includes(l.chave as string)).map((l) => ({ chave: l.chave, operacao: { id: o.id, nome: o.nome } })),
      ),
  },
  radarMedicao: {
    create: async ({ data }: { data: { operacaoId: string } }) => {
      const m = { id: `m${++seq}`, createdAt: new Date(), desconsideradaEm: null, ...data };
      ops.find((o) => o.id === data.operacaoId)!.medicoes.push(m);
      return m;
    },
    updateMany: async ({ where, data }: { where: { id: string; operacaoId: string }; data: object }) => {
      const m = ops.find((o) => o.id === where.operacaoId)?.medicoes.find((x) => x.id === where.id);
      if (m) Object.assign(m, data);
      return { count: m ? 1 : 0 };
    },
  },
  $transaction: async (fn: (tx: unknown) => unknown) => fn(db),
};
const sessao = vi.hoisted(() => ({ user: null as { name: string } | null }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => sessao.user }));

const lista = await import("@/app/api/radar/route");
const ficha = await import("@/app/api/radar/[id]/route");
const medicoes = await import("@/app/api/radar/[id]/medicoes/route");
const medicao = await import("@/app/api/radar/[id]/medicoes/[medicaoId]/route");
const foto = await import("@/app/api/radar/[id]/foto/route");
const prints = await import("@/app/api/radar/[id]/prints/route");
const links = await import("@/app/api/radar/links/route");
const mcp = await import("@/app/api/mcp/route");
const { middleware } = await import("@/middleware");
const { adivinharTipo, chaveDoLink, lerNumero, normalizarUrl } = await import("@/lib/radar/regras");
const { filtrar } = await import("@/lib/radar/filtros");

const CHAVE = "c".repeat(32);
beforeEach(() => {
  ops = [];
  sessao.user = { name: "Ana" };
  vi.stubEnv("MCP_API_KEY", CHAVE);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const req = (body?: unknown, metodo = "POST") =>
  new Request("http://x/api/radar", { method: metodo, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const ctx = <P extends object>(p: P) => ({ params: Promise.resolve(p) });
const criar = async (extra: object = {}) => {
  const r = await lista.POST(req({ nome: "Lua", confirmacao: true, ...extra }));
  return { status: r.status, d: await r.json() };
};
const mudar = async (id: string, body: object) => {
  const r = await ficha.PATCH(req(body, "PATCH"), ctx({ id }));
  return { status: r.status, d: await r.json() };
};
const insta = (url: string) => ({ tipo: "INSTAGRAM", url });
async function chamarMcp(name: string, args: object, chave = CHAVE) {
  const r = await mcp.POST(
    new Request("http://x/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${chave}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
  );
  const d = await r.json();
  return { status: r.status, erro: Boolean(d.result?.isError), texto: d.result?.content[0].text as string };
}

describe("confirmação obrigatória", () => {
  it("sem ela não cadastra, no painel e no MCP", async () => {
    for (const confirmacao of [undefined, false, "true"]) {
      const { status, d } = await criar({ confirmacao });
      expect(status).toBe(400);
      expect(d.error).toContain("Perfil público, de pessoa adulta");
      expect((await chamarMcp("radar_criar", { nome: "Lua", confirmacao })).erro).toBe(true);
    }
    expect(ops).toHaveLength(0);
  });
  it("com ela cadastra e guarda quem confirmou", async () => {
    expect((await criar()).status).toBe(201);
    expect(ops[0]).toMatchObject({ confirmadoPor: "Ana", confirmadoEm: expect.any(Date), status: "ACHADA" });
  });
});

describe("links", () => {
  it("avisa quando já está em outra operação, mas salva", async () => {
    const a = await criar({ nome: "Primeira", links: [insta("https://www.instagram.com/Lua/?igsh=abc")] });
    const b = await criar({ nome: "Segunda", links: [insta("http://instagram.com/lua")] });
    expect(b.status).toBe(201);
    expect(b.d.duplicados).toEqual([{ url: "http://instagram.com/lua", operacaoId: a.d.id, nome: "Primeira" }]);
    expect((await (await ficha.GET(req(undefined, "GET"), ctx({ id: a.d.id }))).json()).duplicados[0].nome).toBe("Segunda");
    const q = await links.GET(new Request(`http://x/api/radar/links?url=instagram.com/lua&ignorar=${a.d.id}`));
    expect((await q.json()).duplicados.map((x: { nome: string }) => x.nome)).toEqual(["Segunda"]);
  });
  it("recusa o mesmo link duas vezes na mesma operação", async () => {
    const { d } = await criar({ links: [insta("https://instagram.com/lua")] });
    expect((await mudar(d.id, { adicionarLinks: [insta("https://www.instagram.com/lua/")] })).status).toBe(400);
    expect((await mudar(d.id, { adicionarLinks: [{ tipo: "BOT", url: "https://t.me/lua_bot" }] })).status).toBe(200);
    expect(ops[0].links).toHaveLength(2);
    await mudar(d.id, { links: [insta("https://instagram.com/outra")] });
    expect(ops[0].links.map((l) => l.url)).toEqual(["https://instagram.com/outra"]);
  });
  it("aceita só http e https", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "ftp://a.com/x", "file:///c:/x", "https://a:b@c.com", "nada", "https://a b.com"]) {
      expect((await criar({ links: [insta(url)] })).status, url).toBe(400);
    }
    expect(normalizarUrl("instagram.com/lua")).toBe("https://instagram.com/lua");
  });
  it("a chave ignora rastreio, mas separa o que é diferente", () => {
    const c = chaveDoLink;
    expect(c("https://twitter.com/Lua?s=20")).toBe(c("https://x.com/lua"));
    expect(c("https://lp.com/oferta/?utm_source=ig&b=2&a=1#topo")).toBe(c("https://lp.com/oferta?a=1&b=2"));
    expect(c("https://t.me/+AbC")).not.toBe(c("https://t.me/+abc"));
    const ads = "https://www.facebook.com/ads/library/?active_status=active&view_all_page_id=";
    expect(c(`${ads}1&country=BR`)).toBe(c(`${ads}1`));
    expect(c(`${ads}1`)).not.toBe(c(`${ads}2`));
  });
  it("sugere o tipo pelo endereço", () => {
    expect(["t.me/lua_bot", "t.me/+abc", "https://facebook.com/ads/library?id=1", "https://lp.com"].map(adivinharTipo)).toEqual([
      "BOT", "CANAL_TELEGRAM", "PAGINA_ANUNCIOS", null,
    ]);
  });
});

describe("status Testando", () => {
  it("só ele exige o que vamos testar", async () => {
    const { d } = await criar();
    expect((await mudar(d.id, { status: "MODELAR_ABORDAR" })).status).toBe(200);
    expect((await mudar(d.id, { status: "TESTANDO" })).d.error).toContain("O que vamos testar");
    expect((await mudar(d.id, { status: "TESTANDO", vamosTestar: "  " })).status).toBe(400);
    expect((await chamarMcp("radar_atualizar", { id: d.id, status: "TESTANDO" })).erro).toBe(true);
    expect((await mudar(d.id, { status: "TESTANDO", vamosTestar: "Order bump de R$ 9" })).status).toBe(200);
    expect((await mudar(d.id, { vamosTestar: "" })).status).toBe(400);
    expect(ops[0]).toMatchObject({ status: "TESTANDO", vamosTestar: "Order bump de R$ 9" });
  });
});

describe("medições", () => {
  const medir = (id: string, body: object) => medicoes.POST(req(body), ctx({ id }));
  it("cada uma é uma linha nova; vazio fica null, não zero", async () => {
    const { d } = await criar();
    expect((await medir(d.id, { data: "2026-12-01", canalMembros: 1000 })).status).toBe(201);
    expect((await medir(d.id, { data: "2026-12-01", canalMembros: 0 })).status).toBe(201);
    expect(ops[0].medicoes).toHaveLength(2);
    expect(ops[0].medicoes[0]).toMatchObject({ canalMembros: 1000, anunciosAtivos: null, canalViews: null });
    expect(ops[0].medicoes[1].canalMembros).toBe(0);
  });
  it("recusa vazia, negativa, no futuro, data impossível e operação inexistente", async () => {
    const { d } = await criar();
    for (const b of [{}, { redes: [{ rede: "X" }] }, { canalMembros: -1 }, { canalMembros: 1, data: "2999-01-01" }, { canalMembros: 1, data: "2026-02-30" }])
      expect((await medir(d.id, b)).status).toBe(400);
    expect((await medir("nada", { canalMembros: 1 })).status).toBe(404);
    expect(ops[0].medicoes).toHaveLength(0);
  });
  it("desconsiderar tira do score e mantém no histórico", async () => {
    const { d } = await criar();
    await medir(d.id, { canalMembros: 1000 });
    const r = await medicao.PATCH(req({ desconsiderar: true }, "PATCH"), ctx({ id: d.id, medicaoId: ops[0].medicoes[0].id }));
    expect(r.status).toBe(200);
    const f = await (await ficha.GET(req(undefined, "GET"), ctx({ id: d.id }))).json();
    expect(f.medicoes).toHaveLength(1);
    expect(f.medicoes[0].canalMembros).toBe(1000);
    expect(f.scores.PARCERIA.score).toBeNull();
  });
  it("lê números do jeito que a pessoa digita", () => {
    expect(["", "12.300", "12,5", "12,3 mil", "1.2k", "1,5 mi", "0"].map(lerNumero)).toEqual([null, 12300, 12.5, 12300, 1200, 1500000, 0]);
    expect(() => lerNumero("uns 10")).toThrow();
  });
});

describe("permissões", () => {
  it("sem sessão, todas as rotas respondem 401 e nada muda", async () => {
    const { d } = await criar();
    sessao.user = null;
    const c = ctx({ id: d.id, medicaoId: "m" });
    const respostas = await Promise.all([
      lista.GET(), lista.POST(req({ nome: "B", confirmacao: true })), links.GET(req(undefined, "GET")),
      ficha.GET(req(undefined, "GET"), c), ficha.PATCH(req({ nome: "Z" }, "PATCH"), c),
      medicoes.POST(req({ canalMembros: 1 }), c), medicao.PATCH(req({ desconsiderar: true }, "PATCH"), c),
      foto.POST(req({}), c), foto.DELETE(req(undefined, "DELETE"), c), prints.POST(req({}), c), prints.DELETE(req({ path: "a" }, "DELETE"), c),
    ]);
    expect(respostas.map((r) => r.status)).toEqual(respostas.map(() => 401));
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ nome: "Lua", medicoes: [] });
  });
  it("o middleware barra a tela e a API, e deixa passar com sessão", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k");
    const ir = (p: string, cookie = "") => middleware(new NextRequest(`http://x${p}`, { headers: { cookie } }));
    expect((await ir("/api/radar")).status).toBe(401);
    expect((await ir("/radar/op1")).headers.get("location")).toBe("http://x/login");
    const token = await new SignJWT({ sub: "u" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(process.env.AUTH_SECRET || "dev-secret-local-only"));
    expect((await ir("/api/radar", `fh_session=${token}`)).status).toBe(200);
  });
  it("o MCP exige a chave", async () => {
    expect((await chamarMcp("radar_listar", {}, "errada".repeat(6))).status).toBe(401);
  });
  it("não aceita campo que não existe (ex.: telefone)", async () => {
    expect((await criar({ telefone: "11999999999" })).status).toBe(400);
  });
});

describe("MCP", () => {
  it("cria, mede, lista e vê, sem devolver imagem", async () => {
    const { id } = JSON.parse((await chamarMcp("radar_criar", {
      nome: "Lua", confirmacao: true, temLp: "SIM", links: [{ tipo: "CHECKOUT", url: "https://pay.com/x" }], planos: [{ nome: "Mensal", precoCents: 1990, duracaoDias: 30 }],
    })).texto);
    const m = JSON.parse((await chamarMcp("radar_registrar_medicao", { id, medicao: { canalMembros: 1000, anunciosAtivos: 3 } })).texto);
    expect(m.scores.MODELAR_OFERTA.score).toBeGreaterThan(0);
    const l = JSON.parse((await chamarMcp("radar_listar", { comAnuncio: true, comCheckout: true, preco: "ate20" })).texto);
    expect(l).toMatchObject({ total: 1, operacoes: [{ id, membros: 1000, temFoto: false }] });
    const v = await chamarMcp("radar_ver", { id });
    expect(v.texto).not.toContain("fotoUrl");
    expect(JSON.parse(v.texto).scores.PARCERIA.criterios).toHaveLength(5);
    expect(ops[0]).toMatchObject({ confirmadoPor: "MCP" });
  });
});

describe("imagens", () => {
  it("recusa arquivo que só diz ser JPG", async () => {
    const { d } = await criar();
    const form = () => {
      const f = new FormData();
      f.append("file", new File(["<svg>"], "x.jpg", { type: "image/jpeg" }));
      return new Request("http://x", { method: "POST", body: f });
    };
    expect((await foto.POST(form(), ctx({ id: d.id }))).status).toBe(400);
    expect((await prints.POST(form(), ctx({ id: d.id }))).status).toBe(400);
  });
});

describe("filtros", () => {
  it("combina, ignora acento e põe quem não tem dado no fim", async () => {
    await criar({ nome: "Ágata", nicho: "Fitness", planos: [{ nome: "a", precoCents: 5000 }] });
    await criar({ nome: "Bia", nicho: "Fitness", temLp: "SIM" });
    await criar({ nome: "Cris", nicho: "Casal", temLp: "NAO", status: "ARQUIVADA" });
    const { operacoes } = await (await lista.GET()).json();
    const nomes = (f: object) => filtrar(operacoes as Parameters<typeof filtrar>[0], f).map((o) => o.nome);
    expect(nomes({ ordem: "score" })).toEqual(["Bia", "Cris", "Ágata"]);
    expect(nomes({ busca: "agata" })).toEqual(["Ágata"]);
    expect(nomes({ nicho: "fitness", faixa: "sem_score" })).toEqual(["Ágata"]);
    expect(nomes({ status: "ARQUIVADA" })).toEqual(["Cris"]);
    expect(nomes({ preco: "50a100" })).toEqual(["Ágata"]);
    expect(nomes({ comCheckout: true })).toEqual([]);
  });
});
