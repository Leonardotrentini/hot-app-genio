import { NextResponse } from "next/server";
import { expireDueMemberships } from "@/lib/memberships";
import { expirePendingOrdersAndDownsell } from "@/lib/funnel";
import { processDueChannelPosts } from "@/lib/channel-posts";
import { processDueFollowUps } from "@/lib/followups";

export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 500 });
  }
  if (auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [memberships, orders, posts, followUps] = await Promise.all([
    expireDueMemberships(),
    expirePendingOrdersAndDownsell(),
    processDueChannelPosts(),
    processDueFollowUps(),
  ]);

  return NextResponse.json({ ok: true, memberships, orders, posts, followUps });
}
