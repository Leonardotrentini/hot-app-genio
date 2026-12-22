/**
 * Rastreamento de conversões (Pixel + API de Conversões do Meta, e webhook opcional).
 *
 * Cinco conversões, disparadas pelo servidor no momento em que acontecem de fato:
 *   start        → a pessoa deu /start num bot (só a 1ª vez por bot, ou quando vem de um clique novo)
 *   entrou_grupo → entrou de fato num grupo/canal (update chat_member do Telegram)
 *   x1_conversa  → chamou a conta pessoal no x1 vindo de um link rastreado (ver x1.ts)
 *   pix_gerado   → PIX gerado (bot) ou marcado no painel (x1)
 *   compra       → PIX pago (bot) ou marcado no painel (x1)
 *
 * Qual pixel recebe: os pixels da modelo do bot + o pixel da operação (link /go) de onde a pessoa veio.
 * Casamento com o anúncio: fbclid/fbc/fbp/IP/user-agent gravados no clique do /go/<slug> e ligados ao
 * usuário do Telegram pelo payload do /start (c_<clique>), pelo convite exclusivo do grupo ou pelo código na mensagem do x1.
 *
 * Tudo "melhor esforço": erro aqui nunca derruba o fluxo do bot nem do pagamento.
 */
import { createHash, randomBytes } from "crypto";
import { isIP } from "net";
import { prisma } from "./prisma";
import { decrypt } from "./crypto";
import { idsDeTeste } from "./contas-teste";
import { pegarTrava, soltarTrava } from "./travas";

export type Conversao = "start" | "entrou_grupo" | "x1_conversa" | "pix_gerado" | "compra";

const GRAPH_VERSION = process.env.META_GRAPH_VERSION || "v24.0";
const CLICK_PREFIX = "c_";
const JANELA_CLIQUE_MS = 90 * 86400_000;

// ───────────────────────── Cliques ─────────────────────────

export function novoClickId() {
  // 12 chars base36 → cabe no /start (64) e no nome do convite (32)
  return BigInt(`0x${randomBytes(8).toString("hex")}`).toString(36).padStart(12, "0").slice(0, 12);
}

export function clickPayload(clickId: string) {
  return `${CLICK_PREFIX}${clickId}`;
}

export function clickIdFromPayload(payload: string | null | undefined) {
  if (!payload?.startsWith(CLICK_PREFIX)) return null;
  const id = payload.slice(CLICK_PREFIX.length);
  return /^[a-z0-9]{6,32}$/.test(id) ? id : null;
}

/** fbc no formato do Meta: fb.1.<ms>.<fbclid> */
export function fbcFromFbclid(fbclid: string, at = Date.now()) {
  return `fb.1.${at}.${fbclid}`;
}

/** IPv4 ou IPv6 como veio. Tira só o invólucro ("[…]:porta", "::ffff:" de IPv4) e recusa o que não é IP. */
export function limparIp(v: string | null | undefined) {
  const s = (v || "").trim();
  const ip = (/^\[([^\]]+)\](?::\d+)?$/.exec(s)?.[1] ?? /^([\d.]+):\d+$/.exec(s)?.[1] ?? s).replace(/^::ffff:(?=[\d.]+$)/i, "");
  return isIP(ip) ? ip : null;
}

/** Liga um clique a um usuário do Telegram (1ª vez). Devolve o clique só se ele for desta pessoa (link repassado não conta). */
export async function vincularClique(
  clickId: string,
  dados: { telegramUserId: string; botId?: string | null; channelId?: string | null },
) {
  try {
    await prisma.trackingClick.updateMany({
      where: { id: clickId, telegramUserId: null },
      data: {
        telegramUserId: dados.telegramUserId,
        botId: dados.botId ?? undefined,
        channelId: dados.channelId ?? undefined,
        linkedAt: new Date(),
      },
    });
    const click = await prisma.trackingClick.findUnique({ where: { id: clickId } });
    return click?.telegramUserId === dados.telegramUserId ? click : null;
  } catch (err) {
    console.error("[tracking] vincular clique", err instanceof Error ? err.message : err);
    return null;
  }
}

async function ultimoClique(telegramUserId: string) {
  return prisma.trackingClick.findFirst({
    where: { telegramUserId, createdAt: { gte: new Date(Date.now() - JANELA_CLIQUE_MS) } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Canal de entrega de plano ou cofre? A entrada neles vem depois da compra (ou é da equipe) e não conta como
 * "entrou no grupo". Compara pelo chatId porque o mesmo canal pode estar em mais de um bot.
 */
export async function canalFechado(chatId: string) {
  const canais = await prisma.channel.findMany({ where: { chatId }, select: { id: true } });
  const ids = canais.map((c) => c.id);
  const [planos, cofres] = await Promise.all([
    ids.length
      ? prisma.plan.count({ where: { OR: [{ channelId: { in: ids } }, ...ids.map((id) => ({ extraChannelIdsJson: { contains: id } }))] } })
      : 0,
    prisma.bot.count({ where: { vaultChatId: chatId } }),
  ]);
  return planos > 0 || cofres > 0;
}

// ───────────────────────── Disparo ─────────────────────────

export type ConversaoInput = {
  tipo: Conversao;
  botId: string;
  telegramUserId: string;
  channelId?: string | null;
  orderId?: string | null;
  valorCents?: number | null;
  planName?: string | null;
  planId?: string | null;
  /** Força o clique (ex.: o que acabou de chegar no /start) */
  clickId?: string | null;
  eventTime?: Date;
  /** Conversão do x1: conta que atendeu e nome da pessoa (ela não é lead do bot) */
  x1?: { accountId: string; conta: string; firstName?: string | null; lastName?: string | null };
};

const sha = (v: string) => createHash("sha256").update(v.trim().toLowerCase()).digest("hex");

function normNome(v: string | null | undefined) {
  if (!v) return null;
  const s = v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return s || null;
}

/** Nome de evento aceito pelo Meta: letras, números e _, até 40. */
export function montarNomeEvento(tpl: string, vars: { bot?: string | null; canal?: string | null; modelo?: string | null; conta?: string | null }) {
  const limpa = (v: string | null | undefined) =>
    (v || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
  const nome = tpl
    .replace(/\{bot\}/g, limpa(vars.bot))
    .replace(/\{canal\}/g, limpa(vars.canal))
    .replace(/\{modelo\}/g, limpa(vars.modelo))
    .replace(/\{conta\}/g, limpa(vars.conta))
    .replace(/[^A-Za-z0-9_]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return nome || "Evento";
}

function eventId(i: ConversaoInput) {
  switch (i.tipo) {
    case "pix_gerado":
      return `pix_${i.orderId}`;
    case "compra":
      return `compra_${i.orderId}`;
    case "start":
      return `start_${i.botId}_${i.telegramUserId}_${i.clickId || "org"}`;
    case "entrou_grupo":
      return `join_${i.channelId}_${i.telegramUserId}`;
    case "x1_conversa":
      return `x1_${i.x1?.accountId}_${i.clickId}`;
  }
}

function templateDe(p: { evStart: string; evEntrou: string; evX1: string; evPix: string; evCompra: string }, tipo: Conversao) {
  const tpl: Record<Conversao, string> = {
    start: p.evStart,
    entrou_grupo: p.evEntrou,
    x1_conversa: p.evX1,
    pix_gerado: p.evPix,
    compra: p.evCompra,
  };
  return tpl[tipo];
}

async function gravarLog(data: Parameters<typeof prisma.trackingLog.create>[0]["data"]) {
  try {
    await prisma.trackingLog.create({ data });
  } catch (err) {
    console.error("[tracking] log", err instanceof Error ? err.message : err);
  }
}

/** O Meta aceita eventos de até 7 dias; depois disso não há o que repetir. */
const JANELA_REPETIDO_MS = 7 * 86400_000;

/** O Telegram repete o mesmo aviso quando algo falha: cada conversão vai uma vez só para cada pixel. */
async function jaEnviado(pixelRowId: string, evId: string) {
  try {
    const log = await prisma.trackingLog.findFirst({
      where: { pixelRowId, eventId: evId, destino: "capi", ok: true, createdAt: { gte: new Date(Date.now() - JANELA_REPETIDO_MS) } },
      select: { id: true },
    });
    return Boolean(log);
  } catch {
    return false; // na dúvida envia: o Meta também descarta parte dos repetidos
  }
}

/** O mesmo lead gerando vários PIX no mesmo bot conta como um InitiateCheckout por dia. */
const JANELA_PIX_MS = 24 * 3600_000;

/** Já saiu um PIX deste lead neste bot, para este pixel, nas últimas 24 h? */
async function pixRecente(pixelRowId: string, botId: string, telegramUserId: string) {
  try {
    const log = await prisma.trackingLog.findFirst({
      where: { pixelRowId, botId, telegramUserId, evento: "pix_gerado", destino: "capi", ok: true, createdAt: { gt: new Date(Date.now() - JANELA_PIX_MS) } },
      select: { id: true },
    });
    return Boolean(log);
  } catch {
    return false; // na dúvida envia
  }
}

/** Destino do registro de um evento que não saiu: fica fora das contas de envio, que olham só "capi". */
export const IGNORADO = "ignorado";

/** Envia ao Meta; queda de rede ou erro do lado deles ganha uma segunda tentativa. */
async function enviarCapi(p: { pixelId: string; tokenEnc: string; testEventCode: string | null }, evento: object) {
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(p.pixelId)}/events?access_token=${encodeURIComponent(decrypt(p.tokenEnc))}`;
  const body = JSON.stringify({ data: [evento], ...(p.testEventCode ? { test_event_code: p.testEventCode } : {}) });
  for (let tentativa = 1; ; tentativa++) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(5000) });
      if ((res.status >= 500 || res.status === 429) && tentativa < 2) continue;
      return { ok: res.ok, httpStatus: res.status, resposta: (await res.text().catch(() => "")).slice(0, 1000) };
    } catch (err) {
      if (tentativa < 2) continue;
      return { ok: false, resposta: err instanceof Error ? err.message : String(err) };
    }
  }
}

/** Dispara a conversão para todos os pixels que se aplicam. Nunca lança erro. */
export async function dispararConversao(input: ConversaoInput) {
  try {
    const bot = await prisma.bot.findUnique({
      where: { id: input.botId },
      select: { name: true, username: true, modeloId: true, modelo: { select: { nome: true } } },
    });
    if (!bot) return;

    const achado = input.clickId
      ? await prisma.trackingClick.findUnique({ where: { id: input.clickId } })
      : await ultimoClique(input.telegramUserId);
    // clique de outra pessoa não empresta IP, navegador nem anúncio para este lead
    const click = achado?.telegramUserId === input.telegramUserId ? achado : null;
    const ip = limparIp(click?.ip);
    const teste = idsDeTeste().includes(input.telegramUserId);
    const link = click?.linkId
      ? await prisma.smartLink.findUnique({ where: { id: click.linkId }, select: { trackingPixelId: true, name: true } })
      : null;

    const or: { modeloId?: string; id?: string }[] = [];
    if (bot.modeloId) or.push({ modeloId: bot.modeloId });
    if (link?.trackingPixelId) or.push({ id: link.trackingPixelId });
    if (!or.length) return;
    const pixels = await prisma.trackingPixel.findMany({ where: { ativo: true, OR: or } });
    if (!pixels.length) return;

    const planName =
      input.planName ??
      (input.planId ? (await prisma.plan.findUnique({ where: { id: input.planId }, select: { name: true } }))?.name : null) ??
      null;
    const [lead, channel] = await Promise.all([
      prisma.lead.findFirst({
        where: { botId: input.botId, telegramUserId: input.telegramUserId },
        select: { firstName: true, lastName: true },
      }),
      input.channelId
        ? prisma.channel.findUnique({ where: { id: input.channelId }, select: { title: true } })
        : Promise.resolve(null),
    ]);

    const eventTime = Math.floor((input.eventTime ?? new Date()).getTime() / 1000);
    const evId = eventId(input);
    const fn = normNome(input.x1?.firstName ?? lead?.firstName);
    const ln = normNome(input.x1?.lastName ?? lead?.lastName);
    const fbc = click?.fbc || (click?.fbclid ? fbcFromFbclid(click.fbclid, click.createdAt.getTime()) : null);

    const userData: Record<string, unknown> = {
      // conversa de x1 registrada pelo código não tem o id do Telegram
      ...(/^\d+$/.test(input.telegramUserId) ? { external_id: [sha(input.telegramUserId)] } : {}),
      country: [sha("br")],
      ...(fn ? { fn: [sha(fn)] } : {}),
      ...(ln ? { ln: [sha(ln)] } : {}),
      ...(fbc ? { fbc } : {}),
      ...(click?.fbp ? { fbp: click.fbp } : {}),
      ...(ip ? { client_ip_address: ip } : {}),
      ...(click?.userAgent ? { client_user_agent: click.userAgent } : {}),
    };

    const valor = input.valorCents != null ? input.valorCents / 100 : null;
    const customData: Record<string, unknown> = {
      bot_name: bot.name,
      ...(bot.username ? { bot_username: bot.username } : {}),
      ...(bot.modelo?.nome ? { modelo: bot.modelo.nome } : {}),
      ...(channel?.title ? { canal: channel.title } : {}),
      ...(input.x1 ? { atendimento: "x1", conta: input.x1.conta } : {}),
      ...(planName ? { content_name: planName } : {}),
      ...(input.orderId ? { order_id: input.orderId } : {}),
      ...(valor != null ? { value: valor, currency: "BRL" } : {}),
      ...(link?.name ? { operacao: link.name } : {}),
      ...(click?.utmSource ? { utm_source: click.utmSource } : {}),
      ...(click?.utmMedium ? { utm_medium: click.utmMedium } : {}),
      ...(click?.utmCampaign ? { utm_campaign: click.utmCampaign } : {}),
      ...(click?.utmContent ? { utm_content: click.utmContent } : {}),
      ...(click?.utmTerm ? { utm_term: click.utmTerm } : {}),
    };

    const temNavegador = Boolean(click?.userAgent);
    const appUrl = process.env.APP_URL || "";

    await Promise.allSettled(
      pixels.map(async (p) => {
        const trava = `conv:${p.id}:${evId}`;
        if (!(await pegarTrava(trava, 60_000))) return;
        if (await jaEnviado(p.id, evId)) return;
        const eventName = montarNomeEvento(templateDe(p, input.tipo), {
          bot: bot.name,
          canal: channel?.title,
          modelo: bot.modelo?.nome,
          conta: input.x1?.conta,
        });
        const base = {
          pixelRowId: p.id,
          evento: input.tipo,
          eventName,
          eventId: evId,
          botId: input.botId,
          telegramUserId: input.telegramUserId,
          clickId: click?.id ?? null,
          valorCents: input.valorCents ?? null,
        };
        const ignorar = (motivo: "teste" | "repetido") => gravarLog({ ...base, destino: IGNORADO, ok: false, resposta: `ignorado: ${motivo}` });

        if (teste) return ignorar("teste");
        // dois PIX quase juntos: a trava cobre o intervalo até o primeiro ficar gravado
        const travaPix = input.tipo === "pix_gerado" ? `pix24:${p.id}:${input.botId}:${input.telegramUserId}` : null;
        if (travaPix && ((await pixRecente(p.id, input.botId, input.telegramUserId)) || !(await pegarTrava(travaPix, 60_000)))) return ignorar("repetido");

        const evento = {
          event_name: eventName,
          event_time: eventTime,
          event_id: evId,
          action_source: temNavegador ? "website" : "system_generated",
          ...(temNavegador ? { event_source_url: click?.url || appUrl || undefined } : {}),
          user_data: userData,
          custom_data: customData,
        };

        // API de Conversões
        const r = await enviarCapi(p, evento);
        await gravarLog({ ...base, destino: "capi", ...r });
        if (!r.ok) await Promise.all([soltarTrava(trava), travaPix && soltarTrava(travaPix)]);

        // Webhook extra
        if (p.webhookUrl) {
          try {
            const { assertSafeExternalUrl } = await import("./security");
            const res = await fetch(assertSafeExternalUrl(p.webhookUrl), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                event: input.tipo,
                event_name: eventName,
                event_id: evId,
                event_time: eventTime,
                pixel_id: p.pixelId,
                telegram_user_id: input.telegramUserId,
                bot: { id: input.botId, name: bot.name, username: bot.username },
                modelo: bot.modelo?.nome ?? null,
                canal: channel?.title ?? null,
                x1_conta: input.x1?.conta ?? null,
                order_id: input.orderId ?? null,
                value: valor,
                currency: valor != null ? "BRL" : null,
                plano: planName,
                click: click
                  ? {
                      id: click.id,
                      slug: click.slug,
                      fbclid: click.fbclid,
                      fbc,
                      fbp: click.fbp,
                      ip: click.ip,
                      user_agent: click.userAgent,
                      url: click.url,
                      utm_source: click.utmSource,
                      utm_medium: click.utmMedium,
                      utm_campaign: click.utmCampaign,
                      utm_content: click.utmContent,
                      utm_term: click.utmTerm,
                    }
                  : null,
              }),
              signal: AbortSignal.timeout(5000),
            });
            await gravarLog({ ...base, destino: "webhook", ok: res.ok, httpStatus: res.status });
          } catch (err) {
            await gravarLog({ ...base, destino: "webhook", ok: false, resposta: err instanceof Error ? err.message : String(err) });
          }
        }
      }),
    );
  } catch (err) {
    console.error("[tracking]", input.tipo, err instanceof Error ? err.message : err);
  }
}

/** Envia um evento de teste para o pixel (aparece em "Testar eventos" do Gerenciador se houver test_event_code). */
export async function testarPixel(id: string) {
  const p = await prisma.trackingPixel.findUnique({ where: { id } });
  if (!p) throw new Error("Pixel não encontrado");
  const evento = {
    event_name: "TesteHotOps",
    event_time: Math.floor(Date.now() / 1000),
    event_id: `teste_${Date.now()}`,
    action_source: "system_generated",
    user_data: { external_id: [sha("teste")], country: [sha("br")] },
    custom_data: { origem: "painel" },
  };
  const res = await fetch(
    `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(p.pixelId)}/events?access_token=${encodeURIComponent(decrypt(p.tokenEnc))}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [evento], ...(p.testEventCode ? { test_event_code: p.testEventCode } : {}) }),
      signal: AbortSignal.timeout(8000),
    },
  );
  const resposta = await res.text().catch(() => "");
  await gravarLog({
    pixelRowId: p.id,
    destino: "capi",
    evento: "teste",
    eventName: evento.event_name,
    eventId: evento.event_id,
    ok: res.ok,
    httpStatus: res.status,
    resposta: resposta.slice(0, 1000),
  });
  return { ok: res.ok, status: res.status, resposta };
}
