/**
 * Reconstrói o histórico da tabela "events" a partir do que já existe no banco (Fase 0).
 *
 *   npm run events:backfill            → só mostra quantos eventos seriam criados (não grava)
 *   npm run events:backfill -- --aplicar
 *
 * O que dá para reconstruir: start (Lead.createdAt), flow_enviado (FollowUp flow_v2 enviados),
 * pix_gerado / pix_pago / pix_expirado (Order), post_enviado (ChannelPost enviados).
 * O que NÃO dá: origem dos leads antigos, cliques, reações, entradas/saídas de canal, bloqueios.
 *
 * Seguro para rodar de novo: apaga os eventos de backfill anteriores e só cria eventos ANTERIORES
 * ao primeiro evento gravado ao vivo (assim não duplica o que o sistema já registrou sozinho).
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient(process.env.DATABASE_URL ? undefined : { datasourceUrl: process.env.DIRECT_URL });
const APLICAR = process.argv.includes("--aplicar");
const META = JSON.stringify({ backfill: true });

type Row = {
  tipo: string;
  botId: string | null;
  channelId?: string | null;
  telegramUserId?: string | null;
  stepId?: string | null;
  postId?: string | null;
  orderId?: string | null;
  valorCents?: number | null;
  origem?: string | null;
  metaJson: string;
  createdAt: Date;
};

function parse<T>(s: string | null | undefined, fb: T): T {
  try {
    return s ? (JSON.parse(s) as T) : fb;
  } catch {
    return fb;
  }
}

async function main() {
  const primeiroAoVivo = await prisma.event.findFirst({
    // metaJson null também é evento ao vivo (NOT LIKE com null não casa no SQL)
    where: { OR: [{ metaJson: null }, { NOT: { metaJson: { contains: '"backfill":true' } } }] },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  const corte = primeiroAoVivo?.createdAt ?? new Date();
  const antes = { lt: corte };
  console.log(`Corte: eventos anteriores a ${corte.toISOString()}`);

  const rows: Row[] = [];

  const leads = await prisma.lead.findMany({
    where: { createdAt: antes },
    select: { botId: true, telegramUserId: true, source: true, createdAt: true },
  });
  for (const l of leads)
    rows.push({ tipo: "start", botId: l.botId, telegramUserId: l.telegramUserId, origem: l.source, metaJson: META, createdAt: l.createdAt });

  const flows = await prisma.followUp.findMany({
    where: { type: "flow_v2", status: "sent", updatedAt: antes },
    select: { botId: true, telegramUserId: true, payloadJson: true, updatedAt: true },
  });
  for (const f of flows) {
    const p = parse<{ stepId?: string; gatilho?: string; teste?: boolean }>(f.payloadJson, {});
    if (!p.stepId || p.teste) continue;
    rows.push({
      tipo: "flow_enviado",
      botId: f.botId,
      telegramUserId: f.telegramUserId,
      stepId: p.stepId,
      metaJson: JSON.stringify({ backfill: true, gatilho: p.gatilho }),
      createdAt: f.updatedAt,
    });
  }

  const orders = await prisma.order.findMany({
    where: { createdAt: antes },
    select: { id: true, botId: true, telegramUserId: true, amountCents: true, type: true, planId: true, status: true, createdAt: true, paidAt: true, updatedAt: true },
  });
  for (const o of orders) {
    const base = { botId: o.botId, telegramUserId: o.telegramUserId, orderId: o.id, valorCents: o.amountCents };
    rows.push({ ...base, tipo: "pix_gerado", metaJson: JSON.stringify({ backfill: true, tipoPedido: o.type, planId: o.planId }), createdAt: o.createdAt });
    if (o.status === "paid" && o.paidAt && o.paidAt < corte) {
      rows.push({
        ...base,
        tipo: "pix_pago",
        metaJson: JSON.stringify({
          backfill: true,
          tipoPedido: o.type,
          planId: o.planId,
          minutosAtePagar: Math.max(0, Math.round((o.paidAt.getTime() - o.createdAt.getTime()) / 60000)),
        }),
        createdAt: o.paidAt,
      });
    }
    if (o.status === "expired" && o.updatedAt < corte) rows.push({ ...base, tipo: "pix_expirado", metaJson: META, createdAt: o.updatedAt });
  }

  const posts = await prisma.channelPost.findMany({
    where: { status: "sent", sentAt: antes },
    select: { id: true, botId: true, channelId: true, mediaIdsJson: true, mediaType: true, message: true, telegramMessageIdsJson: true, sentAt: true },
  });
  for (const p of posts) {
    const midias = parse<string[]>(p.mediaIdsJson, []);
    rows.push({
      tipo: "post_enviado",
      botId: p.botId,
      channelId: p.channelId,
      postId: p.id,
      metaJson: JSON.stringify({
        backfill: true,
        midias,
        mediaType: midias.length > 1 ? "album" : p.mediaType,
        mensagens: parse<unknown[]>(p.telegramMessageIdsJson, []).length,
        caracteres: (p.message || "").length,
        temLink: /t\.me\//.test(p.message || ""),
      }),
      createdAt: p.sentAt!,
    });
  }

  const porTipo = rows.reduce<Record<string, number>>((acc, r) => ((acc[r.tipo] = (acc[r.tipo] || 0) + 1), acc), {});
  console.table(porTipo);
  console.log(`Total: ${rows.length} eventos`);

  if (!APLICAR) {
    console.log("Nada gravado. Rode com --aplicar para gravar.");
    return;
  }

  const apagados = await prisma.event.deleteMany({ where: { metaJson: { contains: '"backfill":true' } } });
  console.log(`Backfill anterior removido: ${apagados.count}`);
  for (let i = 0; i < rows.length; i += 1000) {
    await prisma.event.createMany({ data: rows.slice(i, i + 1000) });
    console.log(`  gravados ${Math.min(i + 1000, rows.length)}/${rows.length}`);
  }
  console.log("Pronto.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
