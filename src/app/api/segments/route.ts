import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

export async function GET() {
  return NextResponse.json(await prisma.segment.findMany({ orderBy: { createdAt: "desc" } }));
}

const schema = z.object({
  name: z.string().min(1),
  description: z.string().optional().nullable(),
  color: z.string().optional(),
  isActive: z.boolean().optional(),
  matchMode: z.enum(["all", "any"]).default("all"),
  rulesJson: z.string().optional(),
});

export async function POST(req: Request) {
  const parsed = schema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  return NextResponse.json(await prisma.segment.create({ data: parsed.data }));
}
