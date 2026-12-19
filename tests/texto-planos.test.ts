import { beforeEach, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

const db = fakePrisma();
vi.mock("@/lib/prisma", () => ({ prisma: db }));
const { editorView, saveDraftEdit, sendStep } = await import("@/lib/flow-steps");
const sendMessage = vi.fn();
const etapa = (o: object = {}) => ({
  id: "s", botId: "b1", gatilho: "sem_compra", atrasoMinutos: 1, texto: "oi", midiaId: null, botoesJson: "[]", planIdsJson: '["p1"]', ordem: 0, ativo: true, publicado: true, ...o,
});
let chat = 9000;
const enviar = async (o: object) => {
  await sendStep({ sendMessage } as never, "b1", ++chat, etapa(o));
  return sendMessage.mock.calls.slice(1);
};

beforeEach(() => {
  vi.clearAllMocks();
  sendMessage.mockReset().mockResolvedValue({ message_id: 1 });
  db.plan.findMany.mockResolvedValue([{ id: "p1", name: "VIP", priceCents: 1990 }]);
  db.lead.findFirst.mockResolvedValue({ firstName: "Ana" });
});

it("sem texto próprio continua o padrão", async () => {
  for (const o of [{}, { textoPlanos: "  " }]) {
    sendMessage.mockClear();
    expect((await enviar(o))[0][1]).toBe("Escolha um plano:");
  }
});

it("usa o texto da etapa, com variáveis e formatação, junto dos botões", async () => {
  const [[, texto, opts]] = await enviar({ textoPlanos: "Escolhe, <b>{nome}</b> 👇" });
  expect(texto).toBe("Escolhe, <b>Ana</b> 👇");
  expect(opts.parse_mode).toBe("HTML");
  expect(opts.reply_markup.inline_keyboard.flat()[0].callback_data).toBe("buy:p1:0");
});

it("formatação inválida: os botões saem mesmo assim, em texto puro", async () => {
  sendMessage.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("Bad Request: can't parse entities"));
  const r = await enviar({ textoPlanos: "<b>amo vc</b> <3" });
  expect(r[1][1]).toBe("amo vc <3");
  expect(r[1][2].reply_markup).toBeDefined();
});

it("editar etapa publicada guarda no rascunho", async () => {
  db.flowStep.findFirst.mockResolvedValue(etapa({ rascunhoJson: null }));
  db.flowStep.update.mockImplementation(async ({ data }: { data: object }) => etapa(data));
  expect((await saveDraftEdit("b1", "s", { textoPlanos: "Qual vai ser?" })).textoPlanos).toBe("Qual vai ser?");
  expect(editorView(etapa()).textoPlanos).toBe("");
});
