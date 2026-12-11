import { NextResponse } from "next/server";
import { expireDueMemberships } from "@/lib/memberships";
import { expirePendingOrdersAndDownsell } from "@/lib/funnel";
import { processDueChannelPosts } from "@/lib/channel-posts";
import { processDueFollowUps } from "@/lib/followups";
import { processDueMailings } from "@/lib/mailings";
import { retryMissingDeliveries, syncPendingAmploPayPayments } from "@/lib/payment-sync";
import { processMediaQueue } from "@/lib/media/library";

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
  const amplopaySync = await syncPendingAmploPayPayments();
  const deliveryRetry = await retryMissingDeliveries();

  const [memberships, orders, posts, followUps, mailings] = await Promise.all([
    expireDueMemberships(),
    expirePendingOrdersAndDownsell(),
    processDueChannelPosts(),
    processDueFollowUps(),
    processDueMailings(),
  ]);

  // fila de mídias (Drive/Dropbox → canal-cofre), com o tempo que sobrar
  const media = await processMediaQueue({ budgetMs: 35_000 }).catch((e) => ({
    error: e instanceof Error ? e.message : String(e),
  }));

  return NextResponse.json({
    ok: true,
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
