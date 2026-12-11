import { NextResponse } from "next/server";
import { z } from "zod";
import { moveMembership, revokeMembership } from "@/lib/memberships";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const kick = new URL(req.url).searchParams.get("kick") !== "0";
  try {
    const membership = await revokeMembership(id, kick);
    return NextResponse.json(membership);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}

const moveSchema = z.object({
  targetChannelId: z.string().min(1),
  kickFromOld: z.boolean().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const parsed = moveSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  try {
    const moved = await moveMembership({
      membershipId: id,
      targetChannelId: parsed.data.targetChannelId,
      kickFromOld: parsed.data.kickFromOld,
    });
    return NextResponse.json(moved);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 400 },
    );
  }
}
