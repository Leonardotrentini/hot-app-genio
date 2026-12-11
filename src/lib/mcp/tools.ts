/**
 * Ferramentas MCP do HOT Ops. Cada uma chama a MESMA rota de API que o painel usa,
 * então validações e regras de negócio ficam num lugar só.
 */
import { z } from "zod";
import { tool, type McpTool } from "./protocol";
import { hiddenBotLinkHtml } from "@/lib/tg-html";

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
    const err =
      data && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(err);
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
    description: "Lista os bots do Telegram (id, @username, nome, ativo/pausado, nº de canais e membros).",
    input: z.object({}),
    annotations: { readOnlyHint: true },
    run: async () =>
      asList(await call(botsRoute.GET as Handler)).map((b) => ({
        id: b.id,
        username: b.username ? `@${b.username}` : null,
        nome: b.name,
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
    run: ({ botId }) => call(botRoute.GET as Handler, { params: { id: botId } }),
  }),

  tool({
    name: "listar_canais",
    description:
      "Lista os canais vinculados (id, título, Chat ID, bot dono, link de convite, nº de membros). Use o id do canal nas outras ferramentas.",
    input: z.object({}),
    annotations: { readOnlyHint: true },
    run: async () =>
      asList(await call(channelsRoute.GET as Handler)).map((c) => {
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
    description: "Fila de posts de canal (agendados, enviados, com falha).",
    input: z.object({ limite: z.number().int().min(1).max(100).default(20) }),
    annotations: { readOnlyHint: true },
    run: async ({ limite }) =>
      asList(await call(channelPostsRoute.GET as Handler))
        .slice(0, limite)
        .map((p) => ({
          id: p.id,
          canal: ((p.channel || {}) as Row).title,
          status: p.status,
          agendadoPara: p.scheduledAt,
          enviadoEm: p.sentAt,
          midia: p.mediaType,
          texto: String(p.message || "").slice(0, 200),
          erro: p.error || p.lastError || null,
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
      "Publica agora ou agenda um ou mais posts num canal (texto em HTML do Telegram + foto/vídeo opcional por URL). " +
      "Horários em ISO 8601 com fuso, ex.: 2026-12-12T20:00 (sem fuso = horário de Brasília). O envio agendado sai em até 5 min do horário. " +
      "ATENÇÃO: com enviarAgora=true o post vai na hora para os inscritos do canal.",
    input: z.object({
      channelId: id.describe("id do canal (de listar_canais)"),
      posts: z
        .array(
          z.object({
            texto: z.string().default(""),
            midiaUrl: z.string().url().optional(),
            tipoMidia: z.enum(["photo", "video", "document"]).optional(),
            agendarPara: z.string().optional().describe("ISO 8601 com fuso; omita se enviarAgora"),
            enviarAgora: z.boolean().default(false),
          }),
        )
        .min(1)
        .max(40),
    }),
    annotations: { destructiveHint: false, openWorldHint: true, title: "Postar/agendar no canal" },
    run: async ({ channelId, posts }) => {
      const channels = asList(await call(channelsRoute.GET as Handler));
      const ch = channels.find((c) => c.id === channelId);
      if (!ch) throw new Error("Canal não encontrado — use listar_canais");
      for (const p of posts) {
        if (!p.enviarAgora && !p.agendarPara) throw new Error("Cada post precisa de agendarPara ou enviarAgora");
        if (!p.texto && !p.midiaUrl) throw new Error("Cada post precisa de texto ou mídia");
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
            scheduledAt: p.enviarAgora ? null : p.agendarPara,
            sendNow: p.enviarAgora,
          })),
        },
      });
    },
  }),

  // ───────────── Bots ─────────────
  tool({
    name: "atualizar_bot",
    description:
      "Altera um bot: mensagem do /start, ativar/pausar (isActive) e texto do botão de planos. Pausar desliga as vendas desse bot.",
    input: z.object({
      botId: id,
      mensagemStart: z.string().optional(),
      ativo: z.boolean().optional(),
      textoBotaoPlanos: z.string().optional(),
    }),
    annotations: { destructiveHint: false, idempotentHint: true },
    run: ({ botId, mensagemStart, ativo, textoBotaoPlanos }) =>
      call(botRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: botId },
        body: {
          ...(mensagemStart !== undefined ? { startMessage: mensagemStart } : {}),
          ...(ativo !== undefined ? { isActive: ativo, ...(ativo ? { registerWebhook: true } : {}) } : {}),
          ...(textoBotaoPlanos !== undefined ? { ctaText: textoBotaoPlanos } : {}),
        },
      }),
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
      "Cria um plano (produto). O canal de entrega precisa ser do MESMO bot que vende (regra da ferramenta). Preço em centavos.",
    input: z.object({
      botId: id,
      nome: z.string().min(1),
      precoCentavos: z.number().int().nonnegative(),
      duracaoDias: z.number().int().positive().default(30),
      channelId: z.string().optional().describe("Canal liberado após o pagamento"),
      ativo: z.boolean().default(true),
    }),
    run: ({ botId, nome, precoCentavos, duracaoDias, channelId, ativo }) =>
      call(plansRoute.POST as Handler, {
        method: "POST",
        body: {
          botId,
          name: nome,
          priceCents: precoCentavos,
          durationDays: duracaoDias,
          channelId: channelId ?? null,
          deliveryType: "channel",
          accessMethod: "invite_link",
          isActive: ativo,
        },
      }),
  }),

  tool({
    name: "atualizar_plano",
    description:
      "Altera um plano: nome, preço (centavos), duração, ativo, bot que vende e canal de entrega (bot e canal precisam combinar).",
    input: z.object({
      planId: id,
      nome: z.string().optional(),
      precoCentavos: z.number().int().nonnegative().optional(),
      duracaoDias: z.number().int().positive().optional(),
      ativo: z.boolean().optional(),
      botId: z.string().optional(),
      channelId: z.string().nullable().optional(),
    }),
    annotations: { idempotentHint: true },
    run: ({ planId, nome, precoCentavos, duracaoDias, ativo, botId, channelId }) =>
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
      ativo: z.boolean().default(true),
    }),
    run: ({ botId, tipo, nome, mensagem, precoCentavos, descontoPct, planIds, ativo }) =>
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
          isActive: ativo,
        },
      }),
  }),

  tool({
    name: "atualizar_oferta",
    description: "Altera uma oferta (nome, mensagem, preço, desconto, ativo, bot).",
    input: z.object({
      offerId: id,
      nome: z.string().optional(),
      mensagem: z.string().optional(),
      precoCentavos: z.number().int().nullable().optional(),
      descontoPct: z.number().int().nullable().optional(),
      ativo: z.boolean().optional(),
      botId: z.string().optional(),
    }),
    annotations: { idempotentHint: true },
    run: ({ offerId, nome, mensagem, precoCentavos, descontoPct, ativo, botId }) =>
      call(offerRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: offerId },
        body: {
          ...(nome !== undefined ? { name: nome } : {}),
          ...(mensagem !== undefined ? { message: mensagem } : {}),
          ...(precoCentavos !== undefined ? { priceCents: precoCentavos } : {}),
          ...(descontoPct !== undefined ? { discountPct: descontoPct } : {}),
          ...(ativo !== undefined ? { isActive: ativo } : {}),
          ...(botId !== undefined ? { botId } : {}),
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
    input: z.object({ orderId: id }),
    annotations: { destructiveHint: true, openWorldHint: true },
    run: ({ orderId }) =>
      call(ordersRoute.PATCH as Handler, { method: "PATCH", body: { action: "mark_paid", id: orderId } }),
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
    }),
    annotations: { openWorldHint: true },
    run: async ({ channelId, telegramUserId, telegramUsername, planId, duracaoDias, enviarConvite }) => {
      const ch = asList(await call(channelsRoute.GET as Handler)).find((c) => c.id === channelId);
      if (!ch) throw new Error("Canal não encontrado — use listar_canais");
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
    description: "Altera título interno, link de convite ou Chat ID de um canal no painel.",
    input: z.object({
      channelId: id,
      titulo: z.string().optional(),
      linkConvite: z.string().optional(),
    }),
    annotations: { idempotentHint: true },
    run: ({ channelId, titulo, linkConvite }) =>
      call(channelRoute.PATCH as Handler, {
        method: "PATCH",
        params: { id: channelId },
        body: {
          ...(titulo !== undefined ? { title: titulo } : {}),
          ...(linkConvite !== undefined ? { inviteLink: linkConvite } : {}),
        },
      }),
  }),
];
