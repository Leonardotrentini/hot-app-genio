import { NextResponse } from "next/server";
import { discardDraft } from "@/lib/flow-steps";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return NextResponse.json(await discardDraft(id));
}
