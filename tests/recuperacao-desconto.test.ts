import { beforeEach, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
const { sendRecoveryStep } = await import("@/lib/pix-recovery");

const enviar = (o: object) =>
  sendRecoveryStep({
    tg: { api } as never, botId: "b1", chatId: 5,
    step: { id: "e", when: "after_pix", delayMinutes: 2, text: "Falta o Pix de {valor}", pixButtons: true, showPlans: true, discountPct: 20, ...o },
    order: { id: "o1", status: "pending", amountCents: 1990, createdAt: new Date(), pixCopyPaste: "000201", plan: { name: "VIP" } },
  } as never);
const ultima = () => api.sendMessage.mock.calls.at(-1)!;

beforeEach(() => {
  vi.clearAllMocks();
  db.order.count.mockResolvedValue(0);
  db.bot.findUnique.mockResolvedValue({ id: "b1", tokenEnc: "x" });
  db.plan.findMany.mockResolvedValue([{ id: "p1", name: "VIP", priceCents: 1990 }]);
});

it("com o PIX ainda valendo: manda o PIX e depois os planos anunciando o desconto", async () => {
  await enviar({});
  const [, texto, opts] = ultima();
  expect(texto).toContain("20% de desconto");
  expect(opts.reply_markup.inline_keyboard.flat()[0]).toMatchObject({ callback_data: "buy:p1:20", text: expect.stringMatching(/15,92/) });
});

it("só os planos: o texto da etapa vira o cabeçalho", async () => {
  await enviar({ pixButtons: false });
  expect(api.sendMessage).toHaveBeenCalledTimes(1);
  expect(ultima()[1]).toContain("Falta o Pix de");
});

it("sem desconto continua \"Escolha um plano:\"", async () => {
  await enviar({ discountPct: null });
  expect(ultima()[1]).toContain("Escolha um plano:");
  expect(ultima()[2].reply_markup.inline_keyboard.flat()[0].callback_data).toBe("buy:p1:0");
});
