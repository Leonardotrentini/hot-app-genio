import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json } from "./helpers";

const subir = vi.fn();
vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: subir }) } }),
}));
const { comprimirSePreciso, LIMITE_DIRETO, planoCompressao } = await import("@/lib/media/comprimir-navegador");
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

describe("vídeo grande", () => {
  it("quanto mais longo, menor a qualidade; longo demais é recusado", () => {
    expect(planoCompressao(60)).toMatchObject({ lado: 1080 });
    expect(planoCompressao(5 * 60)).toMatchObject({ lado: 720 });
    expect(planoCompressao(30 * 60)).toBeNull();
    // vídeo + áudio cabem no limite
    const p = planoCompressao(300)!;
    expect(((p.videoBps + 160_000) * 300) / 8).toBeLessThan(LIMITE_DIRETO);
  });
  it("pequeno passa sem mexer; sem codificador no navegador, explica a saída", async () => {
    expect(await comprimirSePreciso(file, () => {})).toBe(file);
    const grande = Object.defineProperty(new File(["x"], "g.mp4", { type: "video/mp4" }), "size", { value: LIMITE_DIRETO + 1 });
    await expect(enviarUmaMidia("b1", grande, () => {}, 0)).rejects.toThrow(/canal-cofre/);
    expect(chamadas).toHaveLength(0);
  });
});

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
