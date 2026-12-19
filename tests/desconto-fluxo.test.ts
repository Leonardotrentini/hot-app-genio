import { beforeEach, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const api = { sendMessage: vi.fn(), answerCallbackQuery: vi.fn() };
vi.mock("@/lib/telegram", async (orig) => ({ ...(await orig<object>()), createTelegramClient: () => ({ api }) }));
vi.mock("@/lib/conversations", () => ({ logMessage: vi.fn() }));
vi.mock("@/lib/events", async (orig) => ({ ...(await orig<object>()), registrarEvento: vi.fn() }));
const createPixCharge = vi.fn();
vi.mock("@/lib/amplopay", async (orig) => ({ ...(await orig<object>()), createPixCharge }));

const { sendStep, stepInputSchema, updateStep, editorView } = await import("@/lib/flow-steps");
const { handleBotUpdate } = await import("@/lib/funnel");

const etapa = (o: object = {}) => ({
  id: "s", botId: "b1", gatilho: "vencido", atrasoMinutos: 1, texto: "Volta", midiaId: null, planIdsJson: '["p1"]', ordem: 0, ativo: true, publicado: true, descontoPct: 20,
  botoesJson: JSON.stringify([{ tipo: "plano", planId: "p1" }, { tipo: "mostrar_planos" }]), ...o,
});
type Tecla = { text: string; callback_data: string };
const teclas = (c: unknown[]) => (c[2] as { reply_markup: { inline_keyboard: Tecla[][] } }).reply_markup.inline_keyboard.flat();
let chat = 11000;
const enviar = async (o: object = {}) => {
  await sendStep(api as never, "b1", ++chat, etapa(o));
  return api.sendMessage.mock.calls;
};
const tocar = (data: string) =>
  handleBotUpdate("b1", { callback_query: { id: "c", data, from: { id: 5 }, message: { chat: { id: ++chat, type: "private" } } } });

beforeEach(() => {
  vi.clearAllMocks();
  api.sendMessage.mockResolvedValue({ message_id: 1 });
  api.answerCallbackQuery.mockResolvedValue(true);
  const plano = { id: "p1", name: "VIP", priceCents: 1990, isActive: true };
  db.plan.findMany.mockResolvedValue([plano]);
  db.plan.findUnique.mockResolvedValue({ ...plano, bot: { id: "b1", name: "B", tokenEnc: "x" } });
  db.bot.findUnique.mockResolvedValue({ id: "b1", tokenEnc: "x", isActive: true });
});

it("vencendo/vencido: todos os botões de compra saem com o desconto e o preço menor", async () => {
  for (const gatilho of ["vencendo", "vencido"]) {
    api.sendMessage.mockClear();
    const [msg, planos] = await enviar({ gatilho });
    const [plano, todos] = teclas(msg);
    expect(plano.callback_data).toBe("buy:p1:20");
    expect(plano.text).toMatch(/15,92/);
    expect(todos.callback_data).toBe("show_plans:20");
    expect(planos[1]).toBe("🔥 20% de desconto só pra você:");
    expect(teclas(planos)[0]).toMatchObject({ callback_data: "buy:p1:20", text: expect.stringMatching(/15,92/) });
  }
});

it("outro gatilho ou 0%: preço cheio, como antes", async () => {
  for (const o of [{ gatilho: "sem_compra" }, { descontoPct: 0 }]) {
    api.sendMessage.mockClear();
    const [msg, planos] = await enviar(o);
    expect(teclas(msg).map((t) => t.callback_data)).toEqual(["buy:p1:0", "show_plans"]);
    expect(planos[1]).toBe("Escolha um plano:");
    expect(teclas(planos)[0].text).toMatch(/19,90/);
  }
});

it("o texto próprio vale mais que o padrão do desconto", async () => {
  expect((await enviar({ textoPlanos: "Renova aqui" }))[1][1]).toBe("Renova aqui");
});

it("o PIX é gerado com o mesmo valor mostrado no botão", async () => {
  createPixCharge.mockRejectedValue(new Error("parou aqui"));
  await tocar("buy:p1:20");
  expect(createPixCharge.mock.calls[0][0].amountCents).toBe(1592);
});

it("“Ver planos” da etapa mostra a lista com desconto", async () => {
  await tocar("show_plans:20");
  const lista = api.sendMessage.mock.calls.at(-1)!;
  expect(lista[1]).toContain("20% de desconto");
  expect(teclas(lista)[0]).toMatchObject({ callback_data: "buy:p1:20", text: expect.stringMatching(/15,92/) });
});

it("limita a 90% e guarda no update", async () => {
  expect(stepInputSchema.safeParse({ gatilho: "vencido", descontoPct: 91 }).success).toBe(false);
  expect(stepInputSchema.parse({ gatilho: "vencido" }).descontoPct).toBe(0);
  db.flowStep.findUnique.mockResolvedValue(etapa());
  db.flowStep.update.mockImplementation(async ({ data }: { data: object }) => etapa(data));
  expect((await updateStep("s", { descontoPct: 30 })).descontoPct).toBe(30);
  expect(editorView(etapa()).descontoPct).toBe(20);
});
