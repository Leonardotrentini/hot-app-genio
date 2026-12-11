import { NextResponse } from "next/server";
import { publishBotFlow, saveBotFlowDraft } from "@/lib/flow-publish";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  const draftOnly = Boolean(body?.draft);
  const flow = body?.flow ?? body;

  const result = draftOnly
    ? await saveBotFlowDraft(id, flow)
    : await publishBotFlow(id, flow);

  if (!result.ok) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
