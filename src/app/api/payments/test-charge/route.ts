import { NextResponse } from "next/server";
import { createPixCharge, verifyAmploPayCredentials } from "@/lib/amplopay";
import { prisma } from "@/lib/prisma";

/** Smoke: gera PIX real (ou mock se mockPayments=true) sem Telegram. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const amountCents = Math.max(200, Number(body.amountCents) || 200);
  const planName = String(body.planName || "Teste HOT Ops");

  const creds = await verifyAmploPayCredentials();
  if (!creds.ok) {
    return NextResponse.json({ step: "credentials", ...creds }, { status: 400 });
  }

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  try {
    const charge = await createPixCharge({
      amountCents,
      description: planName,
      customerName: "Cliente Smoke",
      customerEmail: "smoke@hotops.local",
      callbackUrl: `${appUrl}/api/webhooks/amplopay`,
    });

    return NextResponse.json({
      ok: true,
      credentials: creds.data,
      charge: {
        id: charge.id,
        identifier: charge.identifier,
        amountCents: charge.amountCents,
        mock: charge.mock,
        hasCopyPaste: Boolean(charge.copyPaste),
        copyPastePreview: charge.copyPaste?.slice(0, 48) || null,
        qrImageUrl: charge.qrImageUrl || null,
        expiresAt: charge.expiresAt,
      },
      paymentSettings: await prisma.paymentSettings.findUnique({
        where: { id: "default" },
        select: { mockPayments: true, amplopayPublicKey: true },
      }),
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, step: "createPix", error: e instanceof Error ? e.message : String(e) },
      { status: 502 },
    );
  }
}
