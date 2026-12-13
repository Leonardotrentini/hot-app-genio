/**
 * Insights dos canais (Etapa 2): o que cada post gerou (reações, /start pelo link do post, PIX, vendas),
 * melhores horários, tipo de conteúdo, crescimento do canal e fadiga de mídia repetida.
 * Horários sempre em Brasília (UTC-3, sem horário de verão).
 *
 * Views não existem na Bot API do Telegram; dependem da decisão sobre MTProto (ver plano).
 */
import { prisma } from "@/lib/prisma";
import { postIdFromOrigem, postOrigem } from "@/lib/events";
import type { Periodo } from "@/lib/flow-insights";

const DIA = 86400_000;
const BRT = 3 * 3600_000;
const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** Data "de parede" de Brasília (use getUTC*). */
const brt = (d: Date) => new Date(d.getTime() - BRT);
const diaBRT = (d: Date) => brt(d).toISOString().slice(0, 10);
const strip = (t: string) => t.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const media = (a: number, n: number) => (n ? Math.round((a / n) * 10) / 10 : 0);
const num = (v: number) => v.toLocaleString("pt-BR");
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

function ids(json: string | null | undefined): string[] {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Canais de venda/prévia dos bots (sem os canais-cofre). */
export async function canaisDosBots(botIds: string[], channelIds?: string[] | null) {
  if (!botIds.length) return [];
  const bots = await prisma.bot.findMany({ where: { id: { in: botIds } }, select: { vaultChatId: true } });
  const cofres = bots.map((b) => b.vaultChatId).filter((c): c is string => Boolean(c));
  return prisma.channel.findMany({
    where: {
      botId: { in: botIds },
      ...(cofres.length ? { chatId: { notIn: cofres } } : {}),
      ...(channelIds?.length ? { id: { in: channelIds } } : {}),
    },
    select: { id: true, title: true, botId: true, chatId: true, isActive: true, bot: { select: { username: true, name: true } } },
    orderBy: { title: "asc" },
  });
}

export type PostMetricas = {
  id: string;
  channelId: string;
  canal: string;
  sentAt: string;
  diaSemana: number;
  hora: number;
  tipo: "video" | "foto" | "album" | "texto" | "arquivo";
  texto: string;
  tamanhoTexto: number;
  temLink: boolean;
  midias: string[];
  /** quantas vezes a 1ª mídia já tinha sido postada antes + 1 (em qualquer canal) */
  usoDaMidia: number | null;
  reacoes: number;
  starts: number;
  pix: number;
  vendas: number;
  receitaCents: number;
};

type Agg = { posts: number; reacoes: number; starts: number; pix: number; vendas: number; receitaCents: number };
const aggVazio = (): Agg => ({ posts: 0, reacoes: 0, starts: 0, pix: 0, vendas: 0, receitaCents: 0 });
function somar(a: Agg, p: PostMetricas) {
  a.posts += 1;
  a.reacoes += p.reacoes;
  a.starts += p.starts;
  a.pix += p.pix;
  a.vendas += p.vendas;
  a.receitaCents += p.receitaCents;
}
const porPost = (nome: string, a: Agg) => ({
  grupo: nome,
  posts: a.posts,
  reacoesPorPost: media(a.reacoes, a.posts),
  startsPorPost: media(a.starts, a.posts),
  vendas: a.vendas,
  receitaCents: a.receitaCents,
  conversao: pct(a.vendas, a.starts),
});

/** Métricas de cada post enviado no período. */
async function metricasPosts(channelIds: string[], periodo: Periodo, titulos: Map<string, string>) {
  const posts = await prisma.channelPost.findMany({
    where: { channelId: { in: channelIds }, status: "sent", sentAt: { gte: periodo.desde, lte: periodo.ate } },
    select: { id: true, botId: true, channelId: true, message: true, mediaType: true, mediaIdsJson: true, sentAt: true },
    orderBy: { sentAt: "asc" },
    take: 5000,
  });
  if (!posts.length) return [];
  const postIds = posts.map((p) => p.id);
  const origens = postIds.map(postOrigem);
  const todasMidias = [...new Set(posts.flatMap((p) => ids(p.mediaIdsJson)))];
  const botIds = [...new Set(posts.map((p) => p.botId))];

  const [reacoes, starts, pix, midias, historico] = await Promise.all([
    prisma.event.findMany({
      where: { tipo: "post_reacoes", postId: { in: postIds } },
      select: { postId: true, quantidade: true, metaJson: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.event.groupBy({ by: ["postId"], where: { tipo: "start", postId: { in: postIds } }, _count: true }),
    prisma.event.findMany({
      where: { tipo: { in: ["pix_gerado", "pix_pago"] }, origem: { in: origens } },
      select: { tipo: true, origem: true, valorCents: true },
    }),
    todasMidias.length
      ? prisma.media.findMany({ where: { id: { in: todasMidias } }, select: { id: true, nomeArquivo: true, tipo: true } })
      : Promise.resolve([]),
    // histórico de uso (todas as datas) para saber se a mídia já tinha sido postada antes
    todasMidias.length
      ? prisma.channelPost.findMany({
          where: { botId: { in: botIds }, status: "sent", NOT: { mediaIdsJson: "[]" }, sentAt: { lte: periodo.ate } },
          select: { id: true, mediaIdsJson: true, sentAt: true },
          orderBy: { sentAt: "asc" },
          take: 20000,
        })
      : Promise.resolve([]),
  ]);

  // reações: o evento guarda o total do momento por mensagem → último valor de cada mensagem, somado
  const reacoesPorPost = new Map<string, number>();
  const ultimoPorMsg = new Map<string, number>();
  for (const e of reacoes) {
    let msg = "?";
    try {
      msg = String(JSON.parse(e.metaJson || "{}").messageId ?? "?");
    } catch {
      /* sem meta */
    }
    ultimoPorMsg.set(`${e.postId}|${msg}`, e.quantidade ?? 0);
  }
  for (const [k, v] of ultimoPorMsg) {
    const pid = k.split("|")[0];
    reacoesPorPost.set(pid, (reacoesPorPost.get(pid) || 0) + v);
  }
  const startsPorPost = new Map(starts.map((s) => [s.postId as string, s._count as number]));
  const pixPorPost = new Map<string, { pix: number; vendas: number; receitaCents: number }>();
  for (const e of pix) {
    const pid = postIdFromOrigem(e.origem);
    if (!pid) continue;
    const a = pixPorPost.get(pid) ?? { pix: 0, vendas: 0, receitaCents: 0 };
    if (e.tipo === "pix_gerado") a.pix += 1;
    else {
      a.vendas += 1;
      a.receitaCents += e.valorCents ?? 0;
    }
    pixPorPost.set(pid, a);
  }
  const midiaPorId = new Map(midias.map((m) => [m.id, m]));
  const usoOrdem = new Map<string, number>(); // `${postId}|${mediaId}` → nº do uso
  const contagem = new Map<string, number>();
  for (const h of historico) {
    for (const mid of ids(h.mediaIdsJson)) {
      const n = (contagem.get(mid) || 0) + 1;
      contagem.set(mid, n);
      usoOrdem.set(`${h.id}|${mid}`, n);
    }
  }

  return posts.map((p): PostMetricas => {
    const mids = ids(p.mediaIdsJson);
    const tipos = mids.map((m) => midiaPorId.get(m)?.tipo);
    const tipo: PostMetricas["tipo"] =
      mids.length > 1 || p.mediaType === "album"
        ? "album"
        : (tipos[0] ?? p.mediaType) === "video"
          ? "video"
          : (tipos[0] ?? p.mediaType) === "photo"
            ? "foto"
            : (tipos[0] ?? p.mediaType) === "document"
              ? "arquivo"
              : "texto";
    const texto = strip(p.message);
    const w = brt(p.sentAt!);
    const px = pixPorPost.get(p.id);
    return {
      id: p.id,
      channelId: p.channelId,
      canal: titulos.get(p.channelId) || "?",
      sentAt: p.sentAt!.toISOString(),
      diaSemana: w.getUTCDay(),
      hora: w.getUTCHours(),
      tipo,
      texto: texto.slice(0, 160),
      tamanhoTexto: texto.length,
      temLink: /t\.me\/|https?:\/\//i.test(p.message),
      midias: mids.map((m) => midiaPorId.get(m)?.nomeArquivo || "mídia removida"),
      usoDaMidia: mids.length ? (usoOrdem.get(`${p.id}|${mids[0]}`) ?? null) : null,
      reacoes: reacoesPorPost.get(p.id) || 0,
      starts: startsPorPost.get(p.id) || 0,
      pix: px?.pix || 0,
      vendas: px?.vendas || 0,
      receitaCents: px?.receitaCents || 0,
    };
  });
}

async function movimentoMembros(channelIds: string[], periodo: Periodo) {
  return prisma.event.findMany({
    where: { tipo: { in: ["canal_entrou", "canal_saiu"] }, channelId: { in: channelIds }, createdAt: { gte: periodo.desde, lte: periodo.ate } },
    select: { tipo: true, channelId: true, createdAt: true },
    take: 50000,
  });
}

function resumoDe(posts: PostMetricas[], mov: { tipo: string }[], falhas: number) {
  const a = aggVazio();
  for (const p of posts) somar(a, p);
  return {
    postsEnviados: a.posts,
    postsFalhados: falhas,
    reacoes: a.reacoes,
    starts: a.starts,
    pix: a.pix,
    vendas: a.vendas,
    receitaCents: a.receitaCents,
    entradas: mov.filter((m) => m.tipo === "canal_entrou").length,
    saidas: mov.filter((m) => m.tipo === "canal_saiu").length,
    conversao: pct(a.vendas, a.starts),
  };
}

/** Situação atual de cada canal (não depende do período). */
async function situacaoCanais(canais: Awaited<ReturnType<typeof canaisDosBots>>) {
  const channelIds = canais.map((c) => c.id);
  const agora = new Date();
  const semana = new Date(agora.getTime() - 7 * DIA);
  const [membros, mov, ultimos, agendados, detectados] = await Promise.all([
    prisma.membership.groupBy({ by: ["channelId"], where: { channelId: { in: channelIds }, status: "active" }, _count: true }),
    prisma.event.groupBy({
      by: ["channelId", "tipo"],
      where: { tipo: { in: ["canal_entrou", "canal_saiu"] }, channelId: { in: channelIds }, createdAt: { gte: semana } },
      _count: true,
    }),
    prisma.channelPost.groupBy({ by: ["channelId"], where: { channelId: { in: channelIds }, status: "sent" }, _max: { sentAt: true } }),
    prisma.channelPost.findMany({
      where: { channelId: { in: channelIds }, status: "scheduled", scheduledAt: { gte: new Date(agora.getTime() - 3600_000) } },
      select: { channelId: true, scheduledAt: true },
      orderBy: { scheduledAt: "asc" },
      take: 10000,
    }),
    prisma.detectedChat.findMany({
      where: { OR: canais.map((c) => ({ botId: c.botId, chatId: c.chatId })) },
      select: { botId: true, chatId: true, botStatus: true, canPostMessages: true },
    }),
  ]);
  return canais.map((c) => {
    const ag = agendados.filter((a) => a.channelId === c.id);
    const det = detectados.find((d) => d.botId === c.botId && d.chatId === c.chatId);
    const n = (tipo: string) => (mov.find((m) => m.channelId === c.id && m.tipo === tipo)?._count as number | undefined) || 0;
    const prox48 = ag.filter((a) => a.scheduledAt && a.scheduledAt.getTime() < agora.getTime() + 2 * DIA).length;
    return {
      id: c.id,
      titulo: c.title,
      bot: c.bot.username ? `@${c.bot.username}` : c.bot.name,
      botId: c.botId,
      ativo: c.isActive,
      membrosAtivos: (membros.find((m) => m.channelId === c.id)?._count as number | undefined) || 0,
      entradas7d: n("canal_entrou"),
      saidas7d: n("canal_saiu"),
      ultimoPost: ultimos.find((u) => u.channelId === c.id)?._max.sentAt?.toISOString() ?? null,
      proximoPost: ag[0]?.scheduledAt?.toISOString() ?? null,
      agendados: ag.length,
      agendados48h: prox48,
      // dias (Brasília) com agendamento nos próximos 14 dias, para o calendário
      agenda: Object.entries(
        ag.reduce<Record<string, number>>((acc, a) => {
          if (a.scheduledAt && a.scheduledAt.getTime() < agora.getTime() + 14 * DIA) acc[diaBRT(a.scheduledAt)] = (acc[diaBRT(a.scheduledAt)] || 0) + 1;
          return acc;
        }, {}),
      ).map(([dia, posts]) => ({ dia, posts })),
      bot_no_canal: det ? { status: det.botStatus, podePostar: det.canPostMessages } : null,
    };
  });
}

function sacadas(d: {
  resumo: ReturnType<typeof resumoDe>;
  posts: PostMetricas[];
  porHora: { hora: number; posts: number; starts: number; reacoes: number }[];
  porTipo: ReturnType<typeof porPost>[];
  canais: Awaited<ReturnType<typeof situacaoCanais>>;
  temReacoes: boolean;
}) {
  const s: { nivel: "bom" | "atencao" | "info"; texto: string }[] = [];
  const { resumo: r, posts } = d;

  for (const c of d.canais) {
    if (c.bot_no_canal && (c.bot_no_canal.status !== "administrator" || !c.bot_no_canal.podePostar)) {
      s.push({ nivel: "atencao", texto: `${c.titulo}: o bot não é admin com permissão de postar — os posts agendados vão falhar.` });
    }
    if (c.ativo && c.ultimoPost && !c.agendados48h) {
      s.push({ nivel: "atencao", texto: `${c.titulo}: nada agendado para as próximas 48 h.` });
    }
  }
  if (r.postsFalhados) s.push({ nivel: "atencao", texto: `${r.postsFalhados} post(s) falharam no período — veja o histórico do canal.` });
  if (!posts.length) return s;
  if (r.starts > 0 && r.starts < 8) {
    s.push({ nivel: "info", texto: `Só ${r.starts} /start vieram de posts no período — ainda pouco para comparar horários e tipos de conteúdo.` });
  }

  // melhor janela de 3 h por /start (ou reações, se ainda não há /start)
  // só compara quando há volume (senão 1 /start vira "2,8× melhor")
  const MIN = 8;
  const metrica = r.starts >= MIN ? "starts" : d.temReacoes && r.reacoes >= MIN * 3 ? "reacoes" : null;
  if (metrica) {
    const nome = metrica === "starts" ? "/start" : "reações";
    const geral = (metrica === "starts" ? r.starts : r.reacoes) / r.postsEnviados;
    const janelas = [];
    for (let h = 0; h < 24; h += 3) {
      const hs = d.porHora.filter((x) => x.hora >= h && x.hora < h + 3);
      const n = hs.reduce((a, x) => a + x.posts, 0);
      const v = hs.reduce((a, x) => a + (metrica === "starts" ? x.starts : x.reacoes), 0);
      if (n >= 2) janelas.push({ h, n, porPost: v / n });
    }
    janelas.sort((a, b) => b.porPost - a.porPost);
    const top = janelas[0];
    if (top && geral > 0 && top.porPost >= geral * 1.4 && janelas.length >= 2) {
      s.push({
        nivel: "bom",
        texto: `Posts das ${top.h}h–${top.h + 2}h59 geram ${(top.porPost / geral).toFixed(1).replace(".", ",")}× mais ${nome} que a média (${top.n} posts). Concentre os melhores conteúdos nessa faixa.`,
      });
    }
    const pior = janelas[janelas.length - 1];
    if (pior && janelas.length >= 3 && pior.porPost <= geral * 0.5) {
      s.push({ nivel: "info", texto: `A faixa das ${pior.h}h–${pior.h + 2}h59 rende menos da metade da média em ${nome} (${pior.n} posts).` });
    }
  }

  const tipo = (g: string) => d.porTipo.find((t) => t.grupo === g);
  const v = tipo("video");
  const f = tipo("foto");
  if (v && f && v.posts >= 3 && f.posts >= 3 && r.starts >= MIN) {
    const [melhor, outro] = v.startsPorPost >= f.startsPorPost ? [v, f] : [f, v];
    if (outro.startsPorPost === 0 || melhor.startsPorPost / outro.startsPorPost >= 1.3) {
      s.push({
        nivel: "bom",
        texto: `${melhor.grupo === "video" ? "Vídeos" : "Fotos"} trazem ${num(melhor.startsPorPost)} /start por post contra ${num(outro.startsPorPost)} de ${outro.grupo === "video" ? "vídeos" : "fotos"}.`,
      });
    }
  }

  const semLink = posts.filter((p) => !p.temLink).length;
  if (semLink >= 3 && semLink / posts.length >= 0.3) {
    s.push({ nivel: "info", texto: `${semLink} de ${posts.length} posts não têm link para o bot — eles não geram /start rastreável.` });
  }
  if (r.postsEnviados >= 5 && posts.some((p) => p.temLink) && r.starts === 0) {
    s.push({
      nivel: "atencao",
      texto: "Nenhum /start veio dos links dos posts. Use links no formato t.me/bot?start=previas (o painel troca pelo código do post) para medir.",
    });
  }

  const repetidas = posts.filter((p) => (p.usoDaMidia ?? 0) >= 3).length;
  if (repetidas) s.push({ nivel: "info", texto: `${repetidas} post(s) usaram mídia pela 3ª vez ou mais — considere mídias novas (filtro "nunca usadas" no Acervo).` });

  if (r.saidas > r.entradas && r.saidas >= 5) {
    s.push({ nivel: "atencao", texto: `Saíram mais membros (${r.saidas}) do que entraram (${r.entradas}) no período. Veja no gráfico se coincide com dias de muitos posts.` });
  }
  if (!d.temReacoes && r.postsEnviados >= 5) {
    s.push({ nivel: "info", texto: "Nenhuma reação registrada ainda. O Telegram só envia a contagem de reações quando o bot é admin do canal." });
  }
  return s;
}

export async function insightsCanais(input: { botIds: string[]; channelIds?: string[] | null; periodo: Periodo; comparar?: boolean }) {
  const canais = await canaisDosBots(input.botIds, input.channelIds);
  const channelIds = canais.map((c) => c.id);
  const titulos = new Map(canais.map((c) => [c.id, c.title]));
  const { periodo } = input;
  const dur = periodo.ate.getTime() - periodo.desde.getTime();
  const anterior: Periodo = { desde: new Date(periodo.desde.getTime() - dur), ate: periodo.desde };

  const contarFalhas = (p: Periodo) =>
    channelIds.length
      ? prisma.channelPost.count({ where: { channelId: { in: channelIds }, status: "failed", scheduledAt: { gte: p.desde, lte: p.ate } } })
      : Promise.resolve(0);

  const [posts, mov, falhas, situacao, temReacoes] = channelIds.length
    ? await Promise.all([
        metricasPosts(channelIds, periodo, titulos),
        movimentoMembros(channelIds, periodo),
        contarFalhas(periodo),
        situacaoCanais(canais),
        prisma.event.count({ where: { tipo: "post_reacoes", channelId: { in: channelIds } } }).then((n) => n > 0),
      ])
    : [[], [], 0, [], false];

  let resumoAnterior: ReturnType<typeof resumoDe> | null = null;
  if (input.comparar !== false && channelIds.length) {
    const [pa, ma, fa] = await Promise.all([metricasPosts(channelIds, anterior, titulos), movimentoMembros(channelIds, anterior), contarFalhas(anterior)]);
    resumoAnterior = resumoDe(pa, ma, fa);
  }

  const resumo = resumoDe(posts, mov, falhas);

  // mapa de calor dia × hora
  const calor = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => aggVazio()));
  const porHoraAgg = Array.from({ length: 24 }, () => aggVazio());
  for (const p of posts) {
    somar(calor[p.diaSemana][p.hora], p);
    somar(porHoraAgg[p.hora], p);
  }
  const mapaCalor = calor.flatMap((linha, dia) =>
    linha.map((a, hora) => (a.posts ? { dia, hora, posts: a.posts, starts: a.starts, reacoes: a.reacoes, vendas: a.vendas } : null)).filter(Boolean),
  ) as { dia: number; hora: number; posts: number; starts: number; reacoes: number; vendas: number }[];
  const porHora = porHoraAgg.map((a, hora) => ({ hora, posts: a.posts, starts: a.starts, reacoes: a.reacoes, vendas: a.vendas }));

  // por tipo de conteúdo
  const grupos = (f: (p: PostMetricas) => string) => {
    const m = new Map<string, Agg>();
    for (const p of posts) {
      const k = f(p);
      somar(m.get(k) ?? m.set(k, aggVazio()).get(k)!, p);
    }
    return [...m].map(([k, a]) => porPost(k, a)).sort((a, b) => b.posts - a.posts);
  };
  const porTipo = grupos((p) => p.tipo);
  const porTexto = grupos((p) => (p.tamanhoTexto === 0 ? "sem texto" : p.tamanhoTexto <= 120 ? "texto curto" : "texto longo"));
  const porLink = grupos((p) => (p.temLink ? "com link do bot" : "sem link"));
  const fadiga = grupos((p) => (p.usoDaMidia == null ? "sem mídia" : p.usoDaMidia >= 3 ? "3ª vez ou mais" : `${p.usoDaMidia}ª vez`))
    .filter((g) => g.grupo !== "sem mídia")
    .sort((a, b) => a.grupo.localeCompare(b.grupo));

  // crescimento por dia
  const dias: string[] = [];
  for (let t = brt(periodo.desde).setUTCHours(0, 0, 0, 0); t <= brt(periodo.ate).getTime(); t += DIA) dias.push(new Date(t).toISOString().slice(0, 10));
  const porDia = new Map(dias.map((d) => [d, { dia: d, entradas: 0, saidas: 0, posts: 0, starts: 0 }]));
  for (const m of mov) {
    const x = porDia.get(diaBRT(m.createdAt));
    if (x) x[m.tipo === "canal_entrou" ? "entradas" : "saidas"] += 1;
  }
  for (const p of posts) {
    const x = porDia.get(diaBRT(new Date(p.sentAt)));
    if (x) {
      x.posts += 1;
      x.starts += p.starts;
    }
  }

  const ranking = [...posts].sort((a, b) => b.starts - a.starts || b.vendas - a.vendas || b.reacoes - a.reacoes);

  return {
    periodo: { desde: periodo.desde.toISOString(), ate: periodo.ate.toISOString() },
    canais: situacao,
    resumo,
    resumoAnterior,
    temReacoes,
    viewsDisponiveis: false,
    mapaCalor,
    porHora,
    porTipo,
    porTexto,
    porLink,
    fadiga,
    crescimento: [...porDia.values()],
    posts: ranking.slice(0, 200),
    totalPosts: posts.length,
    sacadas: sacadas({ resumo, posts, porHora, porTipo, canais: situacao, temReacoes }),
    diasSemana: DIAS_SEMANA,
  };
}

/**
 * Anti-repetição: para cada mídia, quando foi postada por último neste canal e quantas vezes no total.
 * Usado para avisar ao agendar e para "pular já usadas" no agendamento em lote.
 */
export async function usoDeMidiasNoCanal(channelId: string, mediaIds: string[]) {
  const out = new Map<string, { vezesNoCanal: number; vezesTotal: number; ultimoNoCanal: Date | null }>();
  if (!mediaIds.length) return out;
  const posts = await prisma.channelPost.findMany({
    where: {
      status: { in: ["sent", "scheduled"] },
      OR: mediaIds.map((id) => ({ mediaIdsJson: { contains: id } })),
    },
    select: { channelId: true, mediaIdsJson: true, sentAt: true, scheduledAt: true },
  });
  for (const id of mediaIds) out.set(id, { vezesNoCanal: 0, vezesTotal: 0, ultimoNoCanal: null });
  for (const p of posts) {
    for (const id of ids(p.mediaIdsJson)) {
      const u = out.get(id);
      if (!u) continue;
      u.vezesTotal += 1;
      if (p.channelId === channelId) {
        u.vezesNoCanal += 1;
        const quando = p.sentAt ?? p.scheduledAt;
        if (quando && (!u.ultimoNoCanal || quando > u.ultimoNoCanal)) u.ultimoNoCanal = quando;
      }
    }
  }
  return out;
}

/** Avisos de mídia repetida no mesmo canal em menos de `dias` dias da data do novo post. */
export async function avisosRepeticao(channelId: string, itens: { mediaIds?: string[]; quando?: Date | null }[], dias = 14) {
  const todos = [...new Set(itens.flatMap((i) => i.mediaIds || []))];
  if (!todos.length) return [];
  const [uso, nomes] = await Promise.all([
    usoDeMidiasNoCanal(channelId, todos),
    prisma.media.findMany({ where: { id: { in: todos } }, select: { id: true, nomeArquivo: true } }),
  ]);
  const nome = new Map(nomes.map((n) => [n.id, n.nomeArquivo]));
  const avisos: string[] = [];
  for (const id of todos) {
    const u = uso.get(id);
    if (!u?.ultimoNoCanal) continue;
    const quando = itens.find((i) => i.mediaIds?.includes(id))?.quando ?? new Date();
    const dif = Math.abs(quando.getTime() - u.ultimoNoCanal.getTime()) / DIA;
    if (dif < dias) {
      avisos.push(
        `"${nome.get(id) || id}" já foi usada neste canal há ${Math.max(0, Math.round(dif))} dia(s) (${u.vezesNoCanal}× aqui, ${u.vezesTotal}× no total).`,
      );
    }
  }
  return avisos;
}
