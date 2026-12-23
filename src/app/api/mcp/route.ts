/**
 * Endpoint MCP do HOT Ops (Streamable HTTP, sem estado).
 * Autenticação: header "Authorization: Bearer <chave>" ou ?key=<chave>
 * (o segundo é para clientes que só aceitam URL, como conectores personalizados).
 * Vale a MCP_API_KEY ou uma das chaves por pessoa em MCP_API_KEYS (ver src/lib/mcp/auth.ts).
 */
import { NextResponse } from "next/server";
import { mcpCaller } from "@/lib/mcp/auth";
import { createMcpServer } from "@/lib/mcp/protocol";
import { tools } from "@/lib/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const server = createMcpServer({
  name: "hot-ops",
  version: "1.21.0",
  instructions:
    "HOT Ops: painel de bots do Telegram que vendem acesso a canais via PIX. " +
    "Use listar_* para descobrir ids antes de alterar algo. Preços sempre em centavos (R$ 15,90 = 1590). " +
    "Horários em ISO 8601 com fuso de Brasília (-03:00). " +
    "Cofre: peça ao usuário para criar um canal privado e adicionar o bot como admin → listar_chats_detectados → " +
    "definir_canal_cofre (por título ou chatId) → ver_cofre. Depois: importar_pasta_midia → status_importacao → listar_midias → " +
    "agendar_lote_pasta (dryRun primeiro) / criar_etapa_fluxo. Nunca use um canal de venda como cofre; com cofre quebrado a importação fica bloqueada (verificar_cofres). " +
    "Outra forma de subir mídia: o usuário posta fotos/vídeos à mão no canal-cofre (pelo app do Telegram) com #pasta na legenda; elas entram sozinhas na Biblioteca (source cofre; sem hashtag vão para a pasta cofre). Prefira isso para vídeos: o app do Telegram grava as dimensões certas. " +
    "Mídias só valem no bot que importou. As ferramentas nunca devolvem URLs, file_ids ou conteúdo de mídia, só metadados. " +
    "Fluxos: uma fonte só — as etapas (flow_steps) são as mesmas do editor de Cadência do painel. Gatilhos: start, apos_start, " +
    "sem_compra, apos_compra, vencendo, vencido; atraso em atrasoMinutos + atrasoSegundos (0–59; com segundos sai no tempo exato); mídia = midiaId pronto da Biblioteca do bot; planos = planIds " +
    "mostrados depois da mensagem. Áudio da etapa: preparar_upload_audio (arquivo do computador, PUT na URL assinada) ou link " +
    "Drive/Dropbox → anexar_audio_etapa; .ogg sai como mensagem de voz. Para muitas etapas use criar_etapas_fluxo_lote (até 200, tudo ou nada). Etapas criadas pelo MCP " +
    "entram publicadas; com publicar:false ficam em rascunho até publicar_fluxo (o painel também cria rascunhos). Confira com listar_fluxo. " +
    "Para refazer um fluxo: excluir_fluxo_bot (por gatilho ou tudo, confirmar: true) e criar de novo. O motor manda no máximo 1 etapa " +
    "por minuto por lead e cancela tudo de quem bloqueou o bot. Horário de silêncio por bot (padrão 00:00–08:00 BRT, " +
    "definir_horario_silencio): o que cairia nele sai às 08:00, 1 a cada 5 min (etapas start saem 24 h por dia; com carenciaHoras, sem_compra e apos_start só são seguradas a partir de X horas do /start). Texto das etapas aceita {nome} (fallback \"amor\"), " +
    "{plano} e {valor}. Bots do mesmo funil (definir_funil): compra em um cancela apos_start/sem_compra nos outros. " +
    "Bot sem planos: atualizar_bot botaoPlanosAtivo:false ou urlBotao. Plano sem canal: deliveryMessage é enviada após o pagamento; " +
    "order bump: mensagemEntrega em criar_oferta/atualizar_oferta. Recuperação de PIX: listar_recuperacao_pix / salvar_recuperacao_pix. " +
    "Envios imediatos a clientes (enviarAgora, testar_fluxo, marcar_pedido_pago, liberar_acesso com convite) exigem confirmar: true; " +
    "chame primeiro sem confirmar, mostre a prévia ao usuário e só confirme com o OK dele. Confirme também antes de remover membro ou excluir algo (excluir_fluxo_bot só com OK explícito). " +
    "RADAR (radar_*): biblioteca de operações do mercado, separada dos bots e da Biblioteca de mídias. Só dados públicos e comerciais, " +
    "sem nome civil, endereço, cidade, família ou telefone pessoal. Em medições, deixe vazio o que não souber: vazio é \"não sei\", nunca zero.",
  tools,
});

const unauthorized = () =>
  NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Não autorizado" } },
    { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
  );

export async function POST(req: Request) {
  const caller = mcpCaller(req);
  if (!caller) return unauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } },
      { status: 400 },
    );
  }

  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as Parameters<typeof server.handle>[0][];
  // Quem usou qual ferramenta (sem argumentos: podem ter dados de clientes)
  for (const m of messages) {
    if (m?.method === "tools/call") {
      console.info("[mcp]", JSON.stringify({ quem: caller, ferramenta: m.params?.name }));
    }
  }
  const responses = (await Promise.all(messages.map((m) => server.handle(m)))).filter(
    (r) => r !== null,
  );

  // Só notificações/respostas: 202 sem corpo
  if (responses.length === 0) return new Response(null, { status: 202 });
  return NextResponse.json(batch ? responses : responses[0]);
}

// Sem stream SSE do servidor (modo sem estado)
export async function GET(req: Request) {
  if (!mcpCaller(req)) return unauthorized();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE(req: Request) {
  if (!mcpCaller(req)) return unauthorized();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
