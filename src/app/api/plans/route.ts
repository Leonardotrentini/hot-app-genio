import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { modeloDaReq, viaBot } from "@/lib/modelos";
import { assertNotVaultChannels } from "@/lib/vault";
import { bonusSchema, limparBonus, validarBonus } from "@/lib/bonus-entrega";
import { syncPlanToAmploPay } from "@/lib/amplopay";

export async function GET(req: Request) {
  const botId = new URL(req.url).searchParams.get("botId") || undefined;
  const plans = await prisma.plan.findMany({
    where: { ...(botId ? { botId } : {}), ...viaBot(modeloDaReq(req)) },
    include: { channel: true, bot: { select: { id: true, name: true } }, _count: { select: { orders: true } } },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(plans);
}

const schema = z.object({
  botId: z.string().optional().nullable(),
  name: z.string().min(1),
  priceCents: z.number().int().nonnegative(),
  billingType: z.enum(["one_time", "subscription"]).default("one_time"),
  durationDays: z.number().int().positive().default(30),
  billingCycle: z.string().optional().nullable(),
  buttonColor: z.string().optional(),
  deliveryType: z.enum(["channel", "link", "message", "manual"]).default("channel"),
  channelId: z.string().optional().nullable(),
  extraChannelIds: z.array(z.string()).optional(),
  accessMethod: z.enum(["auto_add", "invite_link"]).default("auto_add"),
  deliveryLink: z.string().optional().nullable(),
  deliveryMessage: z.string().optional().nullable(),
  bonus: bonusSchema.optional(),
  isActive: z.boolean().optional(),
  syncAmploPay: z.boolean().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos", details: parsed.error.flatten() }, { status: 400 });
  }
  const { syncAmploPay: shouldSync = true, extraChannelIds, bonus: bonusRecebido, ...data } = parsed.data;
  const bonus = limparBonus(bonusRecebido ?? []);
  try {
    await assertNotVaultChannels([data.channelId, ...(extraChannelIds || [])]);
    await validarBonus(bonus, data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Dados inválidos" }, { status: 400 });
  }
  let plan = await prisma.plan.create({
    data: {
      ...data,
      botId: data.botId || null,
      extraChannelIdsJson: JSON.stringify(extraChannelIds || []),
      bonusJson: JSON.stringify(bonus),
      amplopayExternalId: undefined,
    },
  });

  // externalId = plan.id (produto AmploPay via Checkout API)
  plan = await prisma.plan.update({
    where: { id: plan.id },
    data: { amplopayExternalId: plan.id },
  });

  let sync: Awaited<ReturnType<typeof syncPlanToAmploPay>> | null = null;
  if (shouldSync) {
    sync = await syncPlanToAmploPay({
      planId: plan.id,
      name: plan.name,
      priceCents: plan.priceCents,
    });
    if (sync.ok) {
      plan = await prisma.plan.update({
        where: { id: plan.id },
        data: {
          amplopayCheckoutUrl: sync.checkoutUrl || null,
          amplopaySyncedAt: new Date(),
        },
      });
    }
  }

  return NextResponse.json({ ...plan, amplopaySync: sync });
}
