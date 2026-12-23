/** Ferramentas radar_*: mesmas validações do painel (src/lib/radar/regras.ts) e a mesma chave do MCP. */
import { z } from "zod";
import { tool, type McpTool } from "./protocol";
import { AVISO_DADOS, CONFIRMACAO, OBJETIVOS, PERGUNTA_TESTE, STATUS } from "@/lib/radar/config";
import { filtrar, ORDENS, type ItemLista } from "@/lib/radar/filtros";
import { atualizarOperacao, criarOperacao, listarOperacoes, registrarMedicao, verOperacao } from "@/lib/radar/operacoes";
import { atualizarSchema, criarSchema, medicaoSchema } from "@/lib/radar/regras";

const POR = "MCP";
const id = z.string().min(1).describe("id da operação (radar_listar)");

const scoresCurtos = (scores: ItemLista["scores"]) =>
  Object.fromEntries(
    OBJETIVOS.map((o) => [o, { score: scores[o].score, confianca: scores[o].confianca, provisorio: scores[o].provisorio, faixa: scores[o].faixa }]),
  );

export const radarTools: McpTool[] = [
  tool({
    name: "radar_listar",
    description:
      "Lista as operações do RADAR (concorrentes e modelos do mercado) com status, links, seguidores, membros, tendência e os dois lead scores (0 a 100; null = sem score). " +
      "Faixa e ordem usam o score do objetivo de cada operação.",
    input: z.object({
      busca: z.string().optional().describe("nome, nicho, tag ou link"),
      nicho: z.string().optional(),
      objetivo: z.enum(OBJETIVOS).optional(),
      status: z.enum(STATUS).optional(),
      faixa: z.enum(["prioridade", "observar", "arquivar", "sem_score"]).optional().describe("75 ou mais, 50 a 74,9, abaixo de 50"),
      preco: z.enum(["ate20", "20a50", "50a100", "mais100"]).optional().describe("faixa de preço de algum plano, em reais"),
      comAnuncio: z.boolean().optional().describe("só com anúncio ativo na última medição"),
      comCheckout: z.boolean().optional().describe("só com link do tipo CHECKOUT"),
      ordem: z.enum(ORDENS).default("score"),
      limite: z.number().int().min(1).max(200).default(50),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ limite, ...filtros }) => {
      const achadas = filtrar(await listarOperacoes(), filtros);
      return {
        total: achadas.length,
        operacoes: achadas.slice(0, limite).map(({ fotoUrl, scores, vamosTestar, ...o }) => ({
          ...o,
          temFoto: Boolean(fotoUrl),
          oQueVamosTestar: vamosTestar,
          scores: scoresCurtos(scores),
        })),
      };
    },
  }),

  tool({
    name: "radar_ver",
    description:
      "Ficha completa de uma operação do RADAR: links, planos, checklist do funil, análise, histórico de medições e os dois scores com a nota e o motivo de cada critério. " +
      "Não devolve imagens: foto e prints ficam só no painel.",
    input: z.object({ id }),
    annotations: { readOnlyHint: true },
    run: async (a) => {
      const { fotoUrl, prints, ...op } = await verOperacao(a.id);
      return { ...op, temFoto: Boolean(fotoUrl), prints: prints.length };
    },
  }),

  tool({
    name: "radar_criar",
    description:
      `Cadastra uma operação no RADAR. confirmacao: true é obrigatória e quer dizer "${CONFIRMACAO}": pergunte ao usuário antes, nunca suponha. ${AVISO_DADOS} ` +
      `status TESTANDO exige vamosTestar ("${PERGUNTA_TESTE}"). A resposta avisa em "duplicados" se algum link já está em outra operação.`,
    input: criarSchema,
    run: (input) => criarOperacao(input, POR),
  }),

  tool({
    name: "radar_atualizar",
    description:
      `Muda uma operação do RADAR; só o que for enviado muda. "links" e "planos" substituem a lista inteira; para somar links use "adicionarLinks". ${AVISO_DADOS} ` +
      `Mover para TESTANDO exige vamosTestar. O score é só sugestão: mude o status apenas a pedido do usuário.`,
    input: atualizarSchema.extend({ id }),
    annotations: { idempotentHint: true },
    run: ({ id, ...input }) => atualizarOperacao(id, input),
  }),

  tool({
    name: "radar_registrar_medicao",
    description:
      "Registra uma medição nova (nunca sobrescreve as anteriores) e devolve os scores atualizados. Só com números que o usuário informou: omita o que não souber, não use zero. " +
      "Médias por rede são dos últimos 12 posts. Para o crescimento valer, são precisas 2 medições com 7 dias ou mais entre elas.",
    input: z.object({ id, medicao: medicaoSchema }),
    run: async (a) => {
      const m = await registrarMedicao(a.id, a.medicao, POR);
      return { medicaoId: m.id, data: m.data, scores: scoresCurtos((await verOperacao(a.id)).scores) };
    },
  }),
];
