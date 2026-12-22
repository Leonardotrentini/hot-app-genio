/** Números da tela de Rastreamento: contam pessoas e pedidos, não envios (o mesmo evento pode sair mais de uma vez). */
import { prisma } from "./prisma";

export type ResumoEvento = { evento: string; ok: number; falhou: number };
export type LinhaAnuncio = { campanha: string; anuncio: string; pessoas: number; starts: number; pix: number; compras: number; receita: number };
export type SaudePixel = { pixelRowId: string; ok: boolean; resposta: string | null; createdAt: Date };

/** `falhou` = nunca chegou ao Meta (se uma nova tentativa deu certo, não conta). */
export function resumoEventos(desde: Date) {
  return prisma.$queryRaw<ResumoEvento[]>`
    WITH e AS (
      SELECT "evento", CASE WHEN "evento" IN ('pix_gerado', 'compra') THEN "eventId" ELSE "telegramUserId" END AS quem, bool_or("ok") AS ok
      FROM "tracking_logs" WHERE "destino" = 'capi' AND "evento" <> 'teste' AND "createdAt" >= ${desde}
      GROUP BY 1, 2)
    SELECT "evento", count(*) FILTER (WHERE ok)::int AS ok, count(*) FILTER (WHERE NOT ok)::int AS falhou FROM e GROUP BY 1`;
}

export async function resumoCliques(desde: Date) {
  const [r] = await prisma.$queryRaw<{ cliques: number; pessoas: number; ligadas: number }[]>`
    SELECT count(*)::int AS cliques,
      count(DISTINCT coalesce("fbp", "ip" || '|' || "userAgent", "id"))::int AS pessoas,
      count(DISTINCT "telegramUserId")::int AS ligadas
    FROM "tracking_clicks" WHERE "createdAt" >= ${desde}`;
  return r ?? { cliques: 0, pessoas: 0, ligadas: 0 };
}

/** Conta também o PIX repetido, que não vai ao Meta: aqui o número é de pedidos. Do clique à compra, por campanha e anúncio (UTMs do clique que trouxe a pessoa). */
export function resumoPorAnuncio(desde: Date) {
  return prisma.$queryRaw<LinhaAnuncio[]>`
    WITH conv AS (
      SELECT DISTINCT ON ("eventId") "eventId", "clickId", "evento", coalesce("valorCents", 0) AS valor
      FROM "tracking_logs" WHERE ("destino" = 'capi' OR "resposta" = 'ignorado: repetido') AND "evento" IN ('pix_gerado', 'compra') AND "createdAt" >= ${desde} AND "clickId" IS NOT NULL),
    por_clique AS (
      SELECT "clickId", count(*) FILTER (WHERE "evento" = 'pix_gerado') AS pix, count(*) FILTER (WHERE "evento" = 'compra') AS compras,
        coalesce(sum(valor) FILTER (WHERE "evento" = 'compra'), 0) AS receita
      FROM conv GROUP BY 1)
    SELECT coalesce(c."utmCampaign", CASE WHEN c."utmSource" IN ('ig', 'instagram') THEN 'Instagram (link do perfil)' ELSE 'Sem identificação' END) AS campanha,
      CASE WHEN c."utmCampaign" IS NULL THEN '' ELSE coalesce(c."utmContent", '') END AS anuncio,
      count(DISTINCT coalesce(c."fbp", c."ip" || '|' || c."userAgent", c."id"))::int AS pessoas,
      count(DISTINCT c."telegramUserId")::int AS starts,
      coalesce(sum(p.pix), 0)::int AS pix, coalesce(sum(p.compras), 0)::int AS compras, coalesce(sum(p.receita), 0)::int AS receita
    FROM "tracking_clicks" c LEFT JOIN por_clique p ON p."clickId" = c."id"
    WHERE c."createdAt" >= ${desde} OR p."clickId" IS NOT NULL
    GROUP BY 1, 2 ORDER BY compras DESC, pix DESC, starts DESC, pessoas DESC LIMIT 30`;
}

/** Último envio de cada pixel: mostra na hora se o token parou de funcionar. */
export function saudePixels() {
  return prisma.$queryRaw<SaudePixel[]>`
    SELECT DISTINCT ON ("pixelRowId") "pixelRowId", "ok", "resposta", "createdAt"
    FROM "tracking_logs" WHERE "destino" = 'capi' AND "pixelRowId" IS NOT NULL ORDER BY "pixelRowId", "createdAt" DESC`;
}
