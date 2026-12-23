import { NextResponse } from "next/server";
import { expireDueMemberships } from "@/lib/memberships";
import { expirePendingOrdersAndDownsell } from "@/lib/funnel";
import { processDueChannelPosts } from "@/lib/channel-posts";
import { processDueFollowUps } from "@/lib/followups";
import { processDueMailings } from "@/lib/mailings";
import { conferirPedidos, confirmarAvisados } from "@/lib/confirmar-pagamento";
import { retryMissingDeliveries } from "@/lib/payment-sync";
import { processMediaQueue } from "@/lib/media/library";
import { verifyAllVaults } from "@/lib/vault";
import { processarApagamentosVencidos } from "@/lib/pending-deletions";
import { limparTravas } from "@/lib/travas";

export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  }
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Sync AmploPay primeiro para liberar canais na hora (sem clique no painel)
  // mídias com "apagar após X segundos" vencidas (reforço do cron de 1 minuto)
  const apagadas = await processarApagamentosVencidos().catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

  await limparTravas().catch((e) => console.error("[travas] limpar", e instanceof Error ? e.message : e));

  // a AmploPay limita as consultas: primeiro quem avisou que pagou, depois os vencendo e por fim o resto
  const erro = (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) });
  const avisados = await confirmarAvisados().catch(erro);
  const orders = await expirePendingOrdersAndDownsell().catch(erro);
  const amplopaySync = await conferirPedidos().catch(erro);
  const deliveryRetry = await retryMissingDeliveries();

  const [memberships, posts, followUps, mailings] = await Promise.all([
    expireDueMemberships(),
    processDueChannelPosts(),
    // só reforço do cron de 1 minuto: este aqui tem 60 s para tudo
    processDueFollowUps(undefined, { prazoMs: 15_000 }),
    processDueMailings(),
  ]);

  // fila de mídias (Drive/Dropbox → canal-cofre), com o tempo que sobrar
  const media = await processMediaQueue({ budgetMs: 35_000 }).catch((e) => ({
    error: e instanceof Error ? e.message : String(e),
  }));

  // cofres: verificação 1x por dia (só os verificados há mais de 24h)
  const vaults = await verifyAllVaults({ olderThanMs: 24 * 60 * 60 * 1000 }).catch((e) => ({
    error: e instanceof Error ? e.message : String(e),
  }));

  return NextResponse.json({
    ok: true,
    apagadas,
    vaults,
    avisados,
    amplopaySync,
    deliveryRetry,
    memberships,
    orders,
    posts,
    followUps,
    mailings,
    media,
  });
}
