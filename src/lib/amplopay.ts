import { randomBytes } from "crypto";
import { prisma } from "./prisma";
import { decrypt } from "./crypto";

const AMPLOPAY_BASE = "https://app.amplopay.com/api/v1";

/** Validade do PIX gerado. */
export const PIX_VALIDADE_MS = 30 * 60 * 1000;
/** AmploPay rejeita cobrança < R$ 2,00. */
export const valorCobrado = (cents: number) => Math.max(200, Math.round(cents));

export type PixCharge = {
  id: string;
  identifier: string;
  amountCents: number;
  copyPaste: string;
  qrBase64?: string | null;
  qrImageUrl?: string | null;
  expiresAt: Date;
  mock: boolean;
};

type GatewayKeys = {
  publicKey: string;
  secretKey: string;
  mockPayments: boolean;
};

async function loadKeys(): Promise<GatewayKeys> {
  const cfg = await prisma.paymentSettings.upsert({
    where: { id: "default" },
    update: {},
    create: { id: "default", mockPayments: false },
  });
  if (process.env.NODE_ENV === "production" && cfg.mockPayments) {
    console.warn("[amplopay] mockPayments=true em produção — cobranças reais desabilitadas");
  }

  let publicKey = cfg.amplopayPublicKey || process.env.AMPLOPAY_PUBLIC_KEY || "";
  let secretKey = "";
  if (cfg.amplopaySecretEnc) {
    try {
      secretKey = decrypt(cfg.amplopaySecretEnc);
    } catch {
      secretKey = "";
    }
  }
  if (!secretKey) secretKey = process.env.AMPLOPAY_SECRET_KEY || "";

  return {
    publicKey,
    secretKey,
    mockPayments: cfg.mockPayments,
  };
}

function authHeaders(publicKey: string, secretKey: string): HeadersInit {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    Origin: "https://app.amplopay.com",
    Referer: "https://app.amplopay.com/",
    "x-public-key": publicKey,
    "x-secret-key": secretKey,
  };
}

/** Converte centavos → BRL (AmploPay espera reais). */
function centsToBrl(cents: number) {
  return Math.round(cents) / 100;
}

export async function verifyAmploPayCredentials() {
  const keys = await loadKeys();
  if (!keys.publicKey || !keys.secretKey) {
    return { ok: false as const, error: "Credenciais não configuradas" };
  }
  const res = await fetch(`${AMPLOPAY_BASE}/gateway/producer/credentials`, {
    headers: authHeaders(keys.publicKey, keys.secretKey),
  });
  const text = await res.text();
  if (!res.ok) {
    return { ok: false as const, error: text || `HTTP ${res.status}` };
  }
  try {
    return { ok: true as const, data: JSON.parse(text) };
  } catch {
    return { ok: true as const, data: text };
  }
}

export async function getTransactionStatus(transactionId: string) {
  const keys = await loadKeys();
  if (!keys.publicKey || !keys.secretKey) return null;

  const url = new URL(`${AMPLOPAY_BASE}/gateway/transactions`);
  url.searchParams.set("id", transactionId);

  const res = await fetch(url.toString(), {
    headers: authHeaders(keys.publicKey, keys.secretKey),
  });
  if (!res.ok) return null;
  return res.json();
}

export async function createPixCharge(input: {
  amountCents: number;
  description: string;
  identifier?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerDocument?: string;
  productId?: string;
  callbackUrl?: string;
}): Promise<PixCharge> {
  const keys = await loadKeys();
  const expiresAt = new Date(Date.now() + PIX_VALIDADE_MS);
  const identifier = input.identifier || `hot_${randomBytes(8).toString("hex")}`;
  const safeCents = valorCobrado(input.amountCents);
  const amountBrl = centsToBrl(safeCents);

  const hasKeys = Boolean(keys.publicKey && keys.secretKey);
  if (!hasKeys || keys.mockPayments) {
    if (process.env.NODE_ENV === "production" && keys.mockPayments) {
      throw new Error("Pagamentos mock bloqueados em produção. Desative mock em Pagamentos.");
    }
    const id = `mock_${randomBytes(8).toString("hex")}`;
    const copyPaste = `00020126MOCKAMPLOPAY${safeCents}ID${id}`;
    return {
      id,
      identifier,
      amountCents: safeCents,
      copyPaste,
      qrBase64: null,
      expiresAt,
      mock: true,
    };
  }

  const name = input.customerName || "Cliente Telegram";
  const email =
    input.customerEmail ||
    `${(input.customerName || "cliente").replace(/\W+/g, "").slice(0, 24) || "cliente"}@hotops.local`;
  const phone = input.customerPhone || process.env.AMPLOPAY_DEFAULT_PHONE || "(11) 99999-9999";
  const document =
    input.customerDocument || process.env.AMPLOPAY_DEFAULT_DOCUMENT || "529.982.247-25";

  const payload = {
    identifier,
    amount: amountBrl,
    client: {
      name,
      email,
      phone,
      document,
    },
    products: [
      {
        id: input.productId || identifier,
        name: input.description.slice(0, 120) || "Plano",
        quantity: 1,
        price: amountBrl,
      },
    ],
    callbackUrl: input.callbackUrl,
    metadata: {
      source: "hot-ops",
      description: input.description,
    },
  };

  let res: Response | null = null;
  let errText = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    res = await fetch(`${AMPLOPAY_BASE}/gateway/pix/receive`, {
      method: "POST",
      headers: authHeaders(keys.publicKey, keys.secretKey),
      body: JSON.stringify(payload),
    });
    if (res.ok) break;
    errText = await res.text();
    const blocked = res.status === 403 || errText.includes("403 Forbidden");
    if (!blocked || attempt === 3) break;
    await new Promise((r) => setTimeout(r, attempt * 4000));
  }

  if (!res || !res.ok) {
    const retryable = res?.status === 429 || (res?.status !== undefined && res.status >= 500);
    if (retryable) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        await new Promise((r) => setTimeout(r, attempt * 5000));
        res = await fetch(`${AMPLOPAY_BASE}/gateway/pix/receive`, {
          method: "POST",
          headers: authHeaders(keys.publicKey, keys.secretKey),
          body: JSON.stringify(payload),
        });
        if (res.ok) break;
        errText = await res.text();
      }
    }
  }

  if (!res || !res.ok) {
    throw new Error(`AmploPay: ${errText || `HTTP ${res?.status}`}`);
  }

  const data = await res.json();
  const pix = data.pix || {};
  const copyPaste = String(pix.code || pix.qrCode || pix.qrcode || "");
  if (!copyPaste) {
    throw new Error("AmploPay: cobrança criada sem código PIX (code vazio)");
  }

  return {
    id: String(data.transactionId || data.id || identifier),
    identifier,
    amountCents: safeCents,
    copyPaste,
    qrBase64: pix.base64 || null,
    qrImageUrl: pix.image || null,
    expiresAt,
    mock: false,
  };
}

/** Cria produto/oferta no AmploPay via Checkout API (externalId = plan.id). */
export async function syncPlanToAmploPay(input: {
  planId: string;
  name: string;
  priceCents: number;
  photoUrl?: string | null;
}) {
  const keys = await loadKeys();
  if (!keys.publicKey || !keys.secretKey || keys.mockPayments) {
    return {
      ok: false as const,
      skipped: true as const,
      error: keys.mockPayments ? "mockPayments ativo" : "Credenciais ausentes",
    };
  }

  const amountBrl = centsToBrl(Math.max(200, input.priceCents));
  const res = await fetch(`${AMPLOPAY_BASE}/gateway/checkout`, {
    method: "POST",
    headers: authHeaders(keys.publicKey, keys.secretKey),
    body: JSON.stringify({
      product: {
        name: input.name,
        externalId: input.planId,
        photos: input.photoUrl ? [input.photoUrl] : [],
        offer: {
          name: input.name,
          price: amountBrl,
          offerType: "NATIONAL",
          currency: "BRL",
          lang: "pt-BR",
        },
      },
      settings: {
        paymentMethods: ["PIX"],
        acceptedDocs: ["CPF"],
        askForAddress: false,
      },
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    return { ok: false as const, skipped: false as const, error: text || `HTTP ${res.status}` };
  }

  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }

  return {
    ok: true as const,
    skipped: false as const,
    externalId: input.planId,
    checkoutUrl: String(data.checkoutUrl || data.url || ""),
  };
}

export function formatBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function isPaidStatus(status: string | undefined | null) {
  const s = String(status || "").toUpperCase();
  return ["PAID", "COMPLETED", "APPROVED", "CONFIRMED", "OK"].includes(s);
}
