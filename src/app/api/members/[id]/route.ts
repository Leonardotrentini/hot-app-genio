import { NextResponse } from "next/server";
import { revokeMembership } from "@/lib/memberships";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const kick = new URL(req.url).searchParams.get("kick") !== "0";
  const membership = await revokeMembership(id, kick);
  return NextResponse.json(membership);
}
