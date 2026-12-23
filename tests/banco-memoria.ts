/** Banco em memória com o pedaço do Prisma que o motor de mensagens usa. Serve para rodar o motor de verdade no teste. */
type Linha = Record<string, unknown>;
type Where = Record<string, unknown>;

const n = (v: unknown) => (v instanceof Date ? v.getTime() : v) as never;
function casa(l: Linha, where: Where = {}): boolean {
  return Object.entries(where).every(([k, c]) => {
    if (c === undefined) return true;
    if (k === "OR") return (c as Where[]).some((w) => casa(l, w));
    if (k === "NOT") return !casa(l, c as Where);
    if (k.includes("_") && c && typeof c === "object") return casa(l, c as Where); // chave composta
    const v = l[k] ?? null;
    if (c === null || typeof c !== "object" || c instanceof Date) return n(v) === n(c);
    return Object.entries(c as Where).every(([op, x]) => {
      if (x === undefined) return true;
      if (op === "in") return (x as unknown[]).includes(v);
      if (op === "not") return n(v) !== n(x);
      if (v === null) return false;
      if (op === "gt") return n(v) > n(x);
      if (op === "gte") return n(v) >= n(x);
      if (op === "lt") return n(v) < n(x);
      if (op === "lte") return n(v) <= n(x);
      if (op === "contains") return String(v).includes(String(x));
      if (op === "startsWith") return String(v).startsWith(String(x));
      throw new Error(`filtro ${k}.${op} não existe no banco de teste`);
    });
  });
}

/** Relações: modelo → campo → [tabela, chave]. */
const RELACOES: Record<string, Record<string, [string, string]>> = {
  followUp: { bot: ["bot", "botId"], order: ["order", "orderId"] },
  order: { bot: ["bot", "botId"], plan: ["plan", "planId"] },
  plan: { bot: ["bot", "botId"], channel: ["channel", "channelId"] },
  membership: { bot: ["bot", "botId"], channel: ["channel", "channelId"], plan: ["plan", "planId"] },
};
const PADRAO: Record<string, Linha> = { followUp: { status: "pending", payloadJson: "{}", orderId: null } };

type Ordem = Record<string, "asc" | "desc">;
type Args = { where?: Where; data?: Linha | Linha[]; include?: Record<string, unknown>; orderBy?: Ordem | Ordem[]; take?: number; create?: Linha };

export function bancoMemoria() {
  const tabelas: Record<string, Linha[]> = {};
  const travas = new Map<string, number>();
  let seq = 0;
  const tab = (m: string) => (tabelas[m] ??= []);
  const incluir = (m: string, l: Linha, include?: Record<string, unknown>): Linha => {
    const r = { ...l };
    for (const [campo, sub] of Object.entries(include ?? {})) {
      const [t, chave] = RELACOES[m][campo];
      const alvo = tab(t).find((x) => x.id === l[chave]);
      r[campo] = alvo ? incluir(t, alvo, (sub as { include?: Record<string, unknown> }).include) : null;
    }
    return r;
  };
  const modelo = (m: string) => {
    const achar = (a: Args = {}) => {
      let r = tab(m).filter((l) => casa(l, a.where));
      const chaves = [a.orderBy ?? {}].flat().flatMap((o) => Object.entries(o));
      const comparar = (x: unknown, y: unknown) => (n(x) > n(y) ? 1 : n(x) < n(y) ? -1 : 0);
      if (chaves.length) r = [...r].sort((x, y) => chaves.reduce((d, [c, dir]) => d || comparar(x[c], y[c]) * (dir === "desc" ? -1 : 1), 0));
      return a.take ? r.slice(0, a.take) : r;
    };
    const criar = (d: Linha) => {
      const l = { id: `${m}${String((seq += 1)).padStart(6, "0")}`, createdAt: new Date(), updatedAt: new Date(), ...PADRAO[m], ...d };
      tab(m).push(l);
      return l;
    };
    const mudar = (ls: Linha[], d: Linha) => ls.forEach((l) => Object.assign(l, d, { updatedAt: new Date() }));
    return {
      findMany: async (a?: Args) => achar(a).map((l) => incluir(m, l, a?.include)),
      findFirst: async (a?: Args) => achar(a).map((l) => incluir(m, l, a?.include))[0] ?? null,
      findUnique: async (a?: Args) => achar(a).map((l) => incluir(m, l, a?.include))[0] ?? null,
      count: async (a?: Args) => achar(a).length,
      create: async (a: Args) => ({ ...criar(a.data as Linha) }),
      createMany: async (a: Args) => ({ count: (a.data as Linha[]).map(criar).length }),
      update: async (a: Args) => {
        const l = achar(a);
        if (!l.length) throw new Error(`${m}: nada para atualizar`);
        mudar(l, a.data as Linha);
        return { ...l[0] };
      },
      updateMany: async (a: Args) => {
        const l = achar(a);
        mudar(l, a.data as Linha);
        return { count: l.length };
      },
      upsert: async (a: Args) => ({ ...(achar(a)[0] ?? criar(a.create as Linha)) }),
      deleteMany: async (a: Args) => {
        if (m === "trava") travas.delete(String(a.where?.id));
        const fora = new Set(achar(a));
        tabelas[m] = tab(m).filter((l) => !fora.has(l));
        return { count: fora.size };
      },
    };
  };
  const modelos: Record<string, unknown> = {
    $executeRaw: async (_: unknown, id: string, expiresAt: Date, agora: Date) => {
      if ((travas.get(id) ?? 0) > agora.getTime()) return 0;
      travas.set(id, expiresAt.getTime());
      return 1;
    },
  };
  const db = new Proxy(modelos, { get: (o, k: string) => (o[k] ??= modelo(k)) });
  const limpar = () => {
    for (const k of Object.keys(tabelas)) delete tabelas[k];
    travas.clear();
  };
  return { db, tab, limpar };
}
