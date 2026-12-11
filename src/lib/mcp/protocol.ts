/**
 * Servidor MCP mínimo (Streamable HTTP, sem estado, respostas JSON).
 * Implementa: initialize, ping, tools/list, tools/call e notificações.
 * Spec: https://modelcontextprotocol.io/specification/2025-06-18
 */
import { z } from "zod";

export type ToolAnnotations = {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

export type McpTool<S extends z.ZodType = z.ZodType> = {
  name: string;
  description: string;
  input: S;
  annotations?: ToolAnnotations;
  run: (args: z.infer<S>) => Promise<unknown>;
};

/** Ajuda a manter a inferência de tipos ao declarar cada ferramenta. */
export function tool<S extends z.ZodType>(t: McpTool<S>): McpTool {
  return t as unknown as McpTool;
}

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

function ok(id: JsonRpcRequest["id"], result: unknown) {
  return { jsonrpc: "2.0" as const, id: id ?? null, result };
}

function fail(id: JsonRpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } };
}

function toJsonSchema(schema: z.ZodType) {
  const js = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete js.$schema;
  if (js.type !== "object") return { type: "object", properties: {} };
  return js;
}

export function createMcpServer(opts: {
  name: string;
  version: string;
  instructions?: string;
  tools: McpTool[];
}) {
  const byName = new Map(opts.tools.map((t) => [t.name, t]));

  async function callTool(params: Record<string, unknown> | undefined) {
    const name = String(params?.name || "");
    const t = byName.get(name);
    if (!t) return { unknown: true as const, name };

    const parsed = t.input.safeParse(params?.arguments ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(entrada)"}: ${i.message}`)
        .join("; ");
      return {
        content: [{ type: "text", text: `Argumentos inválidos — ${issues}` }],
        isError: true,
      };
    }
    try {
      const data = await t.run(parsed.data);
      const text = typeof data === "string" ? data : JSON.stringify(data, null, 1);
      return { content: [{ type: "text", text }] };
    } catch (e) {
      return {
        content: [{ type: "text", text: `Erro: ${e instanceof Error ? e.message : String(e)}` }],
        isError: true,
      };
    }
  }

  /** Processa uma mensagem JSON-RPC. Retorna null para notificações (sem resposta). */
  async function handle(msg: JsonRpcRequest) {
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return fail(null, -32600, "Requisição inválida");
    }
    const isNotification = msg.id === undefined;

    switch (msg.method) {
      case "initialize": {
        const requested = String(msg.params?.protocolVersion || "");
        return ok(msg.id, {
          protocolVersion: SUPPORTED_VERSIONS.includes(requested)
            ? requested
            : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: opts.name, version: opts.version },
          ...(opts.instructions ? { instructions: opts.instructions } : {}),
        });
      }
      case "ping":
        return ok(msg.id, {});
      case "tools/list":
        return ok(msg.id, {
          tools: opts.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: toJsonSchema(t.input),
            ...(t.annotations ? { annotations: t.annotations } : {}),
          })),
        });
      case "tools/call": {
        const result = await callTool(msg.params);
        if ("unknown" in result) return fail(msg.id, -32602, `Ferramenta desconhecida: ${result.name}`);
        return ok(msg.id, result);
      }
      default:
        if (isNotification || msg.method.startsWith("notifications/")) return null;
        return fail(msg.id, -32601, `Método não suportado: ${msg.method}`);
    }
  }

  return { handle };
}
