import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertLoginRateLimit, clearLoginRateLimit } from "@/lib/security";

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  const body = schema.safeParse(await req.json());
  if (!body.success) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const key = `${ip}:${body.data.email.toLowerCase()}`;
  try {
    assertLoginRateLimit(key);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Rate limit" },
      { status: 429 },
    );
  }

  const user = await prisma.user.findUnique({ where: { email: body.data.email } });
  if (!user || !(await verifyPassword(body.data.password, user.passwordHash))) {
    return NextResponse.json({ error: "E-mail ou senha incorretos" }, { status: 401 });
  }

  clearLoginRateLimit(key);
  await createSession(user.id);
  return NextResponse.json({ ok: true, name: user.name });
}
