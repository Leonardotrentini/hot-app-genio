import { vi } from "vitest";

export function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

/** Prisma falso: cada model.método é um vi.fn configurável no teste. */
export function fakePrisma() {
  const model = () => ({
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    update: vi.fn(),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([]),
    delete: vi.fn(),
    deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    upsert: vi.fn(async (args: { where?: unknown; update?: Record<string, unknown>; create: Record<string, unknown> }) => ({ id: "row", ...args.create })),
  });
  return {
    bot: model(),
    media: model(),
    mediaImportJob: model(),
    channel: model(),
    channelPost: model(),
    flowStep: model(),
    followUp: model(),
    order: model(),
    lead: model(),
    membership: model(),
    plan: model(),
    detectedChat: model(),
    auditLog: model(),
    funnel: model(),
    automation: model(),
    event: model(),
    smartLink: model(),
    trackingClick: model(),
    trackingPixel: model(),
    trackingLog: model(),
    x1Account: model(),
    x1Conversa: model(),
    x1Venda: model(),
    pendingDeletion: model(),
    trava: model(),
    /** travas: 1 = pegou, 0 = outro processo está com ela */
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
  };
}
