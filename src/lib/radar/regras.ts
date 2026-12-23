/** RADAR: validações usadas pelo painel e pelo MCP. Sem banco: o navegador também usa. */
import { z } from "zod";
import { CONFIRMACAO, ITENS_CHECKLIST, OBJETIVOS, REDES, RESPOSTAS, STATUS, TIPOS_LINK, type ItemChecklist, type TipoLink } from "./config";

/** Aceita só http/https. Sem protocolo ("instagram.com/x"), completa com https. O servidor nunca acessa o link. */
export function normalizarUrl(bruta: string): string {
  const texto = bruta.trim();
  const erro = new Error("Link inválido: use um endereço http ou https");
  if (!texto || /\s/.test(texto)) throw erro;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(texto) ? texto : `https://${texto}`);
  } catch {
    throw erro;
  }
  if (!["http:", "https:"].includes(u.protocol) || !u.hostname.includes(".") || u.username || u.password) throw erro;
  return u.toString();
}

const HOST_IGUAL: Record<string, string> = { "twitter.com": "x.com", "telegram.me": "t.me", "fb.com": "facebook.com" };
const PERFIL_SEM_MAIUSCULA = ["instagram.com", "tiktok.com", "x.com", "t.me", "facebook.com"];
const RASTREIO = /^(utm_.*|fbclid|gclid|ttclid|igsh|igshid|mibextid|_t|_r)$/i;

/** Chave para comparar links: ignora protocolo, www, barra final, UTM e, em perfis, maiúsculas e parâmetros. */
export function chaveDoLink(url: string): string {
  const u = new URL(url);
  let host = u.hostname.toLowerCase().replace(/^(www|m|web|pt-br)\./, "");
  host = HOST_IGUAL[host] ?? host;
  let caminho = u.pathname.replace(/\/+$/, "");
  const params = [...u.searchParams].filter(([k]) => !RASTREIO.test(k));

  if (host === "facebook.com" && caminho.startsWith("/ads/library")) {
    // a Biblioteca de Anúncios põe filtros no link; o que identifica é a página, o anúncio ou a busca
    const id = ["view_all_page_id", "id", "q"].map((k) => [k, u.searchParams.get(k)]).find(([, v]) => v);
    return `${host}/ads/library${id ? `?${id[0]}=${id[1]}` : ""}`;
  }
  // perfil = um nome só no caminho; convites (t.me/+abc) e posts diferenciam maiúsculas
  const perfil = PERFIL_SEM_MAIUSCULA.includes(host) && /^\/[^/+]+$/.test(caminho);
  if (perfil) {
    caminho = caminho.toLowerCase();
    if (caminho !== "/profile.php") return host + caminho;
  }
  params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const busca = params.length ? `?${new URLSearchParams(params)}` : "";
  return host + (u.port ? `:${u.port}` : "") + caminho + busca;
}

/** Sugere o tipo pelo endereço; a pessoa pode trocar. */
export function adivinharTipo(url: string): TipoLink | null {
  let u: URL;
  try {
    u = new URL(normalizarUrl(url));
  } catch {
    return null;
  }
  const chave = chaveDoLink(u.toString());
  const host = chave.split("/")[0];
  if (host === "instagram.com") return "INSTAGRAM";
  if (host === "tiktok.com") return "TIKTOK";
  if (host === "x.com") return "X";
  if (host === "t.me") return /bot$/.test(chave.split("?")[0]) ? "BOT" : "CANAL_TELEGRAM";
  if (host === "facebook.com") return "PAGINA_ANUNCIOS";
  return ["youtube.com", "threads.net", "threads.com", "kwai.com", "reddit.com"].includes(host) ? "OUTRA_REDE" : null;
}

/** "12.300", "12,5", "12,3 mil", "1.2k", "1,5 mi" → número. Vazio → null ("não sei"). Texto inválido → erro. */
export function lerNumero(texto: string): number | null {
  const t = texto.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  const m = t.match(/^([\d.,]+)(k|mil|mi|m)?$/);
  if (!m) throw new Error(`"${texto.trim()}" não é um número`);
  let n = m[1];
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(n) && !m[2]) n = n.replace(/\./g, "");
  n = n.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) throw new Error(`"${texto.trim()}" não é um número`);
  if (!m[2]) return Number(n);
  return Math.round(Number(n) * (m[2] === "k" || m[2] === "mil" ? 1_000 : 1_000_000));
}

const MAX_INT = 2_147_483_647;
const texto = (max: number) =>
  z
    .string()
    .max(max, `Use no máximo ${max} caracteres`)
    .transform((s) => s.trim() || null)
    .nullable();
const contagem = z.number().int("Use um número inteiro").min(0, "Não pode ser negativo").max(MAX_INT, "Número alto demais").nullable();
const media = z.number().min(0, "Não pode ser negativo").max(MAX_INT, "Número alto demais").nullable();

const linkSchema = z.strictObject({
  tipo: z.enum(TIPOS_LINK),
  url: z.string().max(2000).transform((s, ctx) => {
    try {
      return normalizarUrl(s);
    } catch (e) {
      ctx.addIssue({ code: "custom", message: (e as Error).message });
      return z.NEVER;
    }
  }),
  observacao: texto(300).optional(),
});
const linksSchema = z.array(linkSchema).max(40, "Use no máximo 40 links");

const planosSchema = z
  .array(
    z.strictObject({
      nome: z.string().trim().min(1, "Dê um nome ao plano").max(80),
      precoCents: z.number().int("Preço em centavos, sem vírgula").min(0).max(100_000_000).describe("Preço em centavos (R$ 15,90 = 1590)"),
      duracaoDias: z.number().int().min(1).max(3650).nullable().optional().describe("Vazio = vitalício"),
    }),
  )
  .max(30, "Use no máximo 30 planos");

const checklistSchema = z.object(
  Object.fromEntries(ITENS_CHECKLIST.map((i) => [i, z.enum(RESPOSTAS).optional()])) as Record<
    ItemChecklist,
    z.ZodOptional<z.ZodEnum<{ SIM: "SIM"; NAO: "NAO"; NAO_VERIFICADO: "NAO_VERIFICADO" }>>
  >,
);

const nome = z.string().trim().min(1, "Informe o nome artístico").max(80);
const campos = {
  nicho: texto(80).optional(),
  tags: z
    .array(z.string().trim().min(1).max(30))
    .max(20, "Use no máximo 20 tags")
    .transform((t) => [...new Set(t.map((x) => x.toLowerCase()))])
    .optional(),
  objetivo: z.enum(OBJETIVOS).optional(),
  status: z.enum(STATUS).optional(),
  gancho: texto(3000).optional(),
  modelar: texto(3000).optional(),
  evitar: texto(3000).optional(),
  vamosTestar: texto(3000).optional(),
  observacoes: texto(3000).optional(),
  links: linksSchema.optional().describe("Lista completa: substitui a atual"),
  planos: planosSchema.optional().describe("Lista completa: substitui a atual"),
  ...checklistSchema.shape,
};

export const criarSchema = z.strictObject({
  nome,
  ...campos,
  confirmacao: z.literal(true, { error: `Confirme: "${CONFIRMACAO}"` }).describe(CONFIRMACAO),
});
export const atualizarSchema = z.strictObject({
  nome: nome.optional(),
  ...campos,
  adicionarLinks: linksSchema.optional().describe("Acrescenta links sem mexer nos atuais"),
});

/** Hoje em Brasília, AAAA-MM-DD. */
export const hojeBR = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);

const dataSchema = z.string().refine(
  (d) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && d >= "2015-01-01" && d <= hojeBR();
  },
  { error: "Data inválida ou no futuro (use AAAA-MM-DD)" },
);

export const redeSchema = z.strictObject({
  rede: z.enum(REDES),
  seguidores: contagem.default(null),
  curtidas: media.default(null).describe("Média de curtidas dos últimos 12 posts"),
  comentarios: media.default(null).describe("Média de comentários dos últimos 12 posts"),
  views: media.default(null).describe("Média de views dos últimos 12 posts"),
  postsSemana: z.number().min(0).max(1000).nullable().default(null),
});

export const medicaoSchema = z
  .strictObject({
    data: dataSchema.optional().describe("AAAA-MM-DD; vazio = hoje"),
    redes: z
      .array(redeSchema)
      .max(REDES.length)
      .default([])
      .refine((r) => new Set(r.map((x) => x.rede)).size === r.length, { error: "Cada rede entra uma vez só na medição" }),
    canalMembros: contagem.default(null),
    canalViews: media.default(null).describe("Média de views por post do canal"),
    anunciosAtivos: contagem.default(null),
    anuncioDiasNoAr: contagem.default(null).describe("Dias no ar do anúncio ativo mais antigo"),
  })
  .refine(
    (m) =>
      [m.canalMembros, m.canalViews, m.anunciosAtivos, m.anuncioDiasNoAr].some((v) => v != null) ||
      m.redes.some((r) => [r.seguidores, r.curtidas, r.comentarios, r.views, r.postsSemana].some((v) => v != null)),
    { error: "Preencha pelo menos um número (vazio quer dizer \"não sei\")" },
  );

export type CriarInput = z.infer<typeof criarSchema>;
export type AtualizarInput = z.infer<typeof atualizarSchema>;
export type MedicaoInput = z.infer<typeof medicaoSchema>;

/** Primeiro problema em português, para mostrar na tela. */
export function mensagemZod(e: z.ZodError) {
  const i = e.issues[0];
  return i.code === "custom" || /[áéíóúãõçê]| um | no | não /i.test(i.message) || i.path.length === 0
    ? i.message
    : `${i.path.join(".")}: valor inválido`;
}
