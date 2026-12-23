/**
 * Ferramentas MCP do HOT Ops. Cada uma chama a MESMA rota de API que o painel usa,
 * então validações e regras de negócio ficam num lugar só.
 */
import { z } from "zod";
import { botoesSchema, botoesView, DESC_BOTOES, parseBotoes } from "@/lib/channel-buttons";
import { tool, type McpTool } from "./protocol";
import { hiddenBotLinkHtml } from "@/lib/tg-html";
import { prisma } from "@/lib/prisma";
import {
  importFromUrl,
  importStatus,
  kickMediaQueue,
  listMedia,
  processMediaQueue,
  resolveLibraryMedia,
  retryMedia,
  deleteMedia,
  listImports,
} from "@/lib/media/library";
import { insightsFluxo, resolverPeriodo } from "@/lib/flow-insights";
import { atribuirBots, botWhere, criarModelo, listarModelos, SEM_MODELO, visaoGeral } from "@/lib/modelos";
import { copiarMidias, descreverUso, listarAcervo } from "@/lib/media/acervo";
import { insightsCanais } from "@/lib/channel-insights";
import { relatorio } from "@/lib/relatorio";
import { encerrarTesteAB, iniciarTesteAB, listarTestesAB, verTesteAB } from "@/lib/ab-test";
import { listDetectedChats, setVaultChannel, vaultInfo, verifyAllVaults } from "@/lib/vault";
import { setFunnel, setQuietHours } from "@/lib/funnels";
import { MAX_CARENCIA_H } from "@/lib/quiet-hours";
import { getRecovery, recoveryConfigSchema, saveRecovery } from "@/lib/pix-recovery";
import { MAX_ETAPAS } from "@/lib/recuperacao-editor";
import { cancelChannelPost, scheduleFolderBatch } from "@/lib/media/batch";
import { reschedulePost } from "@/lib/channel-posts";
import { parseBrazilLocalDateTime } from "@/lib/security";
import {
  GATILHOS,
  botaoSchema,
  createSteps,
  deleteBotFlow,
  listFlow,
  publishFlow,
  stepInputSchema,
  stepPatchSchema,
  apagarSchema,
  DESC_APAGAR,
  DESC_PROTEGER,
  DESC_SPOILER,
  testFlow,
  updateStep,
} from "@/lib/flow-steps";
import { lerBonus } from "@/lib/bonus";
import { AUTO_RESPOSTA_PIX_PADRAO, MAX_AUTO_RESPOSTA } from "@/lib/auto-resposta-texto";
import { botoesDoStart, EFEITO_IDS, MAX_BOTOES, type Botao } from "@/lib/botoes";
import { bonusSchema } from "@/lib/bonus-entrega";
import { listOrdersForDelivery, markOrderDelivered } from "@/lib/manual-delivery";
import { radarTools } from "./radar-tools";

import * as statsRoute from "@/app/api/stats/route";
import * as botsRoute from "@/app/api/bots/route";
import * as botRoute from "@/app/api/bots/[id]/route";
import * as botNameRoute from "@/app/api/bots/[id]/name/route";
import * as channelsRoute from "@/app/api/channels/route";
import * as channelRoute from "@/app/api/channels/[id]/route";
import * as channelPostsRoute from "@/app/api/channel-posts/route";
import * as plansRoute from "@/app/api/plans/route";
import * as planRoute from "@/app/api/plans/[id]/route";
import * as offersRoute from "@/app/api/offers/route";
import * as offerRoute from "@/app/api/offers/[id]/route";
import * as ordersRoute from "@/app/api/orders/route";
import * as membersRoute from "@/app/api/members/route";
import * as memberRoute from "@/app/api/members/[id]/route";
import * as mailingsRoute from "@/app/api/mailings/route";

const DESC_BOTOES_START =
  'Botões do /start, em ordem (até 8; [] = nenhum): {tipo:"etapa",stepId?,texto} (sem stepId = próxima etapa da sequência, na hora) | ' +
  '{tipo:"plano",planId,texto?} (sem texto = nome e preço) | {tipo:"mostrar_planos",texto?} | {tipo:"url",texto,url}. null volta ao botão único.';

const DESC_BONUS =
  "Bônus entregues depois do pagamento, cada um numa mensagem (até 5): nome (o que a pessoa ganha), mensagem (HTML, opcional) e entrega: " +
  "privado (o bot manda mensagem e/ou midiaIds prontos da Biblioteca, até 10, em álbum) | canal (canalId do mesmo bot, dura o mesmo que o plano) | link (link) | manual (você entrega; aparece em listar_pedidos_para_entrega).";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (req: Request, ctx?: any) => Promise<Response> | Response;

/** Chama um route handler do próprio app (sem HTTP) e devolve o JSON, ou lança o erro da rota. */
async function call(
  handler: Handler | undefined,
  opts: {
    method?: string;
    query?: Record<string, string | undefined>;
    body?: unknown;
    params?: Record<string, string>;
  } = {},
) {
  if (!handler) throw new Error("Operação não disponível");
  const url = new URL("http://hot-ops.internal/api");
  for (const [k, v] of Object.entries(opts.query || {})) if (v) url.searchParams.set(k, v);
  const req = new Request(url, {
    method: opts.method || "GET",
    headers: { "content-type": "application/json" },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const res = await handler(req, { params: Promise.resolve(opts.params || {}) });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // resposta não-JSON
  }
  if (!res.ok) {
    const d = data && typeof data === "object" ? (data as { error?: unknown; detail?: unknown }) : null;
    const err = d && "error" in d ? String(d.error) : `HTTP ${res.status}`;
    // "detail" traz o motivo real (ex.: o erro do Telegram em "Falha ao publicar")
    throw new Error(d?.detail ? `${err}: ${String(d.detail)}` : err);
  }
  return data;
}

const reais = (cents: number | null | undefined) =>
  cents == null ? null : `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`;

type Row = Record<string, unknown>;
const asList = (d: unknown): Row[] =>
  Array.isArray(d) ? (d as Row[]) : (((d as Row)?.items || (d as Row)?.posts || []) as Row[]);

const id = z.string().min(1);

export const tools: McpTool[] = [
  // ───────────── Leitura ─────────────
  tool({
    name: "resumo",
    description:
      "Resumo do negócio: vendas de hoje, pedidos pendentes, membros ativos, membros vencendo em 7 dias, bots/canais/planos ativos.",
    input: z.object({}),
    annotations: { readOnlyHint: true, title: "Resumo do painel" },
    run: () => call(statsRoute.GET as Handler),
  }),

  tool({
    name: "listar_bots",
    description:
      "Lista os bots do Telegram (id, @username, nome, modelo, ativo/pausado, nº de canais e membros). " +
      'modeloId filtra por modelo ("sem" = bots sem modelo).',
    input: z.object({ modeloId: z.string().optional() }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId }) =>
      asList(await call(botsRoute.GET as Handler, { query: { modeloId } })).map((b) => ({
        id: b.id,
        username: b.username ? `@${b.username}` : null,
        nome: b.name,
        modelo: ((b.modelo || null) as Row | null)?.nome ?? null,
        ativo: b.isActive,
        canais: b.channels,
        membros: b.memberships,
      })),
  }),

  tool({
    name: "ver_bot",
    description:
      "Detalhes de um bot: mensagem do /start, modo, planos que ele vende e status do webhook do Telegram.",
    input: z.object({ botId: id }),
    annotations: { readOnlyHint: true },
    run: async ({ botId }) => {
      const b = (await call(botRoute.GET as Handler, { params: { id: botId } })) as Row;
      const extra = await prisma.bot.findUnique({
        where: { id: botId },
        select: {
          ctaEnabled: true,
          ctaText: true,
          startBotoesJson: true,
          startEfeito: true,
          startMediaId: true,
          startSpoiler: true,
          startProtegerConteudo: true,
          startApagarAposSegundos: true,
          ctaUrl: true,
          quietEnabled: true,
          quietStart: true,
          quietEnd: true,
          quietGraceHours: true,
          funnel: { select: { name: true, bots: { select: { id: true, name: true } } } },
          _count: { select: { media: true, flowSteps: true } },
        },
      });
      const v = await vaultInfo(botId);
      // sem URLs de mídia nem o grafo do fluxo antigo (regra: só metadados)
      return {
        id: b.id,
        nome: b.name,
        username: b.username ? `@${b.username}` : null,
        ativo: b.isActive,
        mensagemStart: b.startMessage,
        botaoPlanos: b.ctaEnabled ? b.ctaText : null,
        botaoLink: b.ctaEnabled && extra?.ctaUrl ? extra.ctaUrl : null,
        horarioSilencio: extra
          ? { ativo: extra.quietEnabled, inicio: extra.quietStart, fim: extra.quietEnd, carenciaHoras: extra.quietGraceHours, fuso: "America/Sao_Paulo" }
          : null,
        funil: extra?.funnel ? { nome: extra.funnel.name, bots: extra.funnel.bots.filter((x) => x.id !== botId) } : null,
        modo: b.mode,
        canais: b.channels,
        membros: b.memberships,
        planos: b.plans,
        webhook: b.webhook ?? b.webhookInfo ?? null,
        cofre: v.definido ? { titulo: v.titulo, chatId: v.chatId, status: v.status } : { status: "nao_definido" },
        botoesStart: extra ? botoesDoStart(extra) : [],
        efeitoStart: extra?.startEfeito ?? null,
        autoResposta: { ativa: Boolean(b.autoRespostaTexto), texto: b.autoRespostaTexto || null, textoPix: b.autoRespostaPixTexto || AUTO_RESPOSTA_PIX_PADRAO },
        midiaStartId: extra?.startMediaId ?? null,
        spoilerStart: extra?.startSpoiler ?? false,
        protegerConteudoStart: extra?.startProtegerConteudo ?? false,
        apagarStartAposSegundos: extra?.startApagarAposSegundos ?? null,
        midiasNaBiblioteca: extra?._count.media ?? 0,
        etapasDeFluxo: extra?._count.flowSteps ?? 0,
      };
    },
  }),

  tool({
    name: "listar_canais",
    description:
      "Lista os canais vinculados (id, título, Chat ID, bot dono, link de convite, nº de membros). Use o id do canal nas outras ferramentas. " +
      "Canais com cofre=true guardam mídias e NÃO podem ser canal de entrega de plano. modeloId filtra por modelo.",
    input: z.object({ modeloId: z.string().optional() }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId }) =>
      asList(await call(channelsRoute.GET as Handler, { query: { modeloId } })).map((c) => {
        const bot = (c.bot || {}) as Row;
        const count = (c._count || {}) as Row;
        return {
          id: c.id,
          titulo: c.title,
          chatId: c.chatId,
          bot: bot.username ? `@${bot.username}` : bot.name,
          botId: c.botId,
          linkConvite: c.inviteLink,
          membros: count.memberships,
          cofre: Boolean(c.isVault),
          botoesPadrao: parseBotoes(c.botoesPadraoJson as string | null),
          textoBotoesAlbum: c.textoBotoesAlbum ?? "👇",
        };
      }),
  }),

  tool({
    name: "listar_planos",
    description:
      "Lista os planos (produtos) com preço, duração, canal de entrega, bot que vende e se está ativo. Filtre por botId se quiser.",
    input: z.object({
      botId: z.string().optional().describe("Só os planos deste bot"),
      incluirInativos: z.boolean().default(false),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ botId, incluirInativos }) =>
      asList(await call(plansRoute.GET as Handler, { query: { botId } }))
        .filter((p) => incluirInativos || p.isActive)
        .map((p) => ({
          id: p.id,
          nome: p.name,
          preco: reais(p.priceCents as number),
          precoCentavos: p.priceCents,
          duracaoDias: p.durationDays,
          ativo: p.isActive,
          botId: p.botId,
          canalId: p.channelId,
          canal: ((p.channel || {}) as Row).title ?? null,
          bonus: lerBonus(p.bonusJson as string),
        })),
  }),

  tool({
    name: "listar_ofertas",
    description:
      "Lista ofertas do funil (order_bump, upsell, downsell, renewal) com preço/desconto, bot e se estão ativas.",
    input: z.object({ botId: z.string().optional() }),
    annotations: { readOnlyHint: true },
    run: async ({ botId }) =>
      asList(await call(offersRoute.GET as Handler, { query: { botId } })).map((o) => ({
        id: o.id,
        tipo: o.type,
        nome: o.name,
        etapa: o.stage,
        preco: reais(o.priceCents as number),
        descontoPct: o.discountPct,
        mensagem: o.message,
        planIds: o.planIdsJson,
        botId: o.botId,
        ativo: o.isActive,
      })),
  }),

  tool({
    name: "listar_pedidos",
    description:
      "Lista os últimos pedidos/vendas (até 200). Filtre por status (pending, paid, expired, cancelled) e/ou bot.",
    input: z.object({
      status: z.string().optional().describe("pending | paid | expired | cancelled"),
      botId: z.string().optional(),
      limite: z.number().int().min(1).max(200).default(30),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ status, botId, limite }) =>
      asList(await call(ordersRoute.GET as Handler, { query: { status, botId } }))
        .slice(0, limite)
        .map((o) => ({
          id: o.id,
          status: o.status,
          valor: reais(o.amountCents as number),
          plano: ((o.plan || {}) as Row).name,
          bot: ((o.bot || {}) as Row).username,
          cliente: o.telegramUsername || o.telegramUserId,
          criadoEm: o.createdAt,
          pagoEm: o.paidAt,
        })),
  }),

  tool({
    name: "listar_membros",
    description: "Lista membros dos canais (acessos). Filtre por status (active, expired...), canal ou busca (q).",
    input: z.object({
      status: z.string().optional(),
      channelId: z.string().optional(),
      q: z.string().optional().describe("Busca por @username ou ID do Telegram"),
      limite: z.number().int().min(1).max(200).default(50),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ status, channelId, q, limite }) =>
      asList(await call(membersRoute.GET as Handler, { query: { status, channelId, q } })).slice(
        0,
        limite,
      ),
  }),

  tool({
    name: "listar_posts_canal",
    description:
      "Fila de posts de canal (agendados, enviados, com falha, cancelados). Filtre por canal e status (ex.: scheduled para ver o que ainda vai sair). " +
      "O texto vem inteiro nos agendados e rascunhos; nos demais, só os primeiros 200 caracteres. botoes = botões próprios " +
      "(null = usa os botões padrão do canal); botoesQueSaem = os que aparecem de fato.",
    input: z.object({
      channelId: z.string().optional(),
      status: z.enum(["scheduled", "processing", "sent", "failed", "cancelled", "draft"]).optional(),
      limite: z.number().int().min(1).max(500).default(50),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ channelId, status, limite }) =>
      (
        await prisma.channelPost.findMany({
          where: { ...(channelId ? { channelId } : {}), ...(status ? { status } : {}) },
          include: { channel: { select: { title: true, botoesPadraoJson: true } } },
          orderBy: status === "scheduled" ? { scheduledAt: "asc" } : { createdAt: "desc" },
          take: limite,
        })
      ).map((p) => ({
          id: p.id,
          canal: p.channel?.title,
          channelId: p.channelId,
          status: p.status,
          agendadoPara: p.scheduledAt,
          enviadoEm: p.sentAt,
          midia: p.mediaType,
          midiasDaBiblioteca: (JSON.parse(p.mediaIdsJson || "[]") as string[]).length,
          // inteiro no que ainda dá para editar: reescrever a partir de um texto cortado perderia o final
          texto: p.status === "scheduled" || p.status === "draft" ? p.message : String(p.message || "").slice(0, 200),
          erro: p.error || null,
          ...botoesView(p, p.channel),
        })),
  }),

  tool({
    name: "listar_disparos",
    description: "Lista os disparos (mensagens em massa para os leads/clientes de um bot).",
    input: z.object({}),
    annotations: { readOnlyHint: true },
    run: () => call(mailingsRoute.GET as Handler),
  }),

  // ───────────── Conteúdo dos canais ─────────────
  tool({
    name: "gerar_link_camuflado",
    description:
      "Gera o HTML de um link que aparece só como texto no canal (sem @bot). Cole o resultado no texto de agendar_post_canal.",
    input: z.object({
      botUsername: z.string().describe("@username do bot de destino (ex.: thayna_acesso_vip_bot)"),
      texto: z.string().describe("Texto que aparece no canal (ex.: Minha Rosinha ta pegando fogo 🔥✨)"),
      startPayload: z.string().default("previas"),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ botUsername, texto, startPayload }) =>
      hiddenBotLinkHtml(botUsername, texto, startPayload),
  }),

  tool({
    name: "agendar_post_canal",
    description:
      "Publica agora ou agenda um ou mais posts num canal (texto em HTML do Telegram). Mídia: midiaId (1 item da biblioteca), " +
      "midiaIds (2 a 10 = álbum) ou midiaUrl. Horários em ISO 8601, ex.: 2026-12-12T20:00:00-03:00 (sem fuso = Brasília). " +
      "O agendado sai em até 5 min do horário. enviarAgora=true exige confirmar=true; sem confirmar devolve só a prévia.",
    input: z.object({
      channelId: id.describe("id do canal (de listar_canais)"),
      posts: z
        .array(
          z.object({
            texto: z.string().default(""),
            midiaId: z.string().optional().describe("id de listar_midias (mídia pronta do MESMO bot do canal)"),
            midiaIds: z.array(z.string()).min(2).max(10).optional().describe("álbum (sendMediaGroup); legenda vai no 1º item"),
            midiaUrl: z.string().url().optional(),
            tipoMidia: z.enum(["photo", "video", "document"]).optional(),
            agendarPara: z.string().optional().describe("ISO 8601 com fuso; omita se enviarAgora"),
            enviarAgora: z.boolean().default(false),
            botoes: botoesSchema
              .nullable()
              .optional()
              .describe(`${DESC_BOTOES} Omitido = botões padrão do canal; [] = sem botões.`),
          }),
        )
        .min(1)
        .max(40),
      confirmar: z.boolean().default(false).describe("Obrigatório true para posts com enviarAgora"),
    }),
    annotations: { destructiveHint: false, openWorldHint: true, title: "Postar/agendar no canal" },
    run: async ({ channelId, posts, confirmar }) => {
      const channels = asList(await call(channelsRoute.GET as Handler));
      const ch = channels.find((c) => c.id === channelId);
      if (!ch) throw new Error("Canal não encontrado — use listar_canais");
      for (const p of posts) {
        if (!p.enviarAgora && !p.agendarPara) throw new Error("Cada post precisa de agendarPara ou enviarAgora");
        if (!p.texto && !p.midiaUrl && !p.midiaId && !p.midiaIds) throw new Error("Cada post precisa de texto ou mídia");
        if ([p.midiaUrl, p.midiaId, p.midiaIds].filter(Boolean).length > 1) {
          throw new Error("Use só um de midiaId, midiaIds ou midiaUrl por post");
        }
        const ids = p.midiaIds || (p.midiaId ? [p.midiaId] : null);
        if (ids) await resolveLibraryMedia(String(ch.botId), ids);
      }
      const agora = posts.filter((p) => p.enviarAgora);
      if (agora.length && !confirmar) {
        return {
          preview: true,
          aviso: `${agora.length} post(s) seriam publicados AGORA no canal "${ch.title}". Chame de novo com confirmar: true.`,
          posts: posts.map((p) => ({
            quando: p.enviarAgora ? "agora" : p.agendarPara,
            texto: p.texto.slice(0, 200),
            midias: p.midiaIds?.length || (p.midiaId || p.midiaUrl ? 1 : 0),
            botoes: p.botoes === undefined || p.botoes === null ? "padrão do canal" : p.botoes,
          })),
        };
      }
      return call(channelPostsRoute.POST as Handler, {
        method: "POST",
        body: {
          botId: ch.botId,
          channelId,
          posts: posts.map((p) => ({
            message: p.texto,
            mediaUrl: p.midiaUrl || null,
            mediaType: p.midiaUrl ? p.tipoMidia || "photo" : "none",
            ...(p.midiaIds || p.midiaId ? { mediaIds: p.midiaIds || [p.midiaId] } : {}),
            scheduledAt: p.enviarAgora ? null : p.agendarPara,
            sendNow: p.enviarAgora,
            botoes: p.botoes ?? null,
          })),
        },
      });
    },
  }),

  // ───────────── Bots ─────────────
  tool({
    name: "atualizar_bot",
    description:
      "Altera um bot: mensagem do /start, mídia do /start (midiaStartId da biblioteca; null remove), ativar/pausar e o botão " +
      "do /start: textoBotaoPlanos, botaoPlanosAtivo:false (sem botão — use em bot sem planos) ou urlBotao (o botão vira link; " +
      "null volta a mostrar os planos). Pausar desliga as vendas desse bot. Mídia do /start: spoilerStart (faíscas), " +
      "protegerConteudoStart (sem encaminhar/salvar) e apagarStartAposSegundos (5–3600, null não apaga; o botão fica no chat). " +
      "Auto-resposta quando o lead escreve no bot: textoAutoResposta (liga; vazio ou null desliga) e textoAutoRespostaPix (quem tem PIX pendente).",
    input: z.object({
      botId: id,
      mensagemStart: z.string().optional(),
      midiaStartId: z.string().nullable().optional(),
      ativo: z.boolean().optional(),
      textoBotaoPlanos: z.string().optional(),
      botaoPlanosAtivo: z.boolean().optional().describe("ctaEnabled: false = /start sem botão"),
      urlBotao: z.string().url().nullable().optional().describe("ctaUrl: botão do /start abre este link em vez dos planos"),
      botoesStart: z.array(botaoSchema).max(MAX_BOTOES).nullable().optional().describe(DESC_BOTOES_START),
      efeitoStart: z.enum(EFEITO_IDS).nullable().optional().describe("Animação de tela cheia quando o /start chega; null = nenhuma"),
      spoilerStart: z.boolean().optional().describe(DESC_SPOILER),
      protegerConteudoStart: z.boolean().optional().describe(DESC_PROTEGER),
      apagarStartAposSegundos: apagarSchema.optional().describe(DESC_APAGAR),
      textoAutoResposta: z
        .string()
        .max(MAX_AUTO_RESPOSTA)
        .nullable()
        .optional()
        .describe("Mensagem curta quando o lead escreve um texto no bot; vai com os botões dos planos ativos. Aceita {nome}. No máximo 1 a cada 30 min por lead. Vazio ou null = desligada"),
      textoAutoRespostaPix: z
        .string()
        .max(MAX_AUTO_RESPOSTA)
        .nullable()
        .optional()
        .describe("No lugar dela, para quem tem PIX pendente; vai com os botões Copiar PIX e Já paguei. Aceita {nome}, {plano} e {valor}. Vazio ou null = texto padrão"),
    }),
    annotations: { destructiveHint: false, idempotentHint: true },
    run: async ({ botId, mensagemStart, midiaStartId, ativo, textoBotaoPlanos, botaoPlanosAtivo, urlBotao, botoesStart, efeitoStart, spoilerStart, protegerConteudoStart, apagarStartAposSegundos, textoAutoResposta, textoAutoRespostaPix }) => {
      if (botoesStart === undefined && (textoBotaoPlanos !== undefined || botaoPlanosAtivo !== undefined || urlBotao !== undefined)) {
        const b = await prisma.bot.findUnique({ where: { id: botId }, select: { startBotoesJson: true } });
        if (b?.startBotoesJson) throw new Error("Este bot tem botões próprios no /start: altere por botoesStart (veja os atuais em ver_bot)");
      }
      const midiaData = {
        ...(midiaStartId !== undefined ? { startMediaId: midiaStartId } : {}),
        ...(spoilerStart !== undefined ? { startSpoiler: spoilerStart } : {}),
        ...(protegerConteudoStart !== undefined ? { startProtegerConteudo: protegerConteudoStart } : {}),
        ...(apagarStartAposSegundos !== undefined ? { startApagarAposSegundos: apagarStartAposSegundos } : {}),
      };
      if (Object.keys(midiaData).length) {
        if (midiaStartId) await resolveLibraryMedia(botId, [midiaStartId]);
        const b = await prisma.bot.update({
          where: { id: botId },
          data: midiaData,
          select: { startMediaId: true, startSpoiler: true, startProtegerConteudo: true, startApagarAposSegundos: true },
        });
        if (mensagemStart === undefined && ativo === undefined && textoBotaoPlanos === undefined && botaoPlanosAtivo === undefined && urlBotao === undefined && botoesStart === undefined && efeitoStart === undefined && textoAutoResposta === undefined && textoAutoRespostaPix === undefined) {
          return {
            ok: true,
            botId,
            midiaStartId: b.startMediaId,
            spoilerStart: b.startSpoiler,
            protegerConteudoStart: b.startProtegerConteudo,
            apagarStartAposSegundos: b.startApagarAposSegundos,
          };
        }
      }
      return call(botRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: botId },
        body: {
          ...(mensagemStart !== undefined ? { startMessage: mensagemStart } : {}),
          ...(ativo !== undefined ? { isActive: ativo, ...(ativo ? { registerWebhook: true } : {}) } : {}),
          ...(textoBotaoPlanos !== undefined ? { ctaText: textoBotaoPlanos } : {}),
          ...(botaoPlanosAtivo !== undefined ? { ctaEnabled: botaoPlanosAtivo } : {}),
          ...(botoesStart !== undefined ? { startBotoes: botoesStart as Botao[] | null } : {}),
          ...(efeitoStart !== undefined ? { startEfeito: efeitoStart } : {}),
          ...(textoAutoResposta !== undefined ? { autoRespostaTexto: textoAutoResposta } : {}),
          ...(textoAutoRespostaPix !== undefined ? { autoRespostaPixTexto: textoAutoRespostaPix } : {}),
          ...(urlBotao !== undefined ? { ctaUrl: urlBotao, ...(urlBotao ? { ctaEnabled: true } : {}) } : {}),
        },
      });
    },
  }),

  tool({
    name: "trocar_nome_bot",
    description: "Troca o nome de exibição do bot no Telegram (topo da conversa) e no painel. O @username não muda.",
    input: z.object({ botId: id, nome: z.string().min(1).max(64) }),
    annotations: { idempotentHint: true, openWorldHint: true },
    run: ({ botId, nome }) =>
      call(botNameRoute.POST as Handler, { method: "POST", params: { id: botId }, body: { name: nome } }),
  }),

  // ───────────── Planos ─────────────
  tool({
    name: "criar_plano",
    description:
      "Cria um plano (produto). O canal de entrega precisa ser do MESMO bot que vende. Preço em centavos. " +
      "Sem canal o plano vira entrega manual (deliveryType manual) — acompanhe em listar_pedidos_para_entrega. " +
      "Plano sem canal com deliveryMessage manda essa mensagem logo após o pagamento (ex.: link do pack). " +
      "deliveryType: channel | link (manda deliveryLink) | message (manda deliveryMessage) | manual. " +
      "billingType: one_time | subscription (+ billingCycle).",
    input: z.object({
      botId: id,
      nome: z.string().min(1),
      precoCentavos: z.number().int().nonnegative(),
      duracaoDias: z.number().int().positive().default(30),
      billingType: z.enum(["one_time", "subscription"]).default("one_time"),
      billingCycle: z.string().optional().describe("Ex.: monthly, weekly (para assinatura)"),
      deliveryType: z.enum(["channel", "link", "message", "manual"]).optional().describe("Padrão: channel se tiver canal, senão manual"),
      channelId: z.string().optional().describe("Canal liberado após o pagamento"),
      extraChannelIds: z.array(z.string()).optional().describe("Canais extras liberados juntos"),
      deliveryMessage: z.string().optional().describe("Mensagem enviada após o pagamento (HTML)"),
      deliveryLink: z.string().optional().describe("Link entregue (deliveryType link)"),
      bonus: bonusSchema.optional().describe(DESC_BONUS),
      ativo: z.boolean().default(true),
    }),
    run: ({ botId, nome, precoCentavos, duracaoDias, billingType, billingCycle, deliveryType, channelId, extraChannelIds, deliveryMessage, deliveryLink, bonus, ativo }) =>
      call(plansRoute.POST as Handler, {
        method: "POST",
        body: {
          botId,
          name: nome,
          priceCents: precoCentavos,
          durationDays: duracaoDias,
          billingType,
          billingCycle: billingCycle ?? null,
          channelId: channelId ?? null,
          extraChannelIds: extraChannelIds ?? [],
          deliveryType: deliveryType ?? (channelId ? "channel" : "manual"),
          deliveryMessage: deliveryMessage ?? null,
          deliveryLink: deliveryLink ?? null,
          bonus: bonus ?? [],
          accessMethod: "invite_link",
          isActive: ativo,
        },
      }),
  }),

  tool({
    name: "atualizar_plano",
    description:
      "Altera um plano: nome, preço (centavos), duração, ativo, bot que vende, canal de entrega (bot e canal precisam combinar), " +
      "deliveryType, deliveryMessage (HTML, enviada após o pagamento), deliveryLink, billingType e billingCycle.",
    input: z.object({
      planId: id,
      nome: z.string().optional(),
      precoCentavos: z.number().int().nonnegative().optional(),
      duracaoDias: z.number().int().positive().optional(),
      ativo: z.boolean().optional(),
      botId: z.string().optional(),
      channelId: z.string().nullable().optional(),
      billingType: z.enum(["one_time", "subscription"]).optional(),
      billingCycle: z.string().nullable().optional(),
      deliveryType: z.enum(["channel", "link", "message", "manual"]).optional(),
      deliveryMessage: z.string().nullable().optional(),
      deliveryLink: z.string().nullable().optional(),
      extraChannelIds: z.array(z.string()).optional(),
      bonus: bonusSchema.optional().describe(DESC_BONUS + " Substitui a lista toda; [] remove."),
    }),
    annotations: { idempotentHint: true },
    run: ({ planId, nome, precoCentavos, duracaoDias, ativo, botId, channelId, billingType, billingCycle, deliveryType, deliveryMessage, deliveryLink, extraChannelIds, bonus }) =>
      call(planRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: planId },
        body: {
          ...(nome !== undefined ? { name: nome } : {}),
          ...(precoCentavos !== undefined ? { priceCents: precoCentavos } : {}),
          ...(duracaoDias !== undefined ? { durationDays: duracaoDias } : {}),
          ...(ativo !== undefined ? { isActive: ativo } : {}),
          ...(botId !== undefined ? { botId } : {}),
          ...(channelId !== undefined ? { channelId } : {}),
          ...(billingType !== undefined ? { billingType } : {}),
          ...(billingCycle !== undefined ? { billingCycle } : {}),
          ...(deliveryType !== undefined
            ? { deliveryType }
            : channelId === null
              ? { deliveryType: "manual" }
              : {}),
          ...(deliveryMessage !== undefined ? { deliveryMessage } : {}),
          ...(deliveryLink !== undefined ? { deliveryLink } : {}),
          ...(extraChannelIds !== undefined ? { extraChannelIds } : {}),
          ...(bonus !== undefined ? { bonus } : {}),
        },
      }),
  }),

  // ───────────── Ofertas ─────────────
  tool({
    name: "criar_oferta",
    description:
      "Cria oferta do funil num bot: order_bump (item extra no checkout, use precoCentavos), upsell, downsell (use descontoPct) ou renewal.",
    input: z.object({
      botId: id,
      tipo: z.enum(["order_bump", "upsell", "downsell", "renewal"]),
      nome: z.string().min(1),
      mensagem: z.string().default(""),
      precoCentavos: z.number().int().optional(),
      descontoPct: z.number().int().min(1).max(95).optional(),
      planIds: z.array(z.string()).optional().describe("Planos onde a oferta aparece (vazio = todos)"),
      etapa: z.enum(["initial", "upsell", "downsell", "renewal"]).optional().describe("Padrão = a etapa do tipo (downsell → downsell...)"),
      mensagemEntrega: z.string().max(4000).optional().describe("Order bump: mensagem (HTML) enviada após o pagamento com a entrega do item extra"),
      ativo: z.boolean().default(true),
    }),
    run: ({ botId, tipo, nome, mensagem, precoCentavos, descontoPct, planIds, etapa, mensagemEntrega, ativo }) =>
      call(offersRoute.POST as Handler, {
        method: "POST",
        body: {
          botId,
          type: tipo,
          name: nome,
          message: mensagem,
          priceCents: precoCentavos ?? null,
          discountPct: descontoPct ?? null,
          ...(planIds ? { planIdsJson: JSON.stringify(planIds) } : {}),
          ...(etapa ? { stage: etapa } : {}),
          ...(mensagemEntrega !== undefined ? { deliveryMessage: mensagemEntrega } : {}),
          isActive: ativo,
        },
      }),
  }),

  tool({
    name: "atualizar_oferta",
    description: "Altera uma oferta (nome, mensagem, preço, desconto, etapa, ativo, bot, mensagemEntrega do order bump).",
    input: z.object({
      offerId: id,
      nome: z.string().optional(),
      mensagem: z.string().optional(),
      precoCentavos: z.number().int().nullable().optional(),
      descontoPct: z.number().int().nullable().optional(),
      etapa: z.enum(["initial", "upsell", "downsell", "renewal"]).optional(),
      ativo: z.boolean().optional(),
      botId: z.string().optional(),
      mensagemEntrega: z.string().max(4000).nullable().optional(),
    }),
    annotations: { idempotentHint: true },
    run: ({ offerId, nome, mensagem, precoCentavos, descontoPct, etapa, ativo, botId, mensagemEntrega }) =>
      call(offerRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: offerId },
        body: {
          ...(nome !== undefined ? { name: nome } : {}),
          ...(mensagem !== undefined ? { message: mensagem } : {}),
          ...(precoCentavos !== undefined ? { priceCents: precoCentavos } : {}),
          ...(descontoPct !== undefined ? { discountPct: descontoPct } : {}),
          ...(etapa !== undefined ? { stage: etapa } : {}),
          ...(ativo !== undefined ? { isActive: ativo } : {}),
          ...(botId !== undefined ? { botId } : {}),
          ...(mensagemEntrega !== undefined ? { deliveryMessage: mensagemEntrega } : {}),
        },
      }),
  }),

  tool({
    name: "excluir_oferta",
    description: "Exclui uma oferta definitivamente. Prefira atualizar_oferta com ativo=false se for só pausar.",
    input: z.object({ offerId: id }),
    annotations: { destructiveHint: true },
    run: ({ offerId }) => call(offerRoute.DELETE as Handler, { method: "DELETE", params: { id: offerId } }),
  }),

  // ───────────── Vendas e acessos ─────────────
  tool({
    name: "marcar_pedido_pago",
    description:
      "Marca um pedido como PAGO manualmente e libera o acesso (envia o convite do canal ao cliente). Use só quando o pagamento foi confirmado por fora.",
    input: z.object({ orderId: id, confirmar: z.boolean().default(false).describe("true para executar (envia o acesso ao cliente)") }),
    annotations: { destructiveHint: true, openWorldHint: true },
    run: async ({ orderId, confirmar }) => {
      if (!confirmar) {
        const o = await prisma.order.findUnique({
          where: { id: orderId },
          select: { status: true, amountCents: true, telegramUsername: true, plan: { select: { name: true } } },
        });
        if (!o) throw new Error("Pedido não encontrado");
        return {
          preview: true,
          aviso: "Isso marca o pedido como pago e envia o acesso ao cliente AGORA. Chame de novo com confirmar: true.",
          pedido: { status: o.status, valor: reais(o.amountCents), plano: o.plan.name, cliente: o.telegramUsername ? `@${o.telegramUsername}` : null },
        };
      }
      return call(ordersRoute.PATCH as Handler, { method: "PATCH", body: { action: "mark_paid", id: orderId } });
    },
  }),

  tool({
    name: "liberar_acesso",
    description:
      "Dá acesso manual a um usuário do Telegram num canal (cria a assinatura e, por padrão, envia o convite pelo bot).",
    input: z.object({
      channelId: id,
      telegramUserId: z.string().min(1),
      telegramUsername: z.string().optional(),
      planId: z.string().optional(),
      duracaoDias: z.number().int().positive().default(30),
      enviarConvite: z.boolean().default(true),
      confirmar: z.boolean().default(false).describe("Obrigatório true quando enviarConvite (mensagem vai ao cliente na hora)"),
    }),
    annotations: { openWorldHint: true },
    run: async ({ channelId, telegramUserId, telegramUsername, planId, duracaoDias, enviarConvite, confirmar }) => {
      const ch = asList(await call(channelsRoute.GET as Handler)).find((c) => c.id === channelId);
      if (!ch) throw new Error("Canal não encontrado — use listar_canais");
      if (enviarConvite && !confirmar) {
        return {
          preview: true,
          aviso: `Isso libera ${duracaoDias} dia(s) no canal "${ch.title}" e envia o convite AGORA para o Telegram ${telegramUserId}. Chame de novo com confirmar: true.`,
        };
      }
      return call(membersRoute.POST as Handler, {
        method: "POST",
        body: {
          botId: ch.botId,
          channelId,
          telegramUserId,
          telegramUsername,
          planId,
          durationDays: duracaoDias,
          sendInvite: enviarConvite,
        },
      });
    },
  }),

  tool({
    name: "remover_membro",
    description: "Remove a assinatura de um membro e, por padrão, tira a pessoa do canal (kick).",
    input: z.object({ membershipId: id, removerDoCanal: z.boolean().default(true) }),
    annotations: { destructiveHint: true, openWorldHint: true },
    run: ({ membershipId, removerDoCanal }) =>
      call(memberRoute.DELETE as Handler, {
        method: "DELETE",
        params: { id: membershipId },
        query: { kick: removerDoCanal ? "1" : "0" },
      }),
  }),

  tool({
    name: "editar_canal",
    description:
      "Altera título interno, link de convite, botões padrão (usados nos posts sem botões próprios, inclusive os já " +
      "agendados e os do agendar_lote_pasta; [] tira) e o texto da mensagem que leva os botões depois de um álbum.",
    input: z.object({
      channelId: id,
      titulo: z.string().optional(),
      linkConvite: z.string().optional(),
      botoesPadrao: botoesSchema.optional().describe(DESC_BOTOES),
      textoBotoesAlbum: z.string().min(1).max(200).optional().describe('Padrão "👇"'),
    }),
    annotations: { idempotentHint: true },
    run: ({ channelId, titulo, linkConvite, botoesPadrao, textoBotoesAlbum }) =>
      call(channelRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: channelId },
        body: {
          ...(titulo !== undefined ? { title: titulo } : {}),
          ...(linkConvite !== undefined ? { inviteLink: linkConvite } : {}),
          ...(botoesPadrao !== undefined ? { botoesPadrao } : {}),
          ...(textoBotoesAlbum !== undefined ? { textoBotoesAlbum } : {}),
        },
      }),
  }),

  // ───────────── Biblioteca de mídia ─────────────
  tool({
    name: "listar_chats_detectados",
    description:
      "Canais/grupos onde o bot foi adicionado (detectados automaticamente): chatId, título, tipo, status do bot, permissões " +
      "e se já são canal de venda ou cofre. Use para achar o cofre sem precisar do Chat ID.",
    input: z.object({
      botId: z.string().optional(),
      apenasAdmin: z.boolean().default(true).describe("Só chats em que o bot é administrador"),
    }),
    annotations: { readOnlyHint: true },
    run: ({ botId, apenasAdmin }) => listDetectedChats({ botId, apenasAdmin }),
  }),

  tool({
    name: "definir_canal_cofre",
    description:
      "Define o canal-cofre PRIVADO do bot por chatId OU pelo título (entre os chats detectados). Valida: bot admin com permissão de " +
      "postar e apagar, o chat NÃO é canal de venda, e faz um teste real (envia e apaga uma mensagem curta no cofre). Se falhar, não salva.",
    input: z.object({
      botId: id,
      chatId: z.string().optional().describe("Chat ID, ex.: -1001234567890"),
      titulo: z.string().optional().describe("Título do canal (de listar_chats_detectados)"),
    }),
    annotations: { idempotentHint: true, openWorldHint: true },
    run: ({ botId, chatId, titulo }) => {
      if (!chatId && !titulo) throw new Error("Informe chatId ou titulo");
      return setVaultChannel({ botId, chatId, titulo });
    },
  }),

  tool({
    name: "vincular_canal_venda",
    description:
      "Cadastra um canal/grupo como canal de VENDA do bot (onde quem paga é convidado), por chatId ou pelo título entre os " +
      "chats detectados. O mesmo canal pode ser de vários bots. Exige o bot admin com \"convidar usuários\"; não aceita cofre. " +
      "Depois use o id devolvido em criar_plano (channelId).",
    input: z.object({
      botId: id,
      chatId: z.string().optional().describe("Chat ID, ex.: -1001234567890"),
      titulo: z.string().optional().describe("Título do canal (de listar_chats_detectados)"),
    }),
    annotations: { idempotentHint: true },
    run: async ({ botId, chatId, titulo }) => (await import("@/lib/vault")).vincularCanalVenda({ botId, chatId, titulo }),
  }),

  tool({
    name: "ver_cofre",
    description: "Cofre do bot: título, chatId, status (ok | quebrado | nao_verificado | nao_definido), última verificação e mídias guardadas.",
    input: z.object({ botId: id }),
    annotations: { readOnlyHint: true },
    run: ({ botId }) => vaultInfo(botId),
  }),

  tool({
    name: "verificar_cofres",
    description:
      "Valida agora o cofre de todos os bots (admin, permissões, não é canal de venda, envio + remoção de teste) e devolve o relatório. " +
      "Cofres com problema ficam 'quebrado' e bloqueiam a importação. Também roda sozinho 1x por dia.",
    input: z.object({ botId: z.string().optional().describe("Só este bot") }),
    annotations: { openWorldHint: true },
    run: ({ botId }) => verifyAllVaults({ botId }),
  }),

  // ───────────── Modelos ─────────────
  tool({
    name: "listar_modelos",
    description:
      "Lista as modelos (id, nome, bots de cada uma) e quantos bots estão sem modelo. Modelo agrupa bots; canais, planos, mídias e vendas herdam pelo bot. " +
      "Use o id em ver_modelo e no modeloId de listar_bots/listar_canais.",
    input: z.object({}),
    annotations: { readOnlyHint: true },
    run: async () => {
      const { modelos, semModelo } = await listarModelos();
      return {
        modelos: modelos.map((m) => ({
          id: m.id,
          nome: m.nome,
          ativo: m.ativo,
          bots: m.bots.map((b) => ({ id: b.id, username: b.username ? `@${b.username}` : null, nome: b.name })),
        })),
        botsSemModelo: semModelo,
      };
    },
  }),

  tool({
    name: "ver_modelo",
    description:
      'Visão geral de uma modelo (id, ou "sem" para bots sem modelo): bots com cofre/mídias/etapas, canais com membros ativos, ' +
      "e no período (dias, padrão 30): leads novos, /starts, PIX gerados, vendas e receita.",
    input: z.object({ modeloId: id, dias: z.number().int().min(1).max(365).default(30) }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId, dias }) => {
      const v = await visaoGeral(modeloId, dias);
      return { ...v, resumo: { ...v.resumo, receita: reais(v.resumo.receitaCents) } };
    },
  }),

  tool({
    name: "insights_fluxo",
    description:
      "Desempenho da cadência no período: resumo (leads, PIX gerados/pagos, taxa de pagamento, receita, ticket, bloqueios, order bump, " +
      "tempo até pagar) com o período anterior para comparar; funil por etapa (leads que receberam, aguardando agora, PIX, vendas, " +
      "receita, bloqueios — atribuídos à última etapa recebida); /start e vendas por hora (Brasília); origem dos leads. " +
      "Escopo: botId, ou modeloId (\"sem\" = sem modelo), ou todos. Período: dias (padrão 30) ou desde/ate (YYYY-MM-DD).",
    input: z.object({
      botId: z.string().optional(),
      modeloId: z.string().optional(),
      dias: z.number().int().min(1).max(366).optional(),
      desde: z.string().optional(),
      ate: z.string().optional(),
      gatilho: z.enum(GATILHOS).optional(),
      todasEtapas: z.boolean().default(false).describe("true = inclui etapas sem nenhum movimento no período"),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ botId, modeloId, dias, desde, ate, gatilho, todasEtapas }) => {
      const { botWhere } = await import("@/lib/modelos");
      const botIds = botId
        ? [botId]
        : (await prisma.bot.findMany({ where: botWhere(modeloId || null), select: { id: true } })).map((b) => b.id);
      if (!botIds.length) throw new Error("Nenhum bot encontrado para esse filtro");
      const r = await insightsFluxo({ botIds, periodo: resolverPeriodo({ dias, desde, ate }), gatilho });
      const money = <T extends { receitaCents: number }>(o: T) => ({ ...o, receita: reais(o.receitaCents) });
      return {
        periodo: r.periodo,
        bots: r.bots,
        resumo: { ...r.resumo, receita: reais(r.resumo.receitaCents), ticketMedio: reais(r.resumo.ticketMedioCents) },
        resumoAnterior: r.resumoAnterior,
        leadsNaCadenciaAgora: r.leadsNaCadencia,
        etapas: r.etapas.filter((e) => todasEtapas || e.enviados || e.aguardando || e.pix || e.vendas).map(money),
        antesDeQualquerEtapa: money(r.semEtapa),
        porHora: r.serie.horas.filter((h) => h.starts || h.vendas),
        porDia: r.serie.dias.filter((d) => d.pix || d.vendas).map(money),
        origens: r.origens.map(money),
      };
    },
  }),

  tool({
    name: "criar_modelo",
    description: "Cria uma modelo (nome único) e, opcionalmente, já coloca bots nela (botIds; saem da modelo anterior).",
    input: z.object({
      nome: z.string().min(1).max(80),
      cor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe("Cor no painel, ex.: #f472b6"),
      botIds: z.array(id).optional(),
    }),
    run: async (input) => {
      const m = await criarModelo(input);
      return { id: m.id, nome: m.nome, botsAtribuidos: input.botIds?.length || 0 };
    },
  }),

  tool({
    name: "atribuir_bot_modelo",
    description: 'Coloca bots numa modelo (cada bot pertence a uma só; sai da anterior). modeloId "sem" tira os bots de qualquer modelo.',
    input: z.object({ modeloId: id, botIds: z.array(id).min(1) }),
    run: ({ modeloId, botIds }) => atribuirBots(modeloId === SEM_MODELO ? null : modeloId, botIds),
  }),

  tool({
    name: "regravar_webhooks",
    description:
      "Atualiza os tipos de update que o Telegram manda para o webhook de cada bot ativo (inclui reações dos posts, usadas nos insights). " +
      "Mantém a mesma URL e o mesmo segredo; só mexe em bots cujo webhook aponta para a rota do próprio bot. " +
      "Sem confirmar: true só mostra o que mudaria.",
    input: z.object({
      botId: z.string().optional().describe("Só este bot"),
      confirmar: z.boolean().default(false),
    }),
    annotations: { openWorldHint: true },
    run: async ({ botId, confirmar }) => {
      const { refreshWebhookUpdates } = await import("@/lib/telegram");
      const bots = await prisma.bot.findMany({
        where: { isActive: true, ...(botId ? { id: botId } : {}) },
        select: { id: true, name: true, username: true, tokenEnc: true, webhookSecret: true },
      });
      const out = [];
      for (const b of bots) {
        try {
          out.push({ bot: b.username || b.name, botId: b.id, ...(await refreshWebhookUpdates(b, confirmar)) });
        } catch (e) {
          out.push({ bot: b.username || b.name, botId: b.id, status: "erro", erro: e instanceof Error ? e.message : String(e) });
        }
      }
      return { confirmar, bots: out };
    },
  }),

  tool({
    name: "importar_pasta_midia",
    description:
      "Importa uma pasta (com subpastas) ou arquivo do Google Drive ou Dropbox para a biblioteca do bot. Cada subpasta vira uma 'pasta'; " +
      "a ordem é natural pelo nome (1, 2, 10). Só fotos e vídeos (jpg, png, webp, mp4, mov, m4v, webm); zip e outros arquivos são ignorados. " +
      "Pasta do Dropbox exige token do Dropbox no servidor. Roda em fila: devolve jobId — acompanhe com status_importacao. " +
      "Sem 'pasta', o que está solto entra em \"videos\". Não duplica o que já está pronto; o que tinha erro volta para a fila (tentarDeNovo). " +
      "Vídeos acima de 49 MB vão para o worker de compressão (status compress/compressing) e terminam comprimidos ou divididos em partes.",
    input: z.object({
      botId: id,
      url: z.string().url().describe("Link compartilhado do Drive ou Dropbox"),
      pasta: z.string().optional().describe('Pasta para os arquivos da raiz do link (padrão "videos")'),
      subpasta: z
        .string()
        .optional()
        .describe('Importa só esta subpasta do link (ex.: "vip" ou "vip/extras"); cada bot tem a própria biblioteca'),
      dryRun: z.boolean().default(false).describe("true = só conta o que seria importado (vídeos, fotos, ignorados), sem baixar nada"),
    }),
    annotations: { openWorldHint: true },
    run: async ({ botId, url, pasta, subpasta, dryRun }) => {
      const r = await importFromUrl({ botId, url, pasta, subpasta, dryRun, canal: "mcp" });
      if (!("dryRun" in r) && r.total) await kickMediaQueue(r.jobId);
      return r;
    },
  }),

  tool({
    name: "status_importacao",
    description: "Progresso de uma importação: prontos, pendentes, erros (com o motivo). Também processa mais um lote da fila.",
    input: z.object({ jobId: id }),
    annotations: { readOnlyHint: false },
    run: async ({ jobId }) => {
      await processMediaQueue({ budgetMs: 25_000, jobId }).catch(() => undefined);
      return importStatus(jobId);
    },
  }),

  tool({
    name: "listar_midias",
    description:
      "Lista a biblioteca de um bot (só metadados: id, pasta, nome, tipo, ordem, status, tamanhoMB, tamanhoOriginalMB, comprimido, duracaoSeg, " +
      "parte/partes, progresso da compressão). Filtre por pasta e status (ready, pending, compress, compressing, error).",
    input: z.object({
      botId: id,
      pasta: z.string().optional(),
      status: z.enum(["pending", "processing", "compress", "compressing", "ready", "error"]).optional(),
      limite: z.number().int().min(1).max(2000).default(500),
    }),
    annotations: { readOnlyHint: true },
    run: ({ botId, pasta, status, limite }) => listMedia({ botId, pasta, status, limite }),
  }),

  tool({
    name: "reprocessar_midia",
    description:
      "Coloca de novo na fila as mídias com erro (por midiaIds ou por pasta inteira). Cópias repetidas do mesmo arquivo são resolvidas " +
      "(se já existe uma pronta, a cópia com erro é apagada). Vídeos > 49 MB vão para a compressão. O que estava em \"(sem pasta)\" vai para \"videos\".",
    input: z
      .object({
        botId: id,
        midiaIds: z.array(id).max(2000).optional(),
        pasta: z.string().optional().describe('Pasta inteira (use "" para "(sem pasta)")'),
        soErros: z.literal(true).default(true).describe("Só itens com erro (itens prontos não são reenviados)"),
      })
      .refine((v) => v.midiaIds?.length || v.pasta !== undefined, { message: "Informe midiaIds ou pasta" }),
    annotations: { readOnlyHint: false },
    run: async ({ botId, midiaIds, pasta }) => {
      const r = await retryMedia({ botId, ids: midiaIds, pasta });
      if (r.reenfileirados) await kickMediaQueue();
      return r;
    },
  }),

  tool({
    name: "teste_ab",
    description:
      "Teste A/B de uma etapa do fluxo. A versão A é a etapa publicada; a B troca texto, mídia e/ou planos (botões, áudio e atraso iguais). " +
      "Cada lead cai sempre na mesma versão (≈50/50) e o resultado compara quem recebeu cada uma: geraram PIX, compraram, receita, bloquearam, " +
      "com veredito estatístico (só aponta vencedora com volume e ~95% de confiança). " +
      "acao: listar (testes em andamento e encerrados da modelo/bot), ver (stepId), iniciar (stepId + texto/midiaId/planos da B; pede confirmar: true " +
      "porque muda o que os leads recebem), encerrar (stepId + vencedora A|B; B grava a versão B na etapa; pede confirmar: true).",
    input: z.object({
      acao: z.enum(["listar", "ver", "iniciar", "encerrar"]),
      botId: id.optional(),
      modeloId: z.string().optional(),
      stepId: id.optional(),
      texto: z.string().max(4096).optional(),
      midiaId: z.string().nullable().optional(),
      planos: z.array(z.string()).optional(),
      vencedora: z.enum(["A", "B"]).optional(),
      confirmar: z.boolean().default(false),
    }),
    run: async (a) => {
      if (a.acao === "listar") {
        const botIds = a.botId
          ? [a.botId]
          : (await prisma.bot.findMany({ where: botWhere(a.modeloId ?? null), select: { id: true } })).map((b) => b.id);
        return listarTestesAB(botIds);
      }
      if (!a.stepId) throw new Error("Informe stepId");
      const step = await prisma.flowStep.findUnique({ where: { id: a.stepId }, select: { botId: true } });
      if (!step) throw new Error("Etapa não encontrada");
      if (a.acao === "ver") return verTesteAB(step.botId, a.stepId);
      if (a.acao === "iniciar") {
        if (!a.confirmar) {
          return {
            previa: true,
            aviso: "Nada mudou. Com confirmar: true, metade dos leads que chegarem nesta etapa passa a receber a versão B.",
            versaoB: { texto: a.texto, midiaId: a.midiaId ?? null, planos: a.planos ?? "(os mesmos da etapa)" },
          };
        }
        return iniciarTesteAB(step.botId, a.stepId, { texto: a.texto, midiaId: a.midiaId, planos: a.planos });
      }
      if (!a.vencedora) throw new Error("Informe vencedora: A ou B");
      if (!a.confirmar) {
        return { previa: true, aviso: `Nada mudou. Com confirmar: true o teste termina e fica a versão ${a.vencedora}.`, atual: await verTesteAB(step.botId, a.stepId) };
      }
      return encerrarTesteAB(step.botId, a.stepId, a.vencedora);
    },
  }),

  tool({
    name: "relatorio",
    description:
      "Relatório sob demanda de uma modelo (ou bot): vendas/PIX/leads do período com o período anterior, etapas que mais venderam, " +
      "melhores posts, resumo dos canais, sacadas e alertas do momento (cofre quebrado, canal sem post nas próximas 24 h, post com falha, " +
      "queda no pagamento do PIX, muitos bloqueios, bots sem /start). Nada é enviado; é o mesmo conteúdo da página Relatório do painel.",
    input: z.object({
      modeloId: z.string().optional(),
      botId: id.optional(),
      dias: z.number().int().min(1).max(366).default(7),
      desde: z.string().optional().describe("YYYY-MM-DD (Brasília); com ate, substitui dias"),
      ate: z.string().optional(),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId, botId, dias, desde, ate }) => {
      const botIds = botId
        ? [botId]
        : (await prisma.bot.findMany({ where: botWhere(modeloId ?? null), select: { id: true } })).map((b) => b.id);
      return relatorio({ botIds, periodo: resolverPeriodo({ dias, desde, ate }) });
    },
  }),

  tool({
    name: "insights_canais",
    description:
      "Insights dos canais de venda/prévia no período: posts enviados, /start que vieram do link de cada post, PIX, vendas e receita, reações, " +
      "entradas/saídas de membros, melhores horários (dia×hora, Brasília), desempenho por tipo de conteúdo, mídia repetida, situação de cada canal " +
      "(bot admin, próximo post, buracos na agenda) e sacadas. Filtre por modeloId, botId ou channelId. Views não estão disponíveis na Bot API.",
    input: z.object({
      modeloId: z.string().optional(),
      botId: id.optional(),
      channelId: id.optional(),
      dias: z.number().int().min(1).max(366).default(30),
      desde: z.string().optional().describe("YYYY-MM-DD (Brasília); com ate, substitui dias"),
      ate: z.string().optional(),
      topPosts: z.number().int().min(0).max(200).default(15),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId, botId, channelId, dias, desde, ate, topPosts }) => {
      const botIds = botId
        ? [botId]
        : (await prisma.bot.findMany({ where: botWhere(modeloId ?? null), select: { id: true } })).map((b) => b.id);
      const r = await insightsCanais({ botIds, channelIds: channelId ? [channelId] : null, periodo: resolverPeriodo({ dias, desde, ate }) });
      return { ...r, mapaCalor: r.mapaCalor.slice(0, 168), crescimento: r.crescimento.filter((d) => d.posts || d.entradas || d.saidas), posts: r.posts.slice(0, topPosts) };
    },
  }),

  tool({
    name: "acervo_midias",
    description:
      "Acervo de mídias de uma modelo (ou de um bot): em qual bot/cofre cada mídia está e onde já foi usada (etapas de fluxo, /start, " +
      "posts enviados/agendados, último post, canais). Use para escolher mídias que ainda não foram postadas (uso: nunca ou sem_uso_recente). " +
      'Sem botId e sem modeloId = todos os bots. modeloId "sem" = bots sem modelo.',
    input: z.object({
      modeloId: z.string().optional(),
      botId: id.optional(),
      pasta: z.string().optional(),
      tipo: z.enum(["video", "photo", "document"]).optional(),
      status: z.enum(["ready", "error", "ativo"]).optional().describe("ativo = na fila/comprimindo"),
      uso: z.enum(["todas", "nunca", "fluxo", "posts", "sem_uso_recente"]).default("todas"),
      dias: z.number().int().min(1).max(365).default(30).describe("Para sem_uso_recente: sem post enviado há N dias"),
      busca: z.string().max(80).optional(),
      limite: z.number().int().min(1).max(500).default(100),
      offset: z.number().int().min(0).default(0),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ modeloId, botId, pasta, tipo, status, uso, dias, busca, limite, offset }) => {
      const botIds = botId
        ? [botId]
        : (await prisma.bot.findMany({ where: botWhere(modeloId ?? null), select: { id: true } })).map((b) => b.id);
      const r = await listarAcervo({ botIds, pasta, tipo, status, uso, dias, q: busca, limite, offset });
      const nomeBot = new Map(r.bots.map((b) => [b.id, b.nome]));
      return {
        ...r,
        itens: r.itens.map(({ uso: u, ...i }) => ({ ...i, bot: nomeBot.get(i.botId), ondeUsada: descreverUso(u), ultimoPost: u.ultimoPost })),
      };
    },
  }),

  tool({
    name: "copiar_midias",
    description:
      "Copia mídias para outro bot (ex.: outro bot da mesma modelo): baixa de novo o arquivo original do Drive/Dropbox e envia ao cofre do " +
      "bot destino (o file_id do Telegram só vale no bot que importou). Vídeos grandes são comprimidos/divididos de novo. Envios do computador " +
      "(e outras mídias sem arquivo original) prontas e de até 20 MB são copiados pelo Telegram: o bot de origem baixa do " +
      "próprio cofre e o destino envia ao dele. Mídias que já estão no destino são puladas. Acompanhe com status_importacao(jobId).",
    input: z.object({
      midiaIds: z.array(id).min(1).max(2000),
      destinoBotId: id,
      pasta: z.string().max(80).optional().describe("Pasta no destino (padrão: a mesma da origem)"),
    }),
    annotations: { readOnlyHint: false },
    run: ({ midiaIds, destinoBotId, pasta }) => copiarMidias({ ids: midiaIds, destinoBotId, pasta, canal: "mcp" }),
  }),

  tool({
    name: "excluir_midia",
    description:
      "Exclui mídias da biblioteca (por midiaIds, ou pasta + soErros para limpar os erros da pasta). Recusa as que estão em uso " +
      "(etapa de fluxo, rascunho, post agendado, /start, recuperação de PIX) e diz onde. Exige confirmar: true — mostre a lista ao usuário antes.",
    input: z
      .object({
        botId: id,
        midiaIds: z.array(id).max(2000).optional(),
        pasta: z.string().optional(),
        soErros: z.boolean().default(false),
        confirmar: z.boolean().default(false),
      })
      .refine((v) => v.midiaIds?.length || v.pasta !== undefined, { message: "Informe midiaIds ou pasta" }),
    annotations: { destructiveHint: true },
    run: async ({ botId, midiaIds, pasta, soErros, confirmar }) => {
      if (!confirmar) {
        const rows = await prisma.media.findMany({
          where: {
            botId,
            ...(midiaIds?.length ? { id: { in: midiaIds } } : {}),
            ...(pasta !== undefined ? { pasta } : {}),
            ...(soErros ? { status: "error" } : {}),
          },
          select: { id: true, nomeArquivo: true, status: true, pasta: true },
          take: 200,
        });
        return {
          confirmar: "Nada foi apagado. Chame de novo com confirmar: true depois do OK do usuário.",
          seriamExcluidos: rows.map((r) => ({ id: r.id, nome: r.nomeArquivo, pasta: r.pasta, status: r.status })),
        };
      }
      return deleteMedia({ botId, ids: midiaIds, pasta, soErros });
    },
  }),

  tool({
    name: "listar_importacoes",
    description:
      "Importações recentes de um bot (iniciadas pelo painel ou pelo MCP): jobId, origem, canal, pasta, status e contagens " +
      "(prontos, naFila, comprimindo, erros). Use status_importacao com o jobId para ver os erros de uma delas.",
    input: z.object({ botId: id, limite: z.number().int().min(1).max(100).default(20) }),
    annotations: { readOnlyHint: true },
    run: ({ botId, limite }) => listImports(botId, limite),
  }),

  tool({
    name: "agendar_lote_pasta",
    description:
      "Distribui as mídias prontas de uma pasta, em ordem, nos horários do canal (ex.: 3 por dia às 09:00, 14:00, 21:00) a partir de 'inicio'. " +
      "Sem limite de quantidade. Use dryRun=true primeiro para ver o calendário; dryRun=false grava os agendamentos.",
    input: z.object({
      channelId: id,
      botId: id,
      pasta: z.string(),
      inicio: z.string().describe("ISO com fuso de Brasília, ex.: 2026-12-12T00:00:00-03:00"),
      postsPorDia: z.number().int().min(1).max(48),
      horarios: z.array(z.string()).min(1).max(48).describe('Horários HH:MM, ex.: ["09:00","14:00","21:00"]'),
      legendas: z.array(z.string()).optional().describe("Legendas (HTML) usadas em rodízio"),
      pularUsadas: z.boolean().default(false).describe("Pula mídias já postadas ou agendadas neste canal (anti-repetição)"),
      botoes: botoesSchema
        .nullable()
        .optional()
        .describe(`${DESC_BOTOES} Vale para todos os posts do lote. Omitido = botões padrão do canal; [] = sem botões.`),
      dryRun: z.boolean().default(true),
    }),
    annotations: { openWorldHint: true },
    run: (input) => scheduleFolderBatch(input),
  }),

  tool({
    name: "editar_post_canal",
    description:
      "Altera um post de canal que ainda não saiu (agendado ou rascunho): texto, horário, canal e/ou botões. Só muda o que for informado; " +
      "a mídia continua a mesma (para trocá-la, cancelar_post e agendar_post_canal). O texto informado substitui o texto inteiro: " +
      "parta do texto atual de listar_posts_canal. Ao ir para um canal de outro bot, o post passa a sair por esse bot e os links do " +
      "texto não mudam; mídia da biblioteca só vai para canal do mesmo bot. Devolve como o post ficou.",
    input: z
      .object({
        postId: id.describe("id do post (de listar_posts_canal)"),
        texto: z.string().max(4096).optional().describe("Texto completo novo, em HTML do Telegram"),
        agendarPara: z.string().min(1).optional().describe("ISO 8601, ex.: 2026-12-12T20:00:00-03:00 (sem fuso = Brasília)"),
        channelId: id.optional().describe("id do canal de destino (de listar_canais)"),
        botoes: botoesSchema
          .nullable()
          .optional()
          .describe(`${DESC_BOTOES} null = volta aos botões padrão do canal; [] = sem botões.`),
      })
      .refine((v) => v.texto !== undefined || v.agendarPara !== undefined || v.channelId !== undefined || v.botoes !== undefined, {
        message: "Informe texto, agendarPara, channelId ou botoes",
      }),
    annotations: { destructiveHint: false, idempotentHint: true, title: "Editar post agendado" },
    run: async ({ postId, texto, agendarPara, channelId, botoes }) => {
      const r = (await call(channelPostsRoute.PATCH as Handler, {
        method: "PATCH",
        body: { id: postId, message: texto, scheduledAt: agendarPara, channelId, botoes },
      })) as { avisos?: string[] };
      const p = await prisma.channelPost.findUnique({
        where: { id: postId },
        include: { channel: { select: { title: true, botoesPadraoJson: true } }, bot: { select: { name: true } } },
      });
      return {
        ok: true,
        post: p && {
          id: p.id,
          canal: p.channel.title,
          bot: p.bot.name,
          status: p.status,
          agendadoPara: p.scheduledAt,
          texto: p.message,
          ...botoesView(p, p.channel),
        },
        ...(r.avisos?.length ? { avisos: r.avisos } : {}),
      };
    },
  }),

  tool({
    name: "reprogramar_post",
    description:
      "Agenda de novo um post que já saiu (ou falhou/foi cancelado): cria um post agendado NOVO com o mesmo texto e a mesma mídia, " +
      "no horário informado. O original continua no canal e no histórico (o Telegram não deixa mudar a data de uma mensagem já " +
      "enviada). texto (opcional) substitui o texto inteiro; channelId (opcional) troca o canal. Se a mídia foi apagada da " +
      "Biblioteca, ela é recuperada da mensagem que está no canal (precisa do canal-cofre do bot; não funciona se o post foi " +
      "apagado do canal nem para álbum). Para canal de outro bot, a mídia é copiada para o cofre desse bot (até 20 MB; álbum não). " +
      "Para post ainda agendado, use editar_post_canal.",
    input: z.object({
      postId: id.describe("id do post já enviado (de listar_posts_canal com status sent)"),
      agendarPara: z.string().min(1).describe("ISO 8601, ex.: 2026-12-20T20:00:00-03:00 (sem fuso = Brasília)"),
      texto: z.string().max(4096).optional().describe("Texto completo novo, em HTML do Telegram (omita para manter o original)"),
      channelId: id.optional().describe("id do canal de destino (omita para o mesmo canal)"),
      botoes: botoesSchema
        .nullable()
        .optional()
        .describe(`${DESC_BOTOES} Omitido = os mesmos do original; null = padrão do canal; [] = sem botões.`),
    }),
    annotations: { destructiveHint: false, title: "Reprogramar post já enviado" },
    run: ({ postId, agendarPara, texto, channelId, botoes }) =>
      reschedulePost({ postId, quando: parseBrazilLocalDateTime(agendarPara), texto, channelId, botoes }),
  }),

  tool({
    name: "editar_post_enviado",
    description:
      "Muda a legenda e/ou a foto ou vídeo de um post que JÁ ESTÁ no canal, no mesmo lugar e com os mesmos botões. texto = texto " +
      "completo novo (mantenha o link <a href> se ele deve continuar). midiaId = item pronto da Biblioteca do MESMO bot do post; a " +
      "mídia antiga fica guardada na Biblioteca (pasta trocadas). Em álbum e post só de texto dá para mudar o texto, não a mídia. " +
      "Exige confirmar=true. Para post ainda agendado, use editar_post_canal.",
    input: z.object({
      postId: id.describe("id do post enviado (de listar_posts_canal com status sent)"),
      texto: z.string().max(4096).optional().describe("Texto novo, em HTML do Telegram (omita para manter)"),
      midiaId: id.optional().describe("id da mídia nova, de listar_midias (omita para manter)"),
      confirmar: z.boolean().default(false).describe("Obrigatório true: muda o canal na hora"),
    }),
    annotations: { destructiveHint: true, openWorldHint: true, title: "Editar post já enviado" },
    run: async ({ postId, texto, midiaId, confirmar }) => {
      if (!confirmar) return { ok: false, aviso: "Muda o post no canal na hora. Repita com confirmar=true.", postId, texto, midiaId };
      return (await import("@/lib/editar-enviado")).editarPostEnviado({ postId, midiaId, texto });
    },
  }),

  tool({
    name: "cancelar_post",
    description: "Cancela um post de canal agendado (status scheduled) para ele não sair.",
    input: z.object({ postId: id }),
    annotations: { idempotentHint: true },
    run: ({ postId }) => cancelChannelPost(postId),
  }),

  // ───────────── Fluxos do bot (mesma tabela do editor de Cadência do painel) ─────────────
  tool({
    name: "criar_etapa_fluxo",
    description:
      "Cria uma etapa do fluxo do bot (a mesma que aparece no editor de Cadência do painel). gatilho: start (no /start; atraso 0 " +
      "substitui as boas-vindas), apos_start, sem_compra (cancelada se comprar), apos_compra, vencendo (X min ANTES do acesso " +
      "acabar), vencido (X min depois), x1 (no privado da conta pessoal conectada ao bot pelo Telegram Business, para quem " +
      "chamou pelo link /go de uma conta x1; atraso até 1380 min; links t.me do bot ganham o código do clique e botões de " +
      "plano viram link para o bot; para se comprar ou se o dono responder à mão). Texto em HTML. midiaId = item pronto da " +
      "Biblioteca do bot. planos = planIds mostrados " +
      'logo depois da mensagem, com textoPlanos acima deles. descontoPct = desconto nos planos, só em vencendo/vencido. Botões: {tipo:"mostrar_planos"} | {tipo:"url",texto,url} | {tipo:"plano",planId,texto?} | {tipo:"etapa",stepId?,texto?} (manda outra etapa na hora). ' +
      "Com mídia: spoiler (faíscas), protegerConteudo (sem encaminhar/salvar) e apagarAposSegundos (5–3600, a mídia some " +
      "sozinha; botões e planos ficam). Entra PUBLICADA (já vale para os próximos leads); publicar:false cria como rascunho " +
      "(só vale depois de publicar_fluxo).",
    input: stepInputSchema.extend({ botId: id, publicar: z.boolean().default(true) }),
    run: async ({ botId, publicar, ...step }) => (await createSteps(botId, [step], { publicar }))[0],
  }),

  tool({
    name: "criar_etapas_fluxo_lote",
    description:
      "Cria até 200 etapas de uma vez (mesma validação de criar_etapa_fluxo), numa transação única: se uma for inválida, " +
      "nenhuma é criada e o erro diz qual. publicar:false cria todas como rascunho.",
    input: z.object({
      botId: id,
      etapas: z.array(stepInputSchema).min(1).max(200),
      publicar: z.boolean().default(true),
    }),
    run: async ({ botId, etapas, publicar }) => {
      const criadas = await createSteps(botId, etapas, { publicar });
      return { criadas: criadas.length, publicadas: publicar, etapas: criadas.map((e) => ({ id: e.id, gatilho: e.gatilho, atrasoMinutos: e.atrasoMinutos, atrasoSegundos: e.atrasoSegundos })) };
    },
  }),

  tool({
    name: "atualizar_etapa_fluxo",
    description:
      "Altera uma etapa do fluxo (gatilho, atraso — só atrasoMinutos zera os segundos —, texto, mídia, botões, planos, ordem, ativo, spoiler, protegerConteudo, " +
      "apagarAposSegundos — null desliga). Vale na hora para os próximos " +
      "agendamentos (inclusive se a etapa for publicada).",
    input: stepPatchSchema.omit({ audioUrl: true }).extend({ stepId: id }),
    annotations: { idempotentHint: true },
    run: ({ stepId, ...patch }) => updateStep(stepId, patch),
  }),

  tool({
    name: "preparar_upload_audio",
    description:
      "Prepara o upload de um áudio do computador para uma etapa do fluxo. Devolve uploadUrl (assinada, vale 2 h) e " +
      "audioUrl. Suba o arquivo com PUT no uploadUrl (comando em comoSubir; Content-Type igual a contentType) e depois " +
      "chame anexar_audio_etapa com o audioUrl. Formatos: OGG/Opus (sai como mensagem de voz, a bolinha com a onda — " +
      "prefira; converta com ffmpeg -c:a libopus -ac 1 -b:a 48k), MP3, M4A ou WAV (saem como arquivo de áudio). " +
      "Até 20 MB. Áudio num link (Drive/Dropbox/https)? Use direto anexar_audio_etapa com o link.",
    input: z.object({ nome: z.string().min(1).max(200).describe("Nome do arquivo com extensão, ex.: audio 01.ogg") }),
    run: async ({ nome }) => (await import("@/lib/flow-audio")).prepararUploadAudio({ nome }),
  }),

  tool({
    name: "anexar_audio_etapa",
    description:
      "Liga um áudio a uma etapa do fluxo (sai logo depois do texto/mídia da etapa). audio = audioUrl de " +
      "preparar_upload_audio (depois do PUT), ou um link de arquivo do Google Drive/Dropbox/https público (o servidor " +
      "baixa e guarda), ou null para tirar o áudio. .ogg sai como mensagem de voz; MP3/M4A/WAV, como arquivo de áudio. " +
      "Vale na hora, inclusive em etapa publicada.",
    input: z.object({ stepId: id, audio: z.string().url().nullable() }),
    annotations: { idempotentHint: true },
    run: async ({ stepId, audio }) => (await import("@/lib/flow-audio")).anexarAudioEtapa({ stepId, audio }),
  }),

  tool({
    name: "listar_fluxo",
    description:
      "Lista as etapas do fluxo de um bot, na ordem dos gatilhos (inclui publicado/rascunho, temAudio, planos, spoiler, " +
      "protegerConteudo e apagarAposSegundos).",
    input: z.object({ botId: id }),
    annotations: { readOnlyHint: true },
    run: ({ botId }) => listFlow(botId),
  }),

  tool({
    name: "publicar_fluxo",
    description:
      "Publica o rascunho do fluxo do bot: etapas em rascunho passam a valer, alterações pendentes feitas no editor são " +
      "aplicadas e as etapas marcadas para excluir são removidas (cancelando os envios agendados delas).",
    input: z.object({ botId: id }),
    run: ({ botId }) => publishFlow(botId),
  }),

  tool({
    name: "excluir_etapa_fluxo",
    description: "Exclui uma etapa do fluxo e cancela os envios dela que ainda estavam agendados.",
    input: z.object({ stepId: id }),
    annotations: { destructiveHint: true },
    run: async ({ stepId }) => {
      const step = await prisma.flowStep.findUnique({ where: { id: stepId } });
      if (!step) throw new Error("Etapa não encontrada");
      const cancelados = await prisma.followUp.updateMany({
        where: { botId: step.botId, type: "flow_v2", status: "pending", payloadJson: { contains: stepId } },
        data: { status: "cancelled" },
      });
      await prisma.flowStep.delete({ where: { id: stepId } });
      return { ok: true, stepId, enviosCancelados: cancelados.count };
    },
  }),

  tool({
    name: "excluir_fluxo_bot",
    description:
      "Remove TODAS as etapas do fluxo do bot (ou só as de um gatilho) e cancela os envios pendentes delas. " +
      "Sem confirmar:true devolve só quantas seriam apagadas.",
    input: z.object({ botId: id, gatilho: z.enum(GATILHOS).optional(), confirmar: z.boolean().default(false) }),
    annotations: { destructiveHint: true },
    run: (input) => deleteBotFlow(input),
  }),

  tool({
    name: "testar_fluxo",
    description:
      "Testa o fluxo publicado (todas as etapas ou de um gatilho) num usuário do Telegram, ignorando os atrasos: a 1ª sai " +
      "agora e as outras 1 por minuto. Sem confirmar=true devolve só a prévia. O usuário precisa ter dado /start no bot.",
    input: z.object({
      botId: id,
      telegramUserId: z.string().min(1),
      gatilho: z.enum(GATILHOS).optional(),
      confirmar: z.boolean().default(false),
    }),
    annotations: { openWorldHint: true },
    run: (input) => testFlow(input),
  }),

  tool({
    name: "definir_horario_silencio",
    description:
      "Horário de silêncio do fluxo de um bot (fuso America/Sao_Paulo, padrão 00:00–08:00 ligado). Etapas que cairiam " +
      "nesse intervalo saem no fim dele, uma a cada 5 min, na ordem. Não afeta as etapas do gatilho start, que saem 24 h por dia. Com carenciaHoras, etapas sem_compra e apos_start com menos de X horas " +
      "do /start também saem no horário normal; vale para quem der /start dali em diante.",
    input: z.object({
      botId: id,
      inicio: z.string().optional().describe("HH:MM, ex.: 00:00"),
      fim: z.string().optional().describe("HH:MM, ex.: 08:00"),
      ativo: z.boolean().optional(),
      carenciaHoras: z.number().int().min(0).max(MAX_CARENCIA_H).optional().describe("Silêncio só depois de X horas do /start; 0 = sem carência"),
    }),
    annotations: { idempotentHint: true },
    run: (input) => setQuietHours(input),
  }),

  tool({
    name: "definir_funil",
    description:
      "Agrupa bots num funil (ex.: \"Thayna\" com os 4 bots). Se o lead comprar em qualquer bot do funil, as etapas " +
      "apos_start/sem_compra pendentes dele nos outros bots são canceladas. Os bots listados substituem a lista anterior; " +
      "botIds vazio apaga o funil. Um bot só fica em um funil.",
    input: z.object({ nome: z.string().min(1), botIds: z.array(z.string()).max(50) }),
    annotations: { idempotentHint: true },
    run: (input) => setFunnel(input),
  }),

  // ───────────── Recuperação de PIX (mesma config da tela do painel) ─────────────
  tool({
    name: "listar_recuperacao_pix",
    description:
      "Mostra a recuperação de PIX do bot (mensagens para quem gerou PIX e não pagou): ativo e etapas. " +
      "padrao:true = o bot ainda usa a sequência padrão (nada salvo).",
    input: z.object({ botId: id }),
    annotations: { readOnlyHint: true },
    run: async ({ botId }) => {
      const { config, saved } = await getRecovery(botId);
      return {
        botId,
        ativo: config.enabled,
        padrao: !saved,
        etapas: config.steps.map((s) => ({
          quando: s.when === "after_expiry" ? "apos_vencer_pix" : "apos_gerar_pix",
          esperarMinutos: s.delayMinutes,
          texto: s.text,
          midiaId: s.mediaId ?? null,
          temMidiaDoPainel: Boolean(s.mediaUrl),
          spoiler: s.spoiler,
          protegerConteudo: s.protegerConteudo,
          botoesPix: s.pixButtons,
          mostrarPlanos: s.showPlans,
          descontoPct: s.discountPct ?? null,
        })),
      };
    },
  }),

  tool({
    name: "salvar_recuperacao_pix",
    description:
      `Substitui a recuperação de PIX do bot (até ${MAX_ETAPAS} etapas). quando: apos_gerar_pix (cancelada se pagar ou o PIX vencer) ` +
      "ou apos_vencer_pix. Texto aceita {nome}, {plano} e {valor}. botoesPix = botões Já paguei/Copiar PIX (só antes de vencer). " +
      "mostrarPlanos + descontoPct = lista de planos com desconto. midiaId = mídia pronta da Biblioteca do bot; ela sai com spoiler e protegerConteudo, a não ser que venham false. " +
      "Vale para os próximos PIX gerados.",
    input: z.object({
      botId: id,
      ativo: z.boolean(),
      etapas: z
        .array(
          z.object({
            quando: z.enum(["apos_gerar_pix", "apos_vencer_pix"]),
            esperarMinutos: z.number().int().min(0).max(60 * 24 * 7),
            texto: z.string().max(3500).default(""),
            midiaId: z.string().nullable().optional(),
            spoiler: z.boolean().default(true).describe(DESC_SPOILER),
            protegerConteudo: z.boolean().default(true).describe(DESC_PROTEGER),
            botoesPix: z.boolean().default(false),
            mostrarPlanos: z.boolean().default(false),
            descontoPct: z.number().int().min(0).max(90).nullable().optional(),
          }),
        )
        .max(MAX_ETAPAS),
    }),
    annotations: { idempotentHint: true },
    run: async ({ botId, ativo, etapas }) => {
      const bot = await prisma.bot.findUnique({ where: { id: botId }, select: { id: true } });
      if (!bot) throw new Error("Bot não encontrado");
      const ids = etapas.map((e) => e.midiaId).filter((x): x is string => Boolean(x));
      if (ids.length) await resolveLibraryMedia(botId, ids);
      etapas.forEach((e, i) => {
        if (!e.texto.trim() && !e.midiaId && !e.mostrarPlanos) throw new Error(`Etapa ${i + 1}: precisa de texto, mídia ou planos`);
      });
      const config = recoveryConfigSchema.parse({
        enabled: ativo,
        steps: etapas.map((e, i) => ({
          id: `mcp${i + 1}`,
          when: e.quando === "apos_vencer_pix" ? "after_expiry" : "after_pix",
          delayMinutes: e.esperarMinutos,
          text: e.texto,
          mediaId: e.midiaId ?? null,
          mediaUrl: null,
          mediaType: null,
          spoiler: e.spoiler,
          protegerConteudo: e.protegerConteudo,
          pixButtons: e.botoesPix,
          showPlans: e.mostrarPlanos,
          discountPct: e.descontoPct ?? null,
        })),
      });
      const saved = await saveRecovery(botId, config);
      return { ok: true, botId, ativo: saved.config.enabled, etapas: saved.config.steps.length };
    },
  }),

  // ───────────── Entregas manuais ─────────────
  tool({
    name: "listar_pedidos_para_entrega",
    description:
      "Pedidos PAGOS que precisam de entrega manual (planos manuais, order bumps e bônus manuais): cliente, @, item, valor e se já foi entregue.",
    input: z.object({
      botId: z.string().optional(),
      planId: z.string().optional(),
      desde: z.string().optional().describe("ISO, ex.: 2026-12-01T00:00:00-03:00"),
      incluirEntregues: z.boolean().default(false),
      limite: z.number().int().min(1).max(500).default(100),
    }),
    annotations: { readOnlyHint: true },
    run: (input) => listOrdersForDelivery(input),
  }),

  tool({
    name: "marcar_entregue",
    description: "Marca um pedido pago como entregue (só registra no painel; não envia nada ao cliente).",
    input: z.object({ orderId: id }),
    annotations: { idempotentHint: true },
    run: ({ orderId }) => markOrderDelivered(orderId),
  }),

  // ───────────── RADAR (operações do mercado) ─────────────
  ...radarTools,
];
