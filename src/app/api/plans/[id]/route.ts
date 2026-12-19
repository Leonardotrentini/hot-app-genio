import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { lerBonus } from "@/lib/bonus";
import { bonusSchema, limparBonus, validarBonus } from "@/lib/bonus-entrega";
import { syncPlanToAmploPay } from "@/lib/amplopay";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    name: z.string().min(1).optional(),
    priceCents: z.number().int().nonnegative().optional(),
    billingType: z.string().optional(),
    durationDays: z.number().int().positive().optional(),
    billingCycle: z.string().nullable().optional(),
    buttonColor: z.string().optional(),
    deliveryType: z.string().optional(),
    channelId: z.string().nullable().optional(),
    extraChannelIds: z.array(z.string()).optional(),
    accessMethod: z.string().optional(),
    deliveryLink: z.string().nullable().optional(),
    deliveryMessage: z.string().nullable().optional(),
    customBumpJson: z.string().nullable().optional(),
    bonus: bonusSchema.optional(),
    isActive: z.boolean().optional(),
    botId: z.string().nullable().optional(),
  })
  .strict();

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const { extraChannelIds, bonus: bonusRecebido, ...rest } = parsed.data;
  const bonus = bonusRecebido && limparBonus(bonusRecebido);
  try {
    const { assertNotVaultChannels } = await import("@/lib/vault");
    await assertNotVaultChannels([rest.channelId, ...(extraChannelIds || [])]);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Canal inválido" }, { status: 400 });
  }

  if (rest.channelId) {
    const channel = await prisma.channel.findUnique({ where: { id: rest.channelId } });
    if (!channel) {
      return NextResponse.json({ error: "Canal inválido" }, { status: 400 });
    }
    if (rest.botId && channel.botId !== rest.botId) {
      return NextResponse.json({ error: "Canal não pertence ao bot" }, { status: 400 });
    }
  }

  if (extraChannelIds) {
    const existing = await prisma.plan.findUnique({ where: { id } });
    const botId = rest.botId ?? existing?.botId;
    if (extraChannelIds.length && botId) {
      const channels = await prisma.channel.findMany({
        where: { id: { in: extraChannelIds }, botId },
      });
      if (channels.length !== extraChannelIds.length) {
        return NextResponse.json({ error: "Canal extra inválido para este bot" }, { status: 400 });
      }
    }
  }

  // bônus novo, ou bot/canal trocado com bônus já salvo: mídia e canal precisam continuar valendo
  if (bonus || rest.botId !== undefined || rest.channelId !== undefined) {
    const atual = await prisma.plan.findUnique({ where: { id }, select: { botId: true, channelId: true, bonusJson: true } });
    try {
      await validarBonus(bonus ?? lerBonus(atual?.bonusJson), {
        botId: rest.botId !== undefined ? rest.botId : atual?.botId,
        channelId: rest.channelId !== undefined ? rest.channelId : atual?.channelId,
      });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "Bônus inválido" }, { status: 400 });
    }
  }

  let plan = await prisma.plan.update({
    where: { id },
    data: {
      ...rest,
      ...(bonus ? { bonusJson: JSON.stringify(bonus) } : {}),
      ...(extraChannelIds !== undefined
        ? { extraChannelIdsJson: JSON.stringify(extraChannelIds) }
        : {}),
    },
  });

  if (parsed.data.name !== undefined || parsed.data.priceCents !== undefined) {
    const synced = await syncPlanToAmploPay({
      planId: plan.id,
      name: plan.name,
      priceCents: plan.priceCents,
    });
    if (synced.ok) {
      plan = await prisma.plan.update({
        where: { id: plan.id },
        data: {
          amplopayExternalId: synced.externalId,
          amplopayCheckoutUrl: synced.checkoutUrl || plan.amplopayCheckoutUrl,
          amplopaySyncedAt: new Date(),
        },
      });
    } else if (!synced.skipped) {
      return NextResponse.json({ ...plan, warning: synced.error }, { status: 200 });
    }
  }

  return NextResponse.json(plan);
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const orders = await prisma.order.count({ where: { planId: id } });
  if (orders > 0) {
    return NextResponse.json(
      {
        error: `Este plano tem ${orders} pedido(s) e não pode ser apagado (o histórico de vendas depende dele). Desative-o para tirar da venda.`,
        orders,
      },
      { status: 409 },
    );
  }
  await prisma.plan.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
