/**
 * Avisos e relatórios no Telegram, por modelo.
 * Destino: o chat privado do dono, vinculado mandando "/avisos CODIGO" para qualquer bot da modelo.
 * Roda no cron (a cada 5 min), mas só verifica alertas a cada 30 min e repete o mesmo alerta só
 * depois do tempo de espera dele.
 */
import { randomInt } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createTelegramClient } from "@/lib/telegram";
import { canaisDosBots, insightsCanais } from "@/lib/channel-insights";
import { insightsFluxo } from "@/lib/flow-insights";

const HORA = 3600_000;
const DIA = 24 * HORA;
const BRT = 3 * HORA;
const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export type ConfigAvisos = {
  alertas: boolean;
  relatorio: "off" | "diario" | "semanal";
  /** hora de Brasília (0–23) */
  hora: number;
  /** 0 = domingo … 6 = sábado (só no semanal) */
  diaSemana: number;
};
export const CONFIG_PADRAO: ConfigAvisos = { alertas: true, relatorio: "semanal", hora: 9, diaSemana: 1 };

type Estado = { enviados: Record<string, string>; ultimaVerificacao?: string; ultimoRelatorio?: string };

type ModeloAvisos = {
  id: string;
  nome: string;
  avisoChatId: string | null;
  avisoBotId: string | null;
  avisosJson: string | null;
  avisosEstadoJson: string | null;
};

function json<T>(s: string | null | undefined, padrao: T): T {
  try {
    return s ? { ...padrao, ...JSON.parse(s) } : padrao;
  } catch {
    return padrao;
  }
}
export const lerConfig = (m: { avisosJson: string | null }) => json<ConfigAvisos>(m.avisosJson, CONFIG_PADRAO);
const lerEstado = (m: { avisosEstadoJson: string | null }) => json<Estado>(m.avisosEstadoJson, { enviados: {} });

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const brl = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pctTxt = (v: number | null | undefined) => (v == null ? "—" : `${v.toLocaleString("pt-BR")}%`);

// ───────────────────────── vínculo do chat ─────────────────────────

/** Gera um código de 6 dígitos (vale 30 min) para vincular o chat de avisos. */
export async function gerarCodigoAvisos(modeloId: string) {
  const codigo = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expira = new Date(Date.now() + 30 * 60_000);
  await prisma.modelo.update({ where: { id: modeloId }, data: { avisoCodigo: codigo, avisoCodigoExpira: expira } });
  const bots = await prisma.bot.findMany({ where: { modeloId, isActive: true }, select: { username: true }, orderBy: { name: "asc" } });
  return {
    codigo,
    expira: expira.toISOString(),
    instrucao: `Abra qualquer um destes bots no Telegram e mande: /avisos ${codigo}`,
    bots: bots.map((b) => (b.username ? `@${b.username}` : null)).filter(Boolean),
  };
}

/**
 * "/avisos CODIGO" no privado de um bot: vincula este chat como destino dos avisos da modelo do bot.
 * Devolve a resposta para o usuário (ou null se a mensagem não é esse comando).
 */
export async function vincularAvisos(botId: string, chatId: string | number, texto: string) {
  const m = /^\/avisos(?:@\w+)?(?:\s+(\S+))?/i.exec(texto.trim());
  if (!m) return null;
  const codigo = m[1];
  const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { modeloId: true } });
  if (!bot?.modeloId || !codigo) return "Para receber os avisos, gere um código na página da modelo no painel e mande /avisos CODIGO aqui.";
  const modelo = await prisma.modelo.findUnique({ where: { id: bot.modeloId } });
  if (!modelo?.avisoCodigo || modelo.avisoCodigo !== codigo || !modelo.avisoCodigoExpira || modelo.avisoCodigoExpira < new Date()) {
    return "Código inválido ou expirado. Gere outro na página da modelo no painel.";
  }
  await prisma.modelo.update({
    where: { id: modelo.id },
    data: { avisoChatId: String(chatId), avisoBotId: botId, avisoCodigo: null, avisoCodigoExpira: null },
  });
  const cfg = lerConfig(modelo);
  return (
    `✅ Pronto! Os avisos da modelo ${modelo.nome} vão chegar aqui.\n\n` +
    `• Alertas: ${cfg.alertas ? "ligados" : "desligados"}\n` +
    `• Relatório: ${cfg.relatorio === "off" ? "desligado" : cfg.relatorio === "diario" ? `diário às ${cfg.hora}h` : `toda ${DIAS[cfg.diaSemana]} às ${cfg.hora}h`}\n\n` +
    "Dá para mudar isso no painel, na página da modelo."
  );
}

export async function enviarAviso(m: Pick<ModeloAvisos, "avisoChatId" | "avisoBotId">, html: string) {
  if (!m.avisoChatId || !m.avisoBotId) throw new Error("Esta modelo ainda não tem chat de avisos vinculado");
  const bot = await prisma.bot.findUnique({ where: { id: m.avisoBotId }, select: { tokenEnc: true } });
  if (!bot) throw new Error("O bot que enviava os avisos não existe mais. Vincule de novo.");
  const tg = createTelegramClient(bot.tokenEnc);
  await tg.api.sendMessage(m.avisoChatId, html, { parse_mode: "HTML", link_preview_options: { is_disabled: true } });
}

// ───────────────────────── alertas ─────────────────────────

export type Alerta = { chave: string; texto: string; esperaHoras: number };

/** Alertas atuais de uma modelo (sem considerar o que já foi enviado). */
export async function calcularAlertas(modeloId: string, agora = new Date()): Promise<Alerta[]> {
  const bots = await prisma.bot.findMany({
    where: { modeloId, isActive: true },
    select: { id: true, name: true, username: true, vaultChatId: true, vaultStatus: true, vaultError: true },
  });
  if (!bots.length) return [];
  const botIds = bots.map((b) => b.id);
  const nome = (id: string) => {
    const b = bots.find((x) => x.id === id);
    return b?.username ? `@${b.username}` : b?.name || "bot";
  };
  const t = agora.getTime();
  const alertas: Alerta[] = [];

  // 1. cofre quebrado
  for (const b of bots) {
    if (b.vaultChatId && b.vaultStatus === "quebrado") {
      alertas.push({
        chave: `cofre:${b.id}`,
        texto: `🔴 Cofre de ${nome(b.id)} quebrado${b.vaultError ? ` (${esc(b.vaultError)})` : ""}. Importações e envios de mídia vão falhar.`,
        esperaHoras: 24,
      });
    }
  }

  const canais = await canaisDosBots(botIds);
  const channelIds = canais.map((c) => c.id);
  const [ultimosEnvios, proximos, falhas, pixAgora, pixAntes, starts24, bloqueios24, starts12, startsSemana] = await Promise.all([
    prisma.channelPost.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channelIds }, status: "sent", sentAt: { gte: new Date(t - 7 * DIA) } },
      _max: { sentAt: true },
    }),
    prisma.channelPost.groupBy({
      by: ["channelId"],
      where: { channelId: { in: channelIds }, status: "scheduled", scheduledAt: { gte: agora, lte: new Date(t + DIA) } },
      _count: true,
    }),
    prisma.channelPost.findMany({
      where: { channelId: { in: channelIds }, status: "failed", updatedAt: { gte: new Date(t - 6 * HORA) } },
      select: { id: true, channelId: true, error: true },
      take: 20,
    }),
    prisma.event.groupBy({ by: ["tipo"], where: { botId: { in: botIds }, tipo: { in: ["pix_gerado", "pix_pago"] }, createdAt: { gte: new Date(t - 7 * DIA) } }, _count: true }),
    prisma.event.groupBy({
      by: ["tipo"],
      where: { botId: { in: botIds }, tipo: { in: ["pix_gerado", "pix_pago"] }, createdAt: { gte: new Date(t - 14 * DIA), lt: new Date(t - 7 * DIA) } },
      _count: true,
    }),
    prisma.event.count({ where: { botId: { in: botIds }, tipo: "start", createdAt: { gte: new Date(t - DIA) } } }),
    prisma.event.count({ where: { botId: { in: botIds }, tipo: "bloqueou_bot", createdAt: { gte: new Date(t - DIA) } } }),
    prisma.event.count({ where: { botId: { in: botIds }, tipo: "start", createdAt: { gte: new Date(t - 12 * HORA) } } }),
    prisma.event.count({ where: { botId: { in: botIds }, tipo: "start", createdAt: { gte: new Date(t - 7 * DIA - 12 * HORA), lt: new Date(t - 12 * HORA) } } }),
  ]);

  // 2. canal que vinha postando e está sem nada nas próximas 24 h
  for (const c of canais) {
    if (!c.isActive || !ultimosEnvios.some((u) => u.channelId === c.id)) continue;
    if (!proximos.some((p) => p.channelId === c.id)) {
      alertas.push({
        chave: `agenda:${c.id}`,
        texto: `🟡 ${esc(c.title)}: nenhum post agendado para as próximas 24 h.`,
        esperaHoras: 24,
      });
    }
  }

  // 3. posts que falharam
  for (const f of falhas) {
    const c = canais.find((x) => x.id === f.channelId);
    alertas.push({
      chave: `postfalhou:${f.id}`,
      texto: `🔴 Um post em ${esc(c?.title || "canal")} falhou${f.error ? `: ${esc(f.error.slice(0, 160))}` : ""}.`,
      esperaHoras: 24 * 30,
    });
  }

  // 4. taxa de pagamento do PIX caiu (com volume mínimo)
  const n = (g: typeof pixAgora, tipo: string) => (g.find((x) => x.tipo === tipo)?._count as number | undefined) || 0;
  const [gA, pA, gB, pB] = [n(pixAgora, "pix_gerado"), n(pixAgora, "pix_pago"), n(pixAntes, "pix_gerado"), n(pixAntes, "pix_pago")];
  if (gA >= 10 && gB >= 10 && pB > 0) {
    const taxaA = pA / gA;
    const taxaB = pB / gB;
    if (taxaA <= taxaB * 0.7) {
      alertas.push({
        chave: "pix:queda",
        texto: `🟠 Taxa de pagamento do PIX caiu: ${pctTxt(Math.round(taxaA * 1000) / 10)} nos últimos 7 dias contra ${pctTxt(Math.round(taxaB * 1000) / 10)} na semana anterior (${pA} de ${gA} pagos). Confira o gateway e o valor das ofertas.`,
        esperaHoras: 24,
      });
    }
  }

  // 5. muitos bloqueios
  if (bloqueios24 >= 10 && bloqueios24 >= starts24 * 0.25) {
    alertas.push({
      chave: "bloqueios",
      texto: `🟠 ${bloqueios24} leads bloquearam os bots nas últimas 24 h (${starts24} /start no mesmo período). Revise a frequência e o tom das mensagens do fluxo.`,
      esperaHoras: 24,
    });
  }

  // 6. nenhum /start em 12 h quando o normal é ter
  const mediaPor12h = startsSemana / 14;
  if (starts12 === 0 && mediaPor12h >= 5) {
    alertas.push({
      chave: "parado",
      texto: `🔴 Nenhum /start nas últimas 12 h (o normal é ~${Math.round(mediaPor12h)}). Confira se os bots estão no ar e se os links/anúncios continuam ativos.`,
      esperaHoras: 12,
    });
  }

  return alertas;
}

// ───────────────────────── relatório ─────────────────────────

export async function montarRelatorio(modelo: { id: string; nome: string }, dias: number, agora = new Date()) {
  const bots = await prisma.bot.findMany({ where: { modeloId: modelo.id }, select: { id: true } });
  const botIds = bots.map((b) => b.id);
  const periodo = { desde: new Date(agora.getTime() - dias * DIA), ate: agora };
  const [fluxo, canais] = await Promise.all([insightsFluxo({ botIds, periodo }), insightsCanais({ botIds, periodo })]);
  const r = fluxo.resumo;
  const a = fluxo.resumoAnterior;
  const delta = (x: number, y: number | undefined) => {
    if (y == null || y === 0) return "";
    const d = Math.round(((x - y) / y) * 100);
    return d === 0 ? " (=)" : ` (${d > 0 ? "▲" : "▼"}${Math.abs(d)}%)`;
  };
  const titulo = dias === 1 ? "Resumo do dia" : `Resumo dos últimos ${dias} dias`;
  const linhas = [
    `📊 <b>${titulo} — ${esc(modelo.nome)}</b>`,
    "",
    `💰 Receita: <b>${brl(r.receitaCents)}</b>${delta(r.receitaCents, a?.receitaCents)} · ${r.pixPagos} venda(s)${delta(r.pixPagos, a?.pixPagos)}`,
    `🧾 PIX: ${r.pixGerados} gerados · ${pctTxt(r.taxaPagamentoPix)} pagos`,
    `👋 Leads novos: ${r.leadsNovos}${delta(r.leadsNovos, a?.leadsNovos)} · conversão ${pctTxt(r.conversaoLeadVenda)}`,
    `🚫 Bloqueios: ${r.bloqueios}`,
  ];

  const etapa = [...fluxo.etapas].filter((e) => e.vendas || e.pix).sort((x, y) => y.vendas - x.vendas || y.pix - x.pix)[0];
  if (etapa) {
    linhas.push("", `🏆 <b>Etapa que mais ${etapa.vendas ? "vendeu" : "gerou PIX"}</b>: ${esc(etapa.bot)} · ${etapa.gatilho} — ${etapa.vendas} venda(s), ${etapa.pix} PIX`, `<i>${esc(etapa.texto.slice(0, 90))}</i>`);
  }
  const c = canais.resumo;
  linhas.push("", `📣 Canais: ${c.postsEnviados} posts · ${c.starts} /start pelos links · ${c.vendas} venda(s) · +${c.entradas}/−${c.saidas} membros`);
  const post = canais.posts.find((p) => p.starts || p.vendas || p.reacoes);
  if (post) {
    linhas.push(`🔥 Melhor post: ${esc(post.canal)} — ${post.starts} /start, ${post.vendas} venda(s)${post.reacoes ? `, ${post.reacoes} reações` : ""}`, `<i>${esc(post.texto.slice(0, 90))}</i>`);
  }
  const sacadas = canais.sacadas.filter((s) => s.nivel !== "info").slice(0, 4);
  if (sacadas.length) linhas.push("", "<b>Atenção / sacadas</b>", ...sacadas.map((s) => `• ${esc(s.texto)}`));
  const base = process.env.APP_URL?.replace(/\/$/, "");
  if (base) linhas.push("", `<a href="${base}/fluxo-insights">Insights do fluxo</a> · <a href="${base}/channels/insights">Insights de canais</a>`);
  return linhas.join("\n");
}

// ───────────────────────── agendador (cron) ─────────────────────────

/** Se o relatório está na hora (e ainda não foi enviado hoje), devolve quantos dias ele cobre. */
export function relatorioDevido(cfg: ConfigAvisos, ultimo: string | undefined, agora = new Date()) {
  if (cfg.relatorio === "off") return null;
  const w = new Date(agora.getTime() - BRT);
  if (w.getUTCHours() < cfg.hora) return null;
  if (cfg.relatorio === "semanal" && w.getUTCDay() !== cfg.diaSemana) return null;
  const hoje = w.toISOString().slice(0, 10);
  if (ultimo && new Date(new Date(ultimo).getTime() - BRT).toISOString().slice(0, 10) === hoje) return null;
  return cfg.relatorio === "diario" ? 1 : 7;
}

/** Roda no cron: alertas (a cada 30 min) e relatório na hora marcada, para cada modelo com chat vinculado. */
export async function processarAvisos(agora = new Date()) {
  const modelos = await prisma.modelo.findMany({
    where: { ativo: true, avisoChatId: { not: null } },
    select: { id: true, nome: true, avisoChatId: true, avisoBotId: true, avisosJson: true, avisosEstadoJson: true },
  });
  const out: { modelo: string; alertas?: number; relatorio?: boolean; erro?: string }[] = [];
  for (const m of modelos) {
    const cfg = lerConfig(m);
    const estado = lerEstado(m);
    const res: (typeof out)[number] = { modelo: m.nome };
    try {
      if (cfg.alertas && (!estado.ultimaVerificacao || agora.getTime() - Date.parse(estado.ultimaVerificacao) >= 30 * 60_000)) {
        estado.ultimaVerificacao = agora.toISOString();
        const novos = (await calcularAlertas(m.id, agora)).filter((a) => {
          const ult = estado.enviados[a.chave];
          return !ult || agora.getTime() - Date.parse(ult) >= a.esperaHoras * HORA;
        });
        if (novos.length) {
          await enviarAviso(m, [`⚠️ <b>Avisos — ${esc(m.nome)}</b>`, "", ...novos.map((a) => a.texto)].join("\n"));
          for (const a of novos) estado.enviados[a.chave] = agora.toISOString();
        }
        res.alertas = novos.length;
      }
      const dias = relatorioDevido(cfg, estado.ultimoRelatorio, agora);
      if (dias) {
        await enviarAviso(m, await montarRelatorio(m, dias, agora));
        estado.ultimoRelatorio = agora.toISOString();
        res.relatorio = true;
      }
    } catch (e) {
      res.erro = e instanceof Error ? e.message : String(e);
    }
    // limpa chaves antigas (> 40 dias) para o JSON não crescer
    for (const [k, v] of Object.entries(estado.enviados)) if (agora.getTime() - Date.parse(v) > 40 * DIA) delete estado.enviados[k];
    await prisma.modelo.update({ where: { id: m.id }, data: { avisosEstadoJson: JSON.stringify(estado) } });
    out.push(res);
  }
  return out;
}

/** Situação dos avisos de uma modelo (painel e MCP). */
export async function situacaoAvisos(modeloId: string) {
  const m = await prisma.modelo.findUnique({ where: { id: modeloId } });
  if (!m) throw new Error("Modelo não encontrada");
  const estado = lerEstado(m);
  const bot = m.avisoBotId ? await prisma.bot.findUnique({ where: { id: m.avisoBotId }, select: { username: true, name: true } }) : null;
  return {
    vinculado: Boolean(m.avisoChatId),
    viaBot: bot ? (bot.username ? `@${bot.username}` : bot.name) : null,
    config: lerConfig(m),
    ultimoRelatorio: estado.ultimoRelatorio ?? null,
    ultimaVerificacao: estado.ultimaVerificacao ?? null,
    codigoPendente: m.avisoCodigo && m.avisoCodigoExpira && m.avisoCodigoExpira > new Date() ? { codigo: m.avisoCodigo, expira: m.avisoCodigoExpira.toISOString() } : null,
  };
}

export async function configurarAvisos(modeloId: string, patch: Partial<ConfigAvisos> & { desvincular?: boolean }) {
  const m = await prisma.modelo.findUnique({ where: { id: modeloId } });
  if (!m) throw new Error("Modelo não encontrada");
  const { desvincular, ...resto } = patch;
  const cfg = { ...lerConfig(m), ...Object.fromEntries(Object.entries(resto).filter(([, v]) => v !== undefined)) } as ConfigAvisos;
  await prisma.modelo.update({
    where: { id: modeloId },
    data: { avisosJson: JSON.stringify(cfg), ...(desvincular ? { avisoChatId: null, avisoBotId: null } : {}) },
  });
  return situacaoAvisos(modeloId);
}
