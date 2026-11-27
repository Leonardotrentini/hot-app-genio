import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/crypto";
import { verifyAmploPayCredentials } from "@/lib/amplopay";

export async function GET() {
  const [pay, pix] = await Promise.all([
    prisma.paymentSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } }),
    prisma.pixSettings.upsert({ where: { id: "default" }, update: {}, create: { id: "default" } }),
  ]);
  const envConfigured = Boolean(process.env.AMPLOPAY_PUBLIC_KEY && process.env.AMPLOPAY_SECRET_KEY);
  return NextResponse.json({
    amplopayConfigured: Boolean(pay.amplopayPublicKey && pay.amplopaySecretEnc) || envConfigured,
    mockPayments: pay.mockPayments,
    providerOrder: JSON.parse(pay.providerOrderJson || '["amplopay"]'),
    pix,
  });
}

export async function POST(req: Request) {
  const body = await req.json();
  if (body.section === "gateway") {
    const data: Record<string, unknown> = {
      mockPayments: body.mockPayments ?? false,
      providerOrderJson: JSON.stringify(body.providerOrder || ["amplopay"]),
    };
    if (body.amplopayPublicKey !== undefined) data.amplopayPublicKey = body.amplopayPublicKey;
    if (body.amplopaySecret) data.amplopaySecretEnc = encrypt(body.amplopaySecret);
    const pay = await prisma.paymentSettings.upsert({
      where: { id: "default" },
      update: data,
      create: { id: "default", ...data },
    });
    return NextResponse.json({
      ok: true,
      amplopayConfigured: Boolean(pay.amplopayPublicKey && pay.amplopaySecretEnc),
      mockPayments: pay.mockPayments,
    });
  }
  if (body.section === "verify") {
    const result = await verifyAmploPayCredentials();
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (body.section === "pix") {
    const { section: _, ...pixData } = body;
    const pix = await prisma.pixSettings.upsert({
      where: { id: "default" },
      update: pixData,
      create: { id: "default", ...pixData },
    });
    return NextResponse.json(pix);
  }
  return NextResponse.json({ error: "section inválida" }, { status: 400 });
}
