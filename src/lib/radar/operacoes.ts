/** RADAR: leitura e gravação. Usado pelas rotas do painel e pelo MCP, com as mesmas regras. */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { apagarArquivos, guardarJpeg, linksTemporarios } from "./arquivos";
import { MAX_PRINTS, PERGUNTA_TESTE, REDES, type Objetivo, type Status, type TipoLink } from "./config";
import type { ItemLista } from "./filtros";
import { chaveDoLink, hojeBR, type AtualizarInput, type CriarInput, type MedicaoInput } from "./regras";
import { calcularScores, tendencia, ultimo, validas, type RedeMedida } from "./score";

export class RadarErro extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
const naoAchei = () => new RadarErro("Operação não encontrada", 404);

type LinkInput = NonNullable<CriarInput["links"]>[number];
export type Duplicado = { url: string; operacaoId: string; nome: string };

function prepararLinks(links: LinkInput[], inicio = 0) {
  return links.map((l, i) => ({ ...l, observacao: l.observacao ?? null, chave: chaveDoLink(l.url), ordem: inicio + i }));
}
function recusarRepetidos(links: { url: string; chave: string }[]) {
  const vistas = new Set<string>();
  for (const l of links) {
    if (vistas.has(l.chave)) throw new RadarErro(`Link repetido nesta operação: ${l.url}`);
    vistas.add(l.chave);
  }
}
const prepararPlanos = (planos: NonNullable<CriarInput["planos"]>) =>
  planos.map((p, ordem) => ({ nome: p.nome, precoCents: p.precoCents, duracaoDias: p.duracaoDias ?? null, ordem }));

function exigirTeste(status: string | undefined, vamosTestar: string | null | undefined) {
  if (status === "TESTANDO" && !vamosTestar?.trim()) throw new RadarErro(`Para ficar em Testando, responda: "${PERGUNTA_TESTE}"`);
}

/** Onde estes links já aparecem. Só avisa: não impede salvar. */
export async function linksDuplicados(urls: string[], ignorarId?: string): Promise<Duplicado[]> {
  if (!urls.length) return [];
  const porChave = new Map(urls.map((u) => [chaveDoLink(u), u]));
  const achados = await prisma.radarLink.findMany({
    where: { chave: { in: [...porChave.keys()] }, ...(ignorarId ? { operacaoId: { not: ignorarId } } : {}) },
    select: { chave: true, operacao: { select: { id: true, nome: true } } },
  });
  return achados.map((a) => ({ url: porChave.get(a.chave)!, operacaoId: a.operacao.id, nome: a.operacao.nome }));
}

const INCLUIR = {
  links: { orderBy: { ordem: "asc" } },
  planos: { orderBy: { ordem: "asc" } },
  medicoes: { orderBy: [{ medidoEm: "asc" }, { createdAt: "asc" }] },
} satisfies Prisma.RadarOperacaoInclude;
type Linha = Prisma.RadarOperacaoGetPayload<{ include: typeof INCLUIR }>;

const comRedes = (m: Linha["medicoes"][number]) => ({ ...m, redes: m.redes as unknown as RedeMedida[] });

function resumir(op: Linha, fotoUrl: string | null): ItemLista {
  const medicoes = op.medicoes.map(comRedes);
  const ms = validas(medicoes);
  const seguidores = REDES.map((r) => ultimo(ms, (m) => m.redes.find((x) => x.rede === r)?.seguidores)?.valor).filter((v) => v != null);
  return {
    id: op.id,
    nome: op.nome,
    nicho: op.nicho,
    tags: op.tags,
    objetivo: op.objetivo as Objetivo,
    status: op.status as Status,
    vamosTestar: op.vamosTestar,
    fotoUrl,
    links: op.links.map((l) => ({ tipo: l.tipo as TipoLink, url: l.url })),
    planos: op.planos.map((p) => ({ nome: p.nome, precoCents: p.precoCents, duracaoDias: p.duracaoDias })),
    seguidores: seguidores.length ? Math.max(...seguidores) : null,
    membros: ultimo(ms, (m) => m.canalMembros)?.valor ?? null,
    anunciosAtivos: ultimo(ms, (m) => m.anunciosAtivos)?.valor ?? null,
    tendencia: tendencia(medicoes),
    scores: calcularScores(op, medicoes),
    ultimaMedicao: ms.at(-1)?.medidoEm.toISOString() ?? null,
    createdAt: op.createdAt.toISOString(),
  };
}

export async function listarOperacoes(): Promise<ItemLista[]> {
  const ops = await prisma.radarOperacao.findMany({ include: INCLUIR, orderBy: { createdAt: "desc" } });
  const urls = await linksTemporarios(ops.flatMap((o) => (o.fotoPath ? [o.fotoPath] : [])));
  return ops.map((o) => resumir(o, (o.fotoPath && urls.get(o.fotoPath)) || null));
}

export async function verOperacao(id: string) {
  const op = await prisma.radarOperacao.findUnique({ where: { id }, include: INCLUIR });
  if (!op) throw naoAchei();
  const [urls, duplicados] = await Promise.all([
    linksTemporarios([...(op.fotoPath ? [op.fotoPath] : []), ...op.prints]),
    linksDuplicados(op.links.map((l) => l.url), id),
  ]);
  const { fotoPath, prints, links, medicoes, ...resto } = op;
  return {
    ...resto,
    ...resumir(op, (fotoPath && urls.get(fotoPath)) || null),
    links: links.map((l) => ({ id: l.id, tipo: l.tipo as TipoLink, url: l.url, observacao: l.observacao })),
    prints: prints.map((path) => ({ path, url: urls.get(path) ?? null })),
    medicoes: medicoes.map(comRedes),
    duplicados,
  };
}

export async function criarOperacao(input: CriarInput, por: string) {
  const { confirmacao, links = [], planos = [], ...dados } = input;
  if (confirmacao !== true) throw new RadarErro("Falta a confirmação obrigatória");
  exigirTeste(dados.status, dados.vamosTestar);
  const novos = prepararLinks(links);
  recusarRepetidos(novos);
  const op = await prisma.radarOperacao.create({
    data: {
      ...dados,
      confirmadoEm: new Date(),
      confirmadoPor: por,
      links: { create: novos },
      planos: { create: prepararPlanos(planos) },
    },
    select: { id: true },
  });
  return { id: op.id, duplicados: await linksDuplicados(novos.map((l) => l.url), op.id) };
}

export async function atualizarOperacao(id: string, input: AtualizarInput) {
  const { links, adicionarLinks, planos, ...dados } = input;
  const urls = await prisma.$transaction(async (tx) => {
    const atual = await tx.radarOperacao.findUnique({ where: { id }, include: { links: true } });
    if (!atual) throw naoAchei();
    exigirTeste(dados.status ?? atual.status, dados.vamosTestar === undefined ? atual.vamosTestar : dados.vamosTestar);

    const base = links ? prepararLinks(links) : atual.links;
    const extras = prepararLinks(adicionarLinks ?? [], base.length);
    recusarRepetidos([...base, ...extras]);
    const criar = [...(links ? prepararLinks(links) : []), ...extras];
    await tx.radarOperacao.update({
      where: { id },
      data: {
        ...dados,
        ...(links || extras.length ? { links: { ...(links ? { deleteMany: {} } : {}), create: criar } } : {}),
        ...(planos ? { planos: { deleteMany: {}, create: prepararPlanos(planos) } } : {}),
      },
    });
    return criar.map((l) => l.url);
  });
  return { id, duplicados: await linksDuplicados(urls, id) };
}

/** Sempre uma linha nova: medição antiga nunca é sobrescrita. */
export async function registrarMedicao(operacaoId: string, input: MedicaoInput, por: string) {
  if (!(await prisma.radarOperacao.findUnique({ where: { id: operacaoId }, select: { id: true } }))) throw naoAchei();
  const { data = hojeBR(), redes, ...resto } = input;
  const comDado = redes.filter((r) => [r.seguidores, r.curtidas, r.comentarios, r.views, r.postsSemana].some((v) => v != null));
  const m = await prisma.radarMedicao.create({
    data: { ...resto, operacaoId, redes: comDado, medidoEm: new Date(`${data}T12:00:00-03:00`), criadoPor: por },
    select: { id: true },
  });
  return { id: m.id, data };
}

/** Medição digitada errada: sai do score e do gráfico, mas continua no histórico. Dá para desfazer. */
export async function desconsiderarMedicao(operacaoId: string, medicaoId: string, desconsiderar: boolean) {
  const r = await prisma.radarMedicao.updateMany({
    where: { id: medicaoId, operacaoId },
    data: { desconsideradaEm: desconsiderar ? new Date() : null },
  });
  if (!r.count) throw new RadarErro("Medição não encontrada", 404);
}

/** Confere os bytes, não só o tipo que o navegador informou. */
function exigirJpeg(b: Uint8Array) {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new RadarErro("A imagem precisa ser JPG");
}

export async function salvarFoto(id: string, jpeg: Uint8Array | null) {
  if (jpeg) exigirJpeg(jpeg);
  const op = await prisma.radarOperacao.findUnique({ where: { id }, select: { fotoPath: true } });
  if (!op) throw naoAchei();
  const fotoPath = jpeg ? await guardarJpeg(id, "foto", jpeg) : null;
  await prisma.radarOperacao.update({ where: { id }, data: { fotoPath } });
  if (op.fotoPath) await apagarArquivos([op.fotoPath]);
}

export async function adicionarPrint(id: string, jpeg: Uint8Array) {
  exigirJpeg(jpeg);
  const op = await prisma.radarOperacao.findUnique({ where: { id }, select: { prints: true } });
  if (!op) throw naoAchei();
  if (op.prints.length >= MAX_PRINTS) throw new RadarErro(`Limite de ${MAX_PRINTS} prints por operação`);
  const path = await guardarJpeg(id, "print", jpeg);
  await prisma.radarOperacao.update({ where: { id }, data: { prints: { push: path } } });
}

export async function removerPrint(id: string, path: string) {
  const op = await prisma.radarOperacao.findUnique({ where: { id }, select: { prints: true } });
  if (!op) throw naoAchei();
  if (!op.prints.includes(path)) throw new RadarErro("Print não encontrado", 404);
  await prisma.radarOperacao.update({ where: { id }, data: { prints: { set: op.prints.filter((p) => p !== path) } } });
  await apagarArquivos([path]);
}
