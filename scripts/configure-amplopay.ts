import { PrismaClient } from "@prisma/client";
import { createCipheriv, createHash, randomBytes } from "crypto";

const prisma = new PrismaClient();

function encrypt(plain: string): string {
  const raw = process.env.ENCRYPTION_KEY || "0123456789abcdef0123456789abcdef";
  const key = createHash("sha256").update(raw).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

async function main() {
  const publicKey = process.env.AMPLOPAY_PUBLIC_KEY?.trim();
  const secretKey = process.env.AMPLOPAY_SECRET_KEY?.trim();
  if (!publicKey || !secretKey) {
    throw new Error("Defina AMPLOPAY_PUBLIC_KEY e AMPLOPAY_SECRET_KEY no .env");
  }

  await prisma.paymentSettings.upsert({
    where: { id: "default" },
    update: {
      amplopayPublicKey: publicKey,
      amplopaySecretEnc: encrypt(secretKey),
      mockPayments: false,
      providerOrderJson: '["amplopay"]',
    },
    create: {
      id: "default",
      amplopayPublicKey: publicKey,
      amplopaySecretEnc: encrypt(secretKey),
      mockPayments: false,
      providerOrderJson: '["amplopay"]',
    },
  });

  const res = await fetch("https://app.amplopay.com/api/v1/gateway/producer/credentials", {
    headers: {
      "x-public-key": publicKey,
      "x-secret-key": secretKey,
    },
  });
  const body = await res.text();
  if (!res.ok) {
    console.error("Credenciais salvas, mas validação falhou:", res.status, body);
    process.exitCode = 1;
    return;
  }

  console.log("AmploPay configurado (mock OFF). Credenciais OK:", body);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
