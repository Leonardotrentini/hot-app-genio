import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json } from "./helpers";

const subir = vi.fn();
vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: subir }) } }),
}));
const { enviarUmaMidia } = await import("@/lib/media/enviar-um");

const file = new File(["x"], "a.mp4", { type: "video/mp4" });
const midia = { id: "m1", pasta: "avulsas", nome: "a.mp4", tipo: "video", ordem: 1 };
let status: object[];
let inicio: object;
const chamadas: [string, string | undefined][] = [];

beforeEach(() => {
  chamadas.length = 0;
  subir.mockReset().mockResolvedValue({ error: null });
  inicio = { jobId: "j1", bucket: "b", itens: [{ id: "m1", path: "p", token: "t" }], recusados: [] };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    chamadas.push([url, init?.body as string | undefined]);
    if (url === "/api/media/uploads") return json(inicio);
    if (url.startsWith("/api/media?")) return json({ itens: [{ ...midia, ...status.shift() }] });
    return json({});
  });
});
afterEach(() => vi.unstubAllGlobals());

const enviar = () => enviarUmaMidia("b1", file, () => {}, 0);

describe("envio de um arquivo só", () => {
  it("espera ficar pronto no cofre e devolve a mídia", async () => {
    status = [{ status: "processing" }, { status: "ready" }];
    expect(await enviar()).toEqual(midia);
    expect(chamadas.filter(([u]) => u === "/api/media/process?jobId=j1")).toHaveLength(2);
  });
  it("arquivo recusado mostra o motivo", async () => {
    inicio = { jobId: "j1", itens: [], recusados: [{ nome: "a", motivo: "60 MB passa do limite" }] };
    await expect(enviar()).rejects.toThrow(/passa do limite/);
    expect(subir).not.toHaveBeenCalled();
  });
  it("falha ao subir avisa o servidor, para não ficar item preso", async () => {
    subir.mockRejectedValue(new Error("rede"));
    await expect(enviar()).rejects.toThrow(/rede/);
    const fim = chamadas.find(([u]) => u.endsWith("/finish"))!;
    expect(JSON.parse(fim[1]!)).toMatchObject({ ok: [], falhou: [{ id: "m1", erro: "rede" }] });
  });
  it("erro no cofre mostra o motivo", async () => {
    status = [{ status: "error", erro: "cofre sem permissão" }];
    await expect(enviar()).rejects.toThrow("cofre sem permissão");
  });
});
