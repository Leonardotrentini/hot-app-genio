import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createTelegramClient } from "@/lib/telegram";
import { clickPayload, fbcFromFbclid, novoClickId } from "@/lib/tracking";
import { linkX1 } from "@/lib/x1";

type Ctx = { params: Promise<{ slug: string }> };

const corta = (v: string | null | undefined, n = 500) => (v ? v.slice(0, n) : null);

/** UTM que chegou codificada duas vezes ("LEAD+-+X1", "%E2%80%94") volta ao texto normal. */
function utm(v: string | null) {
  if (!v) return null;
  let t = v.includes(" ") ? v : v.replace(/\+/g, " ");
  try {
    if (/%[0-9A-F]{2}/i.test(t)) t = decodeURIComponent(t);
  } catch {
    // "%" solto no nome da campanha
  }
  return corta(t.trim(), 200);
}

/** Toque duplo no botão: o segundo, logo em seguida, é a mesma pessoa e reaproveita o clique. */
const TOQUE_DUPLO_MS = 15_000;

/**
 * Link rastreado /go/<slug>. Grava o clique (fbclid, _fbp/_fbc, IP, user-agent, UTMs, URL da LP)
 * e manda para:
 *  - bot:   t.me/<bot>?start=c_<clique>  → o /start liga o clique ao usuário
 *  - grupo: convite exclusivo "c_<clique>" (vale 24h) → a entrada no grupo liga o clique ao usuário
 *  - x1:    t.me/<conta>?text=…c_<clique> → a 1ª mensagem liga o clique ao usuário
 * Parâmetros aceitos (a LP repassa com o script do painel): fbclid, fbp, fbc, utm_*, lp (URL da LP).
 */
export async function GET(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const link = await prisma.smartLink.findUnique({ where: { slug } });
  if (!link || !link.isActive) {
    return NextResponse.redirect(new URL("/", process.env.APP_URL || "http://localhost:3000"));
  }

  const url = new URL(req.url);
  const q = url.searchParams;
  const cookies = Object.fromEntries(
    (req.headers.get("cookie") || "")
      .split(";")
      .map((c) => c.trim().split("="))
      .filter((p) => p.length >= 2)
      .map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]),
  );
  const fbclid = corta(q.get("fbclid"));
  const fbc = corta(q.get("fbc") || cookies._fbc) || (fbclid ? fbcFromFbclid(fbclid) : null);
  const ip = corta(
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || req.headers.get("x-real-ip"),
    64,
  );

  const fbp = corta(q.get("fbp") || cookies._fbp);
  const userAgent = corta(req.headers.get("user-agent"));
  // só com fbclid ou fbp: IP e aparelho iguais podem ser de pessoas diferentes na mesma operadora
  let mesmo: { id: string } | null = null;
  try {
    if (fbclid || fbp)
      mesmo = await prisma.trackingClick.findFirst({
        where: { linkId: link.id, ip, userAgent, ...(fbclid ? { fbclid } : { fbp }), createdAt: { gte: new Date(Date.now() - TOQUE_DUPLO_MS) } },
        orderBy: { createdAt: "desc" },
        select: { id: true },
      });
  } catch (err) {
    console.error("[go] toque duplo", err instanceof Error ? err.message : err);
  }

  const clickId = mesmo?.id ?? novoClickId();
  if (!mesmo) try {
    await prisma.trackingClick.create({
      data: {
        id: clickId,
        linkId: link.id,
        slug: link.slug,
        fbclid,
        fbc,
        fbp,
        ip,
        userAgent,
        url: corta(q.get("lp") || req.headers.get("referer") || url.toString(), 1000),
        referer: corta(req.headers.get("referer"), 1000),
        utmSource: utm(q.get("utm_source")),
        utmMedium: utm(q.get("utm_medium")),
        utmCampaign: utm(q.get("utm_campaign")),
        utmContent: utm(q.get("utm_content")),
        utmTerm: utm(q.get("utm_term")),
      },
    });
  } catch (err) {
    console.error("[go] clique", err instanceof Error ? err.message : err);
  }

  if (!mesmo) await prisma.smartLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } }).catch(() => undefined);

  // Destino x1: conversa privada com a mensagem pronta
  if (link.x1AccountId) {
    const conta = await prisma.x1Account.findUnique({ where: { id: link.x1AccountId } });
    if (!conta) return NextResponse.json({ error: "Conta de x1 indisponível" }, { status: 404 });
    return NextResponse.redirect(linkX1(conta, clickId));
  }

  // Destino grupo/canal: convite exclusivo por clique
  if (link.channelId) {
    const channel = await prisma.channel.findUnique({
      where: { id: link.channelId },
      include: { bot: { select: { tokenEnc: true } } },
    });
    if (channel) {
      try {
        const tg = createTelegramClient(channel.bot.tokenEnc);
        const invite = await tg.api.createChatInviteLink(channel.chatId, {
          name: clickPayload(clickId),
          expire_date: Math.floor(Date.now() / 1000) + 86400,
        });
        await prisma.trackingClick.update({ where: { id: clickId }, data: { channelId: channel.id, botId: channel.botId } }).catch(() => undefined);
        return NextResponse.redirect(invite.invite_link);
      } catch (err) {
        console.error("[go] convite", err instanceof Error ? err.message : err);
        if (channel.inviteLink) return NextResponse.redirect(channel.inviteLink);
      }
    }
    return NextResponse.json({ error: "Grupo indisponível" }, { status: 404 });
  }

  let botIds: string[] = [];
  try {
    botIds = JSON.parse(link.botIdsJson || "[]");
  } catch {
    botIds = [];
  }
  if (link.botId) botIds = [link.botId, ...botIds];

  const bot = botIds.length
    ? await prisma.bot.findFirst({ where: { id: { in: botIds }, isActive: true } })
    : null;

  if (bot?.username) {
    if (!mesmo) await prisma.smartLink.update({ where: { id: link.id }, data: { botStarts: { increment: 1 } } }).catch(() => undefined);
    return NextResponse.redirect(`https://t.me/${bot.username}?start=${clickPayload(clickId)}`);
  }

  return NextResponse.json({ error: "Nenhum bot vinculado a este link" }, { status: 404 });
}
