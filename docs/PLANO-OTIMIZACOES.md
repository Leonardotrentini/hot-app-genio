# Plano de otimizações — HOT Ops

> Status: **Fase 0, Etapa 1 (Modelos), Etapa 4 (insights do fluxo) e Etapa 3 (acervo da biblioteca) implementadas**; Etapa 2 (canais) em planejamento. Atualizado: 13/12/2026.
> Base: leitura do código atual (`prisma/schema.prisma`, canais, biblioteca, motor de cadência `flow_steps`, webhook do Telegram).

---

## Antes de tudo: 3 fatos que mudam o plano

1. **Métricas só existem a partir do momento em que começamos a gravar.** Hoje o sistema guarda pedidos (`Order`: criado/pago), leads (`Lead`), envios do fluxo (`FollowUp` com status `sent`) e posts (`ChannelPost`). Mas **não** guarda: de onde o lead veio, qual post levou ao /start, qual etapa do fluxo veio antes do PIX, entradas/saídas dos canais. Por isso a **Fase 0 (rastreamento)** vem primeiro — quanto antes ela entrar, mais histórico os insights terão.

2. **A API de bots do Telegram NÃO devolve visualizações de posts de canal.** O bot consegue:
   - ✅ contagem de **reações** por post (update `message_reaction_count`, bot precisa ser admin);
   - ✅ **entradas e saídas** de membros no canal (`chat_member`, já habilitado no webhook);
   - ✅ **cliques que viram /start** — se cada post tiver um link de bot com código próprio (`?start=p_<idDoPost>`), sabemos exatamente quantas pessoas cada post levou ao bot, quantos PIX e quantas vendas. **Essa é a métrica mais valiosa e não depende de views.**
   - ❌ **views**: só via API de usuário (MTProto — uma conta Telegram logada numa sessão do servidor, ex.: GramJS, chamando `messages.getMessagesViews`). Funciona, mas exige uma conta dedicada (de preferência um número separado) que seja membro dos canais. **Decisão sua** (ver "Decisões pendentes").

3. **Já existe um agrupamento de bots: o `Funnel`** (ex.: "Thayna" com 4 bots). Ele é usado para "compra em um bot cancela a cadência nos outros". O conceito de **Modelo** é parecido mas mais amplo — ver Etapa 1.

---

## Fase 0 — Fundação de rastreamento (pré-requisito das etapas 2 e 4)

**Objetivo:** começar a gravar os eventos que os painéis de insights vão consumir. Invisível para o usuário, mas é o que torna tudo possível.

### 0.1 Tabela de eventos (`Event`)
Uma tabela única, só de inserção, barata de consultar por período:

| campo | descrição |
|---|---|
| `id`, `createdAt` | |
| `modelId?`, `botId?`, `channelId?` | para filtrar por modelo/bot/canal |
| `telegramUserId?` | |
| `tipo` | `start`, `flow_enviado`, `flow_falhou`, `flow_clique`, `pix_gerado`, `pix_pago`, `pix_expirado`, `bloqueou_bot`, `canal_entrou`, `canal_saiu`, `post_enviado`, `post_reacoes`, `post_views` |
| `stepId?`, `postId?`, `orderId?`, `mediaId?` | ligação com o que gerou o evento |
| `valorCents?` | para PIX |
| `origem?` | código do /start (ex.: `p_<postId>`, `link_<slug>`, `previas`) |
| `metaJson` | detalhes extras |

Índices: `(tipo, createdAt)`, `(botId, tipo, createdAt)`, `(channelId, createdAt)`, `(stepId, tipo)`, `(postId, tipo)`.

> Por que uma tabela de eventos e não colunas espalhadas? Porque insights = "contar X por período, por hora, por etapa". Com eventos isso vira um `GROUP BY` simples e conseguimos adicionar métricas novas sem migração.

### 0.2 Atribuição de origem do lead
- `Lead.source` já existe e **nunca era preenchido**: agora guarda o payload do `/start` do primeiro toque.
- Último toque e "qual etapa vende": ficam nos próprios eventos — `pix_gerado` e `pix_pago` levam `origem` (último /start) e `stepId` (última etapa enviada antes do PIX). **Implementado assim para não adicionar colunas em `Order`/`Lead`** (nada existente quebra se o deploy sair antes da migração).

### 0.3 Links de post com código próprio
- Hoje o link camuflado usa payload fixo `previas` (`src/lib/tg-html.ts`). Passar a gerar `p_<idCurto do post>` por post.
- Smart links (`/go/[slug]`) passam `link_<slug>` → o lead sabe de qual anúncio/link veio.

### 0.4 Coletas do Telegram
- Adicionar `message_reaction_count` (e `message_reaction`) ao `allowed_updates` do webhook (`src/lib/telegram.ts` + script `setup-telegram-webhooks.ts`) e regravar o webhook de cada bot.
- `chat_member` já chega: registrar `canal_entrou`/`canal_saiu` com hora.
- Gravar `bloqueou_bot` quando o envio falha com 403 (já tratado no motor, só não fica registrado).

### 0.5 Pontos de gravação no código
- `/start` → `funnel.ts` (handler do /start)
- envios de etapa → `runFlowJob` em `flow-steps.ts` (status sent/failed)
- PIX gerado/pago/expirado → criação de pedido + webhook Amplopay + `payment-sync.ts`
- post enviado → `channel-posts.ts`

**Entrega:** migração manual (padrão `prisma/manual-migrations/<data>_eventos/up.sql` + `down.sql`), helper `registrarEvento()` que nunca derruba o fluxo principal (try/catch silencioso), testes no vitest.

**Backfill possível:** dá para reconstruir parte do histórico a partir de `Order` (PIX gerado/pago), `Lead.createdAt` (starts) e `FollowUp` enviados. Sem origem e sem reações, mas já dá números de fluxo e vendas retroativos.

---

## Etapa 1 — Separar tudo por Modelo

**Objetivo:** escolher "Thayna" num seletor e ver só os bots, canais, mídias, fluxos, vendas e insights dela.

### Modelo de dados
- Nova tabela `Modelo` (`id`, `nome`, `foto?`, `cor`, `ativo`, `notas?`).
- `Bot.modeloId` (um bot pertence a uma modelo). Canais, planos, mídias, posts, pedidos, leads **herdam pelo bot** — não precisa coluna em cada tabela.
- **Relação com `Funnel`:** recomendo manter separado. Modelo = "de quem é o conteúdo" (organização e relatórios). Funil = "regra de cancelamento entre bots". Na prática, ao criar uma modelo, oferecer "criar funil com os bots dela" num clique. Assim, se um dia uma modelo tiver dois funis diferentes (ex.: VIP vs. prévias), não quebra nada.

### Interface
- **Seletor global de modelo** no topo do painel (ou no Sidebar): "Todas" + lista de modelos. Fica salvo em cookie, então ao trocar de página o filtro continua.
- Todas as páginas que listam por bot passam a filtrar `bot.modeloId` quando há modelo selecionada: Dashboard, Bots, Canais, Biblioteca, Planos, Entregas, Funil, Membros, Disparos, Transações, Estatísticas.
- **Página da Modelo** (`/modelos/[id]`): visão geral — bots, canais (com nº de membros), cofres e status, mídias (total/prontas/com erro), fluxos publicados, vendas do período, atalhos.
- Tela de cadastro: criar modelo, arrastar/atribuir bots, foto.

### API / MCP
- Endpoints aceitam `?modeloId=`.
- MCP: `listar_modelos`, `criar_modelo`, `atribuir_bot_modelo`, e parâmetro `modelo` opcional nos `listar_*` (para dizer "lista os canais da Thayna").

### Detalhes / riscos
- Bots sem modelo aparecem em "Sem modelo" — nada some.
- O dashboard atual (`/api/stats`) não filtra por nada; vira a base do resumo por modelo.

---

## Etapa 2 — Gestão de canais + aba de Insights

### 2.1 Gestão (o que melhora no dia a dia)
- **Lista de canais por modelo** com: membros atuais, entradas/saídas nos últimos 7 dias, último post enviado, próximo agendado, status do bot (admin? pode postar?) — dados que já temos em `DetectedChat`.
- **Histórico de envios por canal** (já existe o básico — commit `1ad6c59`): adicionar miniatura/nome da mídia, texto, horário, status, e as métricas do post (reações, /starts, PIX, vendas, views se aprovado).
- **Calendário do canal**: visão semanal com posts enviados e agendados, para ver buracos e excesso.
- **Anti-repetição de mídia**:
  - ao escolher mídia para um post, mostrar "usada X vezes, último uso há N dias, neste canal / em outros canais";
  - filtro "nunca usadas" e "não usadas nos últimos N dias";
  - aviso amarelo ao agendar mídia repetida no mesmo canal em menos de N dias (configurável);
  - no `agendar_lote_pasta`, opção "pular mídias já usadas neste canal".

### 2.2 Aba Insights (`/channels/insights`)
Filtros: modelo, canal(is), período (atalhos: hoje, 7d, 30d, mês, personalizado).

**Cards de resumo:** posts enviados, reações totais, /starts vindos dos posts, PIX gerados, vendas, receita atribuída, membros ganhos/perdidos, (views médias se aprovado).

**Gráficos:**
- **Mapa de calor dia-da-semana × hora** (fuso de Brasília) com a métrica escolhida: views / reações / /starts / vendas por post. Responde "qual o melhor horário".
- **Ranking de posts**: melhores e piores por engajamento, com a mídia ao lado. Ordenável por reações, /starts, vendas, taxa (vendas ÷ starts).
- **Por tipo de conteúdo**: foto × vídeo × álbum; com texto curto × longo; com link × sem link.
- **Crescimento do canal**: membros entrando/saindo por dia, marcando os dias de post (mostra se post demais derruba membros).
- **Fadiga de mídia**: desempenho da mesma mídia na 1ª, 2ª, 3ª vez que foi usada.

**Relatório com sacadas:**
- Botão "Gerar relatório do período" → página/PDF com números + recomendações.
- Primeira versão com **regras determinísticas** (confiáveis e sem custo): "seus posts das 21h–23h geram 2,3× mais /starts que os das 14h", "vídeos convertem 40% mais que fotos", "15 mídias usadas 3+ vezes no último mês — considere novas", "canal X perdeu 8% dos membros na semana com 5 posts/dia".
- Segunda versão (opcional): mandar os números agregados (sem dados pessoais) para a API do Claude escrever o texto do relatório.
- Opcional: **relatório semanal automático** enviado no Telegram (`Bot.notifyChatId` já existe).

### Coletas necessárias
Fase 0 (eventos, links `p_<post>`, reações, entradas/saídas). Views só com a decisão do MTProto.

---

## Etapa 3 — Biblioteca de mídias

**Hoje:** a biblioteca já filtra por bot e pasta, mostra status de compressão, tenta de novo e exclui. Cada mídia pertence a **um** bot (o file_id do Telegram só vale no bot que importou) e fica no cofre daquele bot.

### Melhorias
- **Filtro por modelo** (Etapa 1) + bot + pasta + tipo + status + "uso".
- **Colunas novas na lista:** modelo, bot, **cofre** (título + status ok/quebrado), tamanho, duração, data, e **"Onde é usada"**:
  - etapas de fluxo (`FlowStep.midiaId`) → "Fluxo: sem_compra, etapa 3";
  - posts (`ChannelPost.mediaIdsJson`) → "Canal Prévias — 3×, último 05/12";
  - mídia do /start (`Bot.startMediaId`).
- **Proteção ao excluir:** se a mídia está numa etapa ativa ou post agendado, avisar e listar onde (hoje excluir pode deixar etapa sem mídia).
- **Contadores de uso** e filtro "não usadas" / "usadas há mais de N dias" (reaproveita a Etapa 2).
- **Pré-visualização** (miniatura): o Telegram devolve `thumbnail` dos vídeos/fotos; dá para gerar uma miniatura privada via `getFile` sob demanda (sem URL pública persistida, mantendo a regra atual de privacidade).
- **Copiar mídia para outro bot da mesma modelo:** como o file_id é por bot, "copiar" = reenviar do cofre A para o cofre B pelo bot B. Hoje é preciso importar de novo do Drive.
- **Tags** livres (ex.: "lingerie", "praia", "prévia") para filtrar e para os insights de conteúdo.
- Performance: paginação no servidor (a rota `/api/media` hoje devolve tudo do bot).

---

## Etapa 4 — Fluxo do bot: detalhamento e insights

**Hoje:** o editor de Cadência monta as etapas por gatilho (`start`, `apos_start`, `sem_compra`, `apos_compra`, `vencendo`, `vencido`) e o motor envia via `FollowUp`. Não existe nenhuma visão de resultado.

### 4.1 Aba "Insights do fluxo" (dentro do bot, e consolidada por modelo)
Filtros: modelo, bot(s), período, gatilho.

**Visão de funil (de cima para baixo):**
```
/start  →  recebeu etapa 1  →  ... etapa N  →  gerou PIX  →  pagou
 1.240        1.198                              312          141
```
- Por etapa: **enviados, falhas, bloquearam o bot logo depois, clicaram em botão, geraram PIX em até X h, pagaram**, receita atribuída.
- **Leads em cada etapa agora**: quantos estão "parados" aguardando a próxima (FollowUps pendentes por etapa) — mostra onde o funil acumula.
- **Etapa que vendeu**: vendas atribuídas pela última etapa enviada antes do PIX (`Order.ultimaEtapaId`). Mostra quais mensagens realmente convertem e quais só geram bloqueio.
- **Taxa de bloqueio por etapa** — a métrica que mais indica mensagem ruim/insistente.

**Resumo geral do período:**
- leads novos, PIX gerados, PIX pagos, **taxa de pagamento do PIX**, receita, ticket médio, order bump aceito (%), upsell/downsell, recuperação de PIX (quanto voltou), tempo médio entre /start e pagamento, comparação com o período anterior (▲▼%).
- Gráficos: vendas por dia, vendas por hora do dia, conversão por origem (qual post/link traz lead que compra).

### 4.2 Visual do fluxo com números
No próprio editor, um modo "ver resultados": cada card de etapa mostra seus números (enviados / PIX / vendas / bloqueios), com cor (verde bom, vermelho ruim). Assim você edita olhando o desempenho.

### 4.3 Coletas necessárias
Fase 0: eventos `flow_enviado`, `flow_falhou`, `bloqueou_bot`, `pix_*`, cliques de botão (`callback_query` já chega), `Order.ultimaEtapaId`.

---

## Sugestões extras (o que eu acrescentaria para inteligência de performance)

1. **Atribuição de origem ponta a ponta** (Fase 0.2/0.3): anúncio/link/post → /start → PIX → venda → renovação. É a base de qualquer decisão de onde investir.
2. **Testes A/B de etapas**: uma etapa com 2 variações de texto/mídia, o motor sorteia 50/50, e o insight mostra qual vende mais. Transforma "acho que" em dado.
3. **Retenção e LTV**: % que renova no `vencendo`/`vencido`, receita total por cliente, churn por plano. Saber quanto vale um lead define quanto pagar por ele.
4. **Alertas automáticos no Telegram**: cofre quebrado, taxa de pagamento do PIX caiu > X% vs. semana passada, canal sem post há N horas, bot bloqueado por muitos leads, gateway com erro.
5. **Relatório diário/semanal automático** por modelo no Telegram (receita, PIX, melhor post, melhor etapa).
6. **Coortes por dia de entrada**: dos leads que entraram na segunda, quantos compraram até o dia 1, 3, 7 — mostra quanto tempo o funil leva para converter e se vale estender a cadência.
7. **Preço/plano**: conversão e receita por plano e por valor — ajuda a testar preço.

---

## Ordem sugerida de execução

| # | Fase | Por quê nesta ordem | Tamanho |
|---|---|---|---|
| 1 | **Fase 0 – rastreamento** | Cada dia sem ela é histórico perdido | M |
| 2 | **Etapa 1 – Modelos** | Todos os filtros seguintes dependem dela | M |
| 3 | **Etapa 4 – Insights do fluxo** | Já há dados (pedidos, envios) + backfill; impacto direto em venda | G |
| 4 | **Etapa 3 – Biblioteca** | Rápida, e o "onde é usada" alimenta a anti-repetição | M |
| 5 | **Etapa 2 – Canais + Insights** | Precisa de algumas semanas de eventos para ter mapa de calor útil | G |
| 6 | Extras (A/B, alertas, relatórios automáticos) | Sobre a base pronta | M cada |

Cada fase vira um commit/PR separado, com migração manual (`up.sql`/`down.sql`), testes no vitest e ferramentas MCP correspondentes.

---

## Decisões pendentes (preciso de você)

1. **Views dos posts:** usar uma conta de usuário do Telegram (MTProto) dedicada para ler visualizações? Sem isso, as métricas de canal são reações + /starts + vendas + entradas/saídas.
2. **Modelo × Funil:** manter separados (recomendado) ou fundir (cada modelo = um funil)?
3. **Um bot pode pertencer a mais de uma modelo?** (assumi que não.)
4. **Relatório com IA** (texto escrito pelo Claude a partir dos números) ou só regras fixas no começo?
5. **"Horários com mais abertura"**: você quer dizer horários em que mais gente abre o bot (/start) ou em que mais gente vê os posts? (O primeiro dá para medir já; o segundo depende da decisão 1.)
