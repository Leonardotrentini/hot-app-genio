import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createTelegramClient } from "@/lib/telegram";
import { clickPayload, fbcFromFbclid, novoClickId } from "@/lib/tracking";
import { linkX1 } from "@/lib/x1";

type Ctx = { params: Promise<{ slug: string }> };

const corta = (v: string | null | undefined, n = 500) => (v ? v.slice(0, n) : null);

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

  const clickId = novoClickId();
  try {
    await prisma.trackingClick.create({
      data: {
        id: clickId,
        linkId: link.id,
        slug: link.slug,
        fbclid,
        fbc,
        fbp: corta(q.get("fbp") || cookies._fbp),
        ip,
        userAgent: corta(req.headers.get("user-agent")),
        url: corta(q.get("lp") || req.headers.get("referer") || url.toString(), 1000),
        referer: corta(req.headers.get("referer"), 1000),
        utmSource: corta(q.get("utm_source"), 200),
        utmMedium: corta(q.get("utm_medium"), 200),
        utmCampaign: corta(q.get("utm_campaign"), 200),
        utmContent: corta(q.get("utm_content"), 200),
        utmTerm: corta(q.get("utm_term"), 200),
      },
    });
  } catch (err) {
    console.error("[go] clique", err instanceof Error ? err.message : err);
  }

  await prisma.smartLink.update({ where: { id: link.id }, data: { clicks: { increment: 1 } } }).catch(() => undefined);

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
    await prisma.smartLink.update({ where: { id: link.id }, data: { botStarts: { increment: 1 } } }).catch(() => undefined);
    return NextResponse.redirect(`https://t.me/${bot.username}?start=${clickPayload(clickId)}`);
  }

  return NextResponse.json({ error: "Nenhum bot vinculado a este link" }, { status: 404 });
}
