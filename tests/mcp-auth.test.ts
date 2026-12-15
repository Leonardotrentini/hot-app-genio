import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakePrisma } from "./helpers";

vi.mock("@/lib/prisma", () => ({ prisma: fakePrisma() }));
const { mcpCaller } = await import("@/lib/mcp/auth");
const route = await import("@/app/api/mcp/route");
const keyRoute = await import("@/app/api/mcp/[key]/route");

const PRINCIPAL = "p".repeat(32);
const MARIA = "m".repeat(32);
const JOAO = "j".repeat(32);

beforeEach(() => {
  vi.stubEnv("MCP_API_KEY", PRINCIPAL);
  vi.stubEnv("MCP_API_KEYS", `maria:${MARIA}, joao:${JOAO}`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const req = (chave?: string, body?: unknown) =>
  new Request("http://x/api/mcp", {
    method: "POST",
    headers: chave ? { authorization: `Bearer ${chave}` } : {},
    body: JSON.stringify(body ?? { jsonrpc: "2.0", id: 1, method: "ping" }),
  });

describe("chaves do MCP", () => {
  it("reconhece a principal e a de cada pessoa", () => {
    expect(mcpCaller(req(PRINCIPAL))).toBe("principal");
    expect(mcpCaller(req(MARIA))).toBe("maria");
    expect(mcpCaller(req(JOAO))).toBe("joao");
    expect(mcpCaller(new Request(`http://x/api/mcp?key=${MARIA}`))).toBe("maria");
  });

  it("recusa chave ausente, errada ou com o nome junto", () => {
    expect(mcpCaller(req())).toBeNull();
    expect(mcpCaller(req("x".repeat(32)))).toBeNull();
    expect(mcpCaller(req(`maria:${MARIA}`))).toBeNull();
  });

  it("tirar uma pessoa não afeta as outras", () => {
    vi.stubEnv("MCP_API_KEYS", `joao:${JOAO}`);
    expect(mcpCaller(req(MARIA))).toBeNull();
    expect(mcpCaller(req(JOAO))).toBe("joao");
    expect(mcpCaller(req(PRINCIPAL))).toBe("principal");
  });

  it("ignora chave curta, par sem nome e variáveis vazias", () => {
    vi.stubEnv("MCP_API_KEYS", `ana:curta,:${MARIA},${JOAO}`);
    expect(mcpCaller(req("curta"))).toBeNull();
    expect(mcpCaller(req(MARIA))).toBeNull();
    expect(mcpCaller(req(JOAO))).toBeNull();
    vi.stubEnv("MCP_API_KEY", "");
    vi.stubEnv("MCP_API_KEYS", "");
    expect(mcpCaller(req(PRINCIPAL))).toBeNull();
    expect(mcpCaller(req())).toBeNull();
  });
});

describe("rotas do MCP", () => {
  it("aceitam a chave da pessoa no header e no caminho; sem chave dá 401", async () => {
    expect((await route.POST(req(MARIA))).status).toBe(200);
    expect((await route.POST(req())).status).toBe(401);
    const ctx = (key: string) => ({ params: Promise.resolve({ key }) });
    expect((await keyRoute.POST(req(), ctx(MARIA))).status).toBe(200);
    expect((await keyRoute.POST(req(), ctx("errada"))).status).toBe(401);
  });

  it("registra quem usou a ferramenta, sem chave nem argumentos", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await route.POST(
      req(MARIA, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "nao_existe", arguments: { segredo: "abc" } },
      }),
    );
    expect(log.mock.calls).toEqual([["[mcp]", '{"quem":"maria","ferramenta":"nao_existe"}']]);
  });
});
