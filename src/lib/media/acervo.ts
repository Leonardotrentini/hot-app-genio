/**
 * Acervo (Etapa 3): mídias de vários bots com bot/cofre, onde cada uma é usada e há quanto tempo,
 * e cópia de mídias para outro bot (reimporta do mesmo arquivo do Drive/Dropbox — o file_id do
 * Telegram só vale no bot que importou).
 */
import { prisma } from "@/lib/prisma";
import { ACTIVE_STATUSES, kickMediaQueue, maxOrdemPorPasta, mediaView, TELEGRAM_DOWNLOAD_LIMIT } from "./library";
import { DIRECT_LIMIT_BYTES, MB } from "./sources";

const TZ = "America/Sao_Paulo";
const DIA = 86400_000;

export type UsoMidia = {
  /** etapas de fluxo (publicadas ou rascunho) que usam a mídia */
  fluxo: { stepId: string; gatilho: string; atrasoMinutos: number; atrasoSegundos?: number; ativa: boolean }[];
  start: boolean;
  postsEnviados: number;
  postsAgendados: number;
  canais: string[];
  /** último envio em post de canal (ISO) */
  ultimoPost: string | null;
};

const novoUso = (): UsoMidia => ({ fluxo: [], start: false, postsEnviados: 0, postsAgendados: 0, canais: [], ultimoPost: null });

function parseIds(json: string | null | undefined): string[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Uso de todas as mídias dos bots informados. */
export async function usoPorMidia(botIds: string[]) {
  const uso = new Map<string, UsoMidia>();
  const get = (id: string) => uso.get(id) ?? (uso.set(id, novoUso()), uso.get(id)!);
  if (!botIds.length) return uso;
  const [bots, steps, posts] = await Promise.all([
    prisma.bot.findMany({ where: { id: { in: botIds } }, select: { startMediaId: true } }),
    prisma.flowStep.findMany({
      where: { botId: { in: botIds }, midiaId: { not: null } },
      select: { id: true, midiaId: true, gatilho: true, atrasoMinutos: true, atrasoSegundos: true, ativo: true, publicado: true, excluirAoPublicar: true },
    }),
    prisma.channelPost.findMany({
      where: { botId: { in: botIds }, status: { in: ["sent", "scheduled", "draft"] }, NOT: { mediaIdsJson: "[]" } },
      select: { mediaIdsJson: true, status: true, sentAt: true, channel: { select: { title: true } } },
    }),
  ]);
  for (const b of bots) if (b.startMediaId) get(b.startMediaId).start = true;
  for (const s of steps) {
    get(s.midiaId!).fluxo.push({
      stepId: s.id,
      gatilho: s.gatilho,
      atrasoMinutos: s.atrasoMinutos,
      atrasoSegundos: s.atrasoSegundos,
      ativa: s.ativo && s.publicado && !s.excluirAoPublicar,
    });
  }
  for (const p of posts) {
    for (const id of parseIds(p.mediaIdsJson)) {
      const u = get(id);
      if (p.status === "sent") {
        u.postsEnviados += 1;
        if (p.sentAt && (!u.ultimoPost || p.sentAt.toISOString() > u.ultimoPost)) u.ultimoPost = p.sentAt.toISOString();
      } else u.postsAgendados += 1;
      if (p.channel?.title && !u.canais.includes(p.channel.title)) u.canais.push(p.channel.title);
    }
  }
  return uso;
}

export type FiltroUso = "todas" | "nunca" | "fluxo" | "posts" | "sem_uso_recente";

export async function listarAcervo(input: {
  botIds: string[];
  pasta?: string | null;
  tipo?: string | null;
  status?: string | null;
  uso?: FiltroUso | null;
  /** para "sem_uso_recente": sem post enviado há N dias (padrão 30) */
  dias?: number | null;
  q?: string | null;
  limite?: number;
  offset?: number;
}) {
  const bots = await prisma.bot.findMany({
    where: { id: { in: input.botIds } },
    select: { id: true, name: true, username: true, vaultChatId: true, vaultTitle: true, vaultStatus: true, modelo: { select: { nome: true } } },
    orderBy: { name: "asc" },
  });
  const ids = bots.map((b) => b.id);
  const [rows, uso] = await Promise.all([
    prisma.media.findMany({
      where: {
        botId: { in: ids },
        ...(input.pasta != null && input.pasta !== "*" ? { pasta: input.pasta } : {}),
        ...(input.tipo ? { tipo: input.tipo } : {}),
        ...(input.status === "ativo" ? { status: { in: ACTIVE_STATUSES } } : input.status ? { status: input.status } : {}),
        ...(input.q ? { nomeArquivo: { contains: input.q, mode: "insensitive" as const } } : {}),
      },
      orderBy: [{ botId: "asc" }, { pasta: "asc" }, { ordem: "asc" }],
      select: {
        id: true, botId: true, pasta: true, nomeArquivo: true, tipo: true, ordem: true, status: true, erro: true,
        tamanhoBytes: true, tamanhoOriginalBytes: true, comprimido: true, duracaoSeg: true, progresso: true,
        parte: true, partes: true, tentativas: true, source: true, createdAt: true,
      },
      take: 20000,
    }),
    usoPorMidia(ids),
  ]);

  const corte = Date.now() - Math.max(1, input.dias || 30) * DIA;
  const filtro = input.uso || "todas";
  const comUso = rows
    .map((r) => ({ r, u: uso.get(r.id) ?? novoUso() }))
    .filter(({ u }) => {
      const emFluxo = u.fluxo.length > 0 || u.start;
      const emPosts = u.postsEnviados + u.postsAgendados > 0;
      if (filtro === "nunca") return !emFluxo && !emPosts;
      if (filtro === "fluxo") return emFluxo;
      if (filtro === "posts") return emPosts;
      if (filtro === "sem_uso_recente") return !emFluxo && u.postsAgendados === 0 && (!u.ultimoPost || Date.parse(u.ultimoPost) < corte);
      return true;
    });

  const vault = (b: (typeof bots)[number]) =>
    !b.vaultChatId ? "nao_definido" : b.vaultStatus === "quebrado" ? "quebrado" : b.vaultStatus === "ok" ? "ok" : "nao_verificado";
  const limite = Math.min(Math.max(input.limite ?? 200, 1), 1000);
  const offset = Math.max(input.offset ?? 0, 0);
  const pagina = comUso.slice(offset, offset + limite);

  const resumo = {
    total: rows.length,
    prontas: rows.filter((r) => r.status === "ready").length,
    comErro: rows.filter((r) => r.status === "error").length,
    nuncaUsadas: rows.filter((r) => {
      const u = uso.get(r.id);
      return r.status === "ready" && (!u || (!u.fluxo.length && !u.start && !u.postsEnviados && !u.postsAgendados));
    }).length,
    tamanhoMB: Math.round(rows.reduce((a, r) => a + Number(r.tamanhoBytes), 0) / MB),
  };

  return {
    resumo,
    filtrados: comUso.length,
    offset,
    limite,
    bots: bots.map((b) => ({
      id: b.id,
      nome: b.username ? `@${b.username}` : b.name,
      modelo: b.modelo?.nome ?? null,
      cofre: { status: vault(b), titulo: b.vaultTitle },
    })),
    pastas: [...new Set(rows.map((r) => r.pasta))].sort(),
    itens: pagina.map(({ r, u }) => ({
      ...mediaView(r),
      botId: r.botId,
      origem: r.source,
      criadoEm: r.createdAt.toISOString(),
      uso: u,
    })),
  };
}

/** Texto curto de "onde é usada" (para MCP e tooltips). */
export function descreverUso(u: UsoMidia) {
  const partes: string[] = [];
  if (u.start) partes.push("/start do bot");
  if (u.fluxo.length) partes.push(`${u.fluxo.length} etapa(s) de fluxo (${[...new Set(u.fluxo.map((f) => f.gatilho))].join(", ")})`);
  if (u.postsEnviados)
    partes.push(
      `${u.postsEnviados} post(s) enviado(s)${u.ultimoPost ? `, último em ${new Date(u.ultimoPost).toLocaleDateString("pt-BR", { timeZone: TZ })}` : ""}`,
    );
  if (u.postsAgendados) partes.push(`${u.postsAgendados} post(s) agendado(s)/rascunho`);
  if (u.canais.length) partes.push(`canais: ${u.canais.join(", ")}`);
  return partes.join(" · ") || "nunca usada";
}

/** Nome do arquivo original (tira o " (parte 1-3)" que o worker põe nas partes). */
export function nomeOriginal(nome: string) {
  return nome.replace(/ \(parte \d+-\d+\)(\.\w+)$/, "$1");
}

/**
 * Copia mídias para outro bot: cria as mesmas mídias no bot destino a partir do arquivo original
 * (Drive/Dropbox) e põe na fila do cofre dele. Vídeos divididos em partes viram um item só (o worker
 * divide de novo). Envios do computador (e mídias já prontas de até 20 MB) são copiados pelo Telegram:
 * o bot de origem baixa do próprio cofre e o destino envia ao dele (source "telegram").
 */
export async function copiarMidias(input: { ids: string[]; destinoBotId: string; pasta?: string | null; canal?: "painel" | "mcp" }) {
  const ids = [...new Set(input.ids)].filter(Boolean);
  if (!ids.length) throw new Error("Informe as mídias");
  if (ids.length > 2000) throw new Error("No máximo 2000 mídias por vez");
  const destino = await prisma.bot.findUnique({ where: { id: input.destinoBotId } });
  if (!destino) throw new Error("Bot destino não encontrado");
  const { assertVaultUsable } = await import("@/lib/vault");
  await assertVaultUsable(destino);

  const rows = await prisma.media.findMany({ where: { id: { in: ids } }, orderBy: [{ pasta: "asc" }, { ordem: "asc" }, { parte: "asc" }] });
  const naoEncontradas = ids.filter((id) => !rows.some((r) => r.id === id));
  const ignoradas: { id: string; nome: string; motivo: string }[] = [];
  const porRef = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.botId === destino.id) {
      ignoradas.push({ id: r.id, nome: r.nomeArquivo, motivo: "Já é deste bot" });
      continue;
    }
    if (r.source !== "gdrive" && r.source !== "dropbox") {
      // sem arquivo original guardado: copia pelo Telegram, a partir da mídia pronta no cofre de origem
      if (r.status !== "ready" || !r.telegramFileId || r.parte) {
        ignoradas.push({ id: r.id, nome: r.nomeArquivo, motivo: "Ainda não está pronta no bot de origem" });
        continue;
      }
      if (Number(r.tamanhoBytes) > TELEGRAM_DOWNLOAD_LIMIT) {
        ignoradas.push({ id: r.id, nome: r.nomeArquivo, motivo: "Maior que 20 MB: envie o arquivo de novo para o outro bot" });
        continue;
      }
      const viaTg = { ...r, source: "telegram", sourceRef: r.id, comprimido: false };
      const key = `telegram:${viaTg.sourceRef}`;
      if (!porRef.has(key)) porRef.set(key, viaTg);
      continue;
    }
    const key = `${r.source}:${r.sourceRef}`;
    if (!porRef.has(key)) porRef.set(key, r);
  }
  const unicos = [...porRef.values()];

  const existentes = unicos.length
    ? await prisma.media.findMany({
        where: { botId: destino.id, OR: unicos.map((r) => ({ source: r.source, sourceRef: r.sourceRef })) },
        select: { id: true, source: true, sourceRef: true, status: true },
      })
    : [];
  const jaNoDestino: string[] = [];
  const reenfileirar: { destinoId: string; origem: (typeof unicos)[number] }[] = [];
  const novos: typeof unicos = [];
  for (const r of unicos) {
    const ex = existentes.filter((e) => e.source === r.source && e.sourceRef === r.sourceRef);
    if (ex.some((e) => e.status !== "error")) jaNoDestino.push(r.nomeArquivo);
    else if (ex.length) reenfileirar.push({ destinoId: ex[0].id, origem: r });
    else novos.push(r);
  }

  const pastaAlvo = (r: (typeof unicos)[number]) => (input.pasta?.trim() ? input.pasta.trim() : r.pasta);
  const statusPara = (r: (typeof unicos)[number]) => {
    if (r.source === "telegram") return { status: "pending", erro: null };
    // partes e comprimidos: o original passava de 50 MB → o worker comprime/divide de novo
    if (r.parte || r.comprimido) return { status: "compress", erro: null };
    const bytes = Number(r.tamanhoOriginalBytes ?? r.tamanhoBytes);
    if (bytes > DIRECT_LIMIT_BYTES) {
      return r.tipo === "video" || r.parte
        ? { status: "compress", erro: null }
        : { status: "error", erro: `Arquivo de ${Math.round(bytes / MB)} MB passa do limite de 50 MB e não é vídeo` };
    }
    return { status: "pending", erro: null };
  };

  const total = novos.length + reenfileirar.length;
  if (!total) {
    return { copiadas: 0, jaNoDestino: jaNoDestino.length, ignoradas, ...(naoEncontradas.length ? { naoEncontradas } : {}) };
  }

  const job = await prisma.mediaImportJob.create({
    data: {
      botId: destino.id,
      source: novos[0]?.source ?? reenfileirar[0].origem.source,
      pasta: input.pasta?.trim() || null,
      total,
      canal: input.canal ?? "painel",
      status: "queued",
    },
  });

  const pastas = [...new Set(novos.map(pastaAlvo))];
  const ordem = await maxOrdemPorPasta(destino.id, pastas);
  if (novos.length) {
    await prisma.media.createMany({
      data: novos.map((r) => {
        const pasta = pastaAlvo(r);
        const next = (ordem.get(pasta) || 0) + 1;
        ordem.set(pasta, next);
        const st = statusPara(r);
        return {
          botId: destino.id,
          jobId: job.id,
          pasta,
          nomeArquivo: nomeOriginal(r.nomeArquivo),
          tipo: r.tipo,
          mimeType: r.mimeType,
          tamanhoBytes: r.tamanhoOriginalBytes ?? r.tamanhoBytes,
          ordem: next,
          source: r.source,
          sourceRef: r.sourceRef,
          status: st.status,
          erro: st.erro,
        };
      }),
    });
  }
  for (const { destinoId, origem } of reenfileirar) {
    const st = statusPara(origem);
    await prisma.media.update({
      where: { id: destinoId },
      data: { jobId: job.id, status: st.status, erro: st.erro, tentativas: 0, progresso: null },
    });
  }
  await kickMediaQueue(job.id);

  return {
    jobId: job.id,
    copiadas: total,
    paraComprimir: [...novos, ...reenfileirar.map((x) => x.origem)].filter((r) => statusPara(r).status === "compress").length,
    jaNoDestino: jaNoDestino.length,
    ignoradas,
    ...(naoEncontradas.length ? { naoEncontradas } : {}),
  };
}

