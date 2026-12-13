# HOT Ops: auditoria de UI sem anestesia

> Revisão feita como um diretor de design e engenharia de front-end que já entregou produto no nível de Linear, Stripe e Vercel, e que não se impressiona com tema escuro e cantos arredondados.
> Base: 16 telas abertas no Chrome com dados reais (13/12/2026), depois do redesign `7a82070`, mais métricas tiradas do código.

---

## Veredito

**Nota atual: 5,5/10.** Saímos do "painel gamer de 2019" e chegamos no "template escuro decente". A pele melhorou, mas o esqueleto continua o de um CRUD gerado às pressas. **O redesign mudou a pintura e não mudou a arquitetura da experiência.** O Dashboard e Transações parecem de um produto, e as outras 20 telas parecem um formulário de admin com tema bonito por cima.

O que impede o 10/10 não é cor. É:
1. **Cada tela é "formulário à esquerda, lista de cards à direita".** É o padrão em Bots, Planos, Funil, Disparos, Membros, Modelos, Canais e Biblioteca. Isso é layout de protótipo, não de produto.
2. **A tela mais importante da ferramenta (o editor de fluxo) está escondida no fim da página de Bots**, embaixo de um tutorial e de um formulário de cadastro.
3. **Não existe feedback.** São 21 `alert()`/`confirm()`/`prompt()` nativos do navegador, 8 telas com "Carregando..." em texto cru e 8 inputs de arquivo sem estilo ("Escolher arquivo · Nenhum arquivo escolhido").
4. **Os componentes novos quase não foram adotados.** `Badge`, `EmptyState`, `Skeleton` e `Segmented` aparecem em **uma** tela. O resto continua com HTML solto.

---

## 1. Problemas sistêmicos (aparecem em todo lugar)

### 1.1 Arquitetura de layout: o "formulário eterno"
Oito telas abrem com um **formulário de criação ocupando metade da largura, aberto o tempo todo**, mesmo quando o uso real é consultar e editar o que já existe. Em Membros, o formulário "Liberar acesso" tem 7 campos, e a lista ao lado diz só "Nenhum membro neste filtro". Em Disparos é o mesmo: um formulário gigante ao lado de "Nenhum disparo".
- **Problema:** criar é raro e consultar é constante, e o layout privilegia o raro.
- **Correção:** a lista vira a página inteira (tabela densa), e criar passa a ser um botão "Novo …" no cabeçalho que abre um **painel lateral (sheet)**, que é o padrão Linear/Stripe.

### 1.2 Tutoriais estacionados no topo
Bots e Canais abrem com um bloco de 6 passos ("Como criar o bot", "Como criar e vincular o canal") que empurra o conteúdo real para baixo da dobra. O usuário veterano paga esse imposto em toda visita.
- **Correção:** um onboarding em estado vazio (só aparece quando não há bots ou canais) e um link discreto "Como funciona?" no cabeçalho que abre o guia num sheet.

### 1.3 Zero feedback de sistema
| Hoje | Deveria ser |
|---|---|
| `alert("Salvo")` e `confirm("Excluir?")` nativos (21 ocorrências) | Toasts não bloqueantes + diálogo de confirmação próprio, com o nome do item e um botão vermelho |
| "Carregando...", "Montando o relatório...", "Atualizando..." (8 telas) | Skeletons com a forma do conteúdo final |
| Botões que não mostram progresso | `loading` no próprio botão (o componente já existe e está sendo ignorado) |
| Sucesso silencioso | Toast "Plano salvo" com ação "Desfazer" quando fizer sentido |

### 1.4 Hierarquia de botões quebrada
Nos cards de Bots há **6 botões do mesmo peso** ("Editar fluxo · Nome · Cofre · Foto · Pausar · Excluir") quebrando em duas linhas. Nos cards de Planos e Canais é o mesmo. **Quando tudo é botão, nada é ação.**
- **Correção:** uma ação primária visível ("Editar fluxo"), as outras num menu "⋯" (dropdown), e "Excluir" sempre por último no menu, em vermelho, com confirmação.

### 1.5 Tipografia indisciplinada
O código usa **13 tamanhos de fonte** (10, 11, 12, 13, 15, 22 e 26px, mais xs, sm, lg, xl, 2xl, 3xl) e **15 opacidades de branco** (de 20% a 90%, de 5 em 5). Isso é ruído, não escala.
- **Correção:** escala fechada de **5 tamanhos** (11 / 13 / 14 / 16 / 28) e **4 níveis de texto** (`text-primary` 95%, `text-secondary` 65%, `text-tertiary` 45%, `text-disabled` 30%), viram tokens e um lint bloqueia o resto.

### 1.6 Densidade e ritmo
- Os cards de lista (Planos, Bots, Conversas) têm metadado em 3 linhas quebradas, como "R$ 27,90 · 3650d · one_time · manual · Thayna Black 😈". É **dado técnico cru** (`one_time`, `manual`, `channel`), que deveria ser badge ou coluna.
- Rótulos em inglês vazando para a interface: as abas de Membros dizem **"active / expired / revoked"**, e os tipos aparecem como "one_time" e "order_bump".
- Seções separadas só por espaço, sem divisores ou títulos consistentes; o olho não sabe onde termina um bloco.

### 1.7 Componentes nativos sem tratamento
- `<input type="file">` cru (8 lugares), o elemento mais feio da web, dentro do editor de fluxo.
- `<select>` nativo para tudo, até para escolher **mídia** ("11. mostrando.mp4 · vídeo") sem miniatura. Escolher vídeo sem ver o vídeo é inaceitável.
- Checkbox nativo ("Mostrar desativados", "Ativa").

### 1.8 Navegação
- **22 itens** na sidebar, em 4 grupos; a sidebar rola até no desktop de 671px de altura e esconde "Planos" e o "Sair".
- Há 3 telas de analytics separadas (Estatísticas, Insights do fluxo, Insights de canais), além de Relatório e Dashboard. São 5 lugares para "como estou indo?".
- "Estatísticas" é literalmente o Dashboard com menos informação. **Deveria ser removida.**
- Não há busca nem atalho de teclado para pular entre telas.

### 1.9 Bugs visuais encontrados
- **Erro de hidratação** do React na Sidebar (`/channels/insights`, console): o HTML do servidor difere do cliente. Provavelmente é resquício de hot-reload, mas precisa ser confirmado em build de produção.
- Telas de insights ficam **~10 s em "Carregando..."** sem nenhum esqueleto; parecem quebradas.
- O indicador do Next (dev) cobre o "Sair"; isso só acontece em dev, mas mostra que o rodapé da sidebar não tem respiro.
- O seletor de modelo recarrega a página inteira (`window.location.reload()`), com flash branco e perda de estado.
- Layout de celular não verificado. Os formulários em grid de 2 colunas (`lg:grid-cols-2`) quase certamente ficam espremidos em telas médias.

---

## 2. Tela a tela

| Tela | Nota | O que dói | Como fica impressionante |
|---|---|---|---|
| **Login** | 8 | Ok. Falta "mostrar senha" e o Enter não dá feedback além do botão. | Ícone de olho na senha, mensagem de erro com animação de shake sutil. |
| **Dashboard** | 7 | 8 KPIs com o mesmo peso, sem comparação nem tendência; "R$ 0,00" não diz nada sem contexto. Os atalhos são genéricos e iguais para sempre. | KPI principal com **sparkline de 7 dias e delta vs. ontem**, gráfico de faturamento por hora, **feed "Agora"** (últimos PIX pagos, novos leads, falhas de entrega) e **checklist de saúde** (cofre quebrado, bot pausado, fluxo sem mídia). |
| **Transações** | 7 | Boa base. Falta busca, período, exportação, detalhe do pedido e o contador "6 pedidos" está solto. | Busca por @usuário, filtro de período, linha clicável que abre **sheet com timeline do pedido** (gerado, pago, entregue), botão CSV. |
| **Bots** | 3 | Tutorial no topo, formulário de criação fixo, 6 botões iguais por card, **editor de fluxo escondido no fim da página**. | Bots viram **lista/grade de cards limpos** (foto, nome, status, KPIs de 7 dias). Clicar abre `/bots/[id]` com abas **Fluxo · Planos · Canais · Configurações**. "Novo bot" num sheet. |
| **Editor de fluxo** | 4 | Lista de 97 etapas numa coluna estreita com scroll interno; filtros em 6 pílulas quebrando linha; o editor é um formulário longo; seletor de mídia sem prévia; input de arquivo cru. | **Timeline vertical** com marcadores de tempo (0 min, 20 min, 1 h...) agrupada por gatilho, **pré-visualização ao vivo no estilo Telegram** ao lado do editor, seletor de mídia em grade com miniaturas, salvar com ⌘S e indicador "salvo há 3 s". |
| **Canais** | 4 | Tutorial no topo, link "Ver insights" em verde solto no cabeçalho, cards com 5 botões, "Cadência" em botão branco brigando com os outros. | Tabela de canais (foto, membros, crescimento 7d, próximo post, status do cofre) e uma **agenda visual de posts** (calendário semanal). |
| **Biblioteca** | 5 | Upload ok, mas a biblioteca à direita mostra **só texto** ("videos · 45 · 22 prontos · 1 comprimindo · 22 erro"); 22 erros sem destaque nem ação. | Grade de miniaturas com hover para play, filtros por status, **erros em vermelho com "Reprocessar"**, seleção múltipla e arrastar para pastas. |
| **Planos** | 4 | Formulário de 10 campos fixo, cards com metadado técnico cru ("one_time · channel"), "Mostrar desativados" solto. | Tabela: nome, preço, duração, entrega (badge), vendas 30d, status (toggle). Edição em sheet com prévia de "como aparece no bot". |
| **Funil / Ofertas** | 4 | "Order Bump / Upsell / Renovação" como 4 cards vazios repetindo "Nenhuma sequência configurada". | **Diagrama de funil horizontal**: Plano → Order bump → Upsell/Downsell → Renovação, com taxa de conversão em cada seta. Cada nó clicável. |
| **Membros** | 3 | Abas em inglês ("active / expired / revoked"), formulário enorme com a lista vazia ao lado. | Tabela com busca, vencimento em barra de progresso, badges, ação em massa (renovar, remover). |
| **Conversas** | 5 | A lista mostra IDs numéricos (9052949855) sem avatar nem nome; o painel direito fica vazio com "Selecione uma conversa". | Inbox de verdade: avatar com iniciais, nome, último texto, badge de status do PIX, **não lidas em negrito**, painel com bolhas estilo Telegram e uma coluna de contexto (pedidos, plano, membros). |
| **Disparos** | 4 | Formulário gigante ao lado de "Nenhum disparo". | Lista/calendário de campanhas com estado vazio ilustrado; criação em sheet com **prévia ao vivo** e contagem estimada de público. |
| **Entregas** | 4 | Frase longa de explicação no topo, ações "Reaplicar em 0 / Remover acesso" desabilitadas sem explicação, "Carregando pagantes..." em texto. | Regra apresentada como uma **frase editável** ("Quem pagar [Pack Só Seu] entra em [canal] por [3650] dias"), já existe parcialmente; e lista de pagantes com skeleton. |
| **Modelos** | 6 | Boa ideia (cor por modelo). A tabela "Bots e modelos" com select por linha é ok, mas os chips "@bot ×" encostam. | Card por modelo com avatar colorido, KPIs, bots como avatares empilhados. |
| **Insights (fluxo e canais)** | 5 | Conteúdo rico, mas ~10 s em "Carregando..."; as "Sacadas" usam ícones "!" e "i" desenhados à mão; 6 KPIs apertados. | Skeleton imediato, sacadas como **cards de insight com severidade e ação** ("Agendar post", "Adicionar link"). |
| **Relatório** | 5 | "Montando o relatório..." e nada mais por segundos. | Skeleton do relatório e layout de impressão com capa. |
| **Estatísticas** | 2 | Redundante com o Dashboard; texto de "funil operacional" solto em um card. | **Remover** e redirecionar para o Dashboard. |

---

## 3. Visão: como deixar impressionante

### Norte
> **"Abrir o HOT Ops tem que ser como abrir o app do banco depois de um dia bom: em 2 segundos você sabe quanto vendeu, o que está quebrado e o que fazer agora."**

### Pilares
1. **Dado primeiro:** toda tela começa pela informação, não pelo formulário.
2. **Uma ação primária por tela**, e o resto em menus.
3. **Feedback em tudo:** skeleton, toast, otimismo (a UI atualiza antes do servidor responder).
4. **Prévia ao vivo:** o que você escreve aparece como no Telegram.
5. **Teclado:** ⌘K para tudo, ⌘S para salvar, Esc para fechar.

---

## 4. Plano de execução

### Onda 1: Fundação de interação (maior impacto, 2–3 dias)
| # | Entrega | Detalhe |
|---|---|---|
| 1.1 | **Toaster** | `toast.success/error/promise`, canto inferior direito, empilhável, 4 s. Substitui os 21 `alert()`. |
| 1.2 | **ConfirmDialog** | Modal próprio com foco preso, Esc, nome do item e botão destrutivo. Substitui `confirm()`/`prompt()`. |
| 1.3 | **Sheet (painel lateral)** | 480px à direita, overlay, Esc, rolagem interna, rodapé fixo com "Cancelar / Salvar". É a base de todos os "Novo …". |
| 1.4 | **DropdownMenu** | Menu "⋯" para ações secundárias dos cards e das linhas de tabela. |
| 1.5 | **DataTable** | Cabeçalho fixo, ordenação, busca, linha clicável, estado vazio e skeleton embutidos. |
| 1.6 | **FileDrop** | Substitui os 8 `input type=file` crus. |
| 1.7 | **Escala tipográfica e de texto em tokens** | 5 tamanhos e 4 níveis de texto; migrar com codemod. |
| 1.8 | **Seletor de modelo sem reload** | Usar `router.refresh()` com o estado no contexto, sem flash. |

### Onda 2: Reestruturar as telas (4–6 dias)
| # | Entrega |
|---|---|
| 2.1 | **Bots → `/bots/[id]`** com abas Fluxo · Planos · Canais · Configurações; a lista de bots vira uma grade limpa. |
| 2.2 | **Editor de fluxo novo:** timeline agrupada por gatilho, editor e **prévia Telegram** lado a lado, seletor de mídia com miniaturas, ⌘S e autosave. |
| 2.3 | **Planos, Membros, Disparos, Canais, Ofertas:** tabela + "Novo" em sheet (sai o formulário fixo). |
| 2.4 | **Tutoriais → estados vazios** e um link "Como funciona?". |
| 2.5 | **Conversas** como inbox: avatares, não lidas, bolhas, coluna de contexto do cliente. |
| 2.6 | **Biblioteca** em grade de miniaturas com status e "Reprocessar" nos erros. |
| 2.7 | Traduzir os rótulos técnicos crus (active, one_time, order_bump...) com um dicionário único de rótulos. |

### Onda 3: Camada "uau" (3–4 dias)
| # | Entrega |
|---|---|
| 3.1 | **Dashboard vivo:** sparklines, delta vs. ontem, gráfico por hora, feed "Agora", checklist de saúde da operação. |
| 3.2 | **Paleta de comandos ⌘K:** navegar, criar ("novo plano"), buscar pedido por @usuário, trocar de modelo. |
| 3.3 | **Funil visual** com conversão por etapa. |
| 3.4 | **Unificar analytics:** Dashboard (hoje) + Insights (período, com abas Fluxo e Canais) + Relatório (imprimir). Estatísticas sai. |
| 3.5 | **Microinterações:** números que contam ao mudar, transição entre abas, hover com elevação de 1px, toggle animado. |
| 3.6 | **Sidebar recolhível** (só ícones, 64px) com tooltip e os grupos colapsáveis lembrados. |

### Onda 4: Acabamento de padrão mundial (contínuo)
- **Acessibilidade:** contraste AA em todo texto ≥ 45%, foco visível testado, `aria-live` nos toasts, tabelas com `scope`.
- **Celular:** testar todas as telas a 375px; tabelas viram listas empilhadas; sheets viram tela cheia.
- **Performance percebida:** dados com cache por tela (SWR ou `use` + cache), navegação sem esperar fetch, prefetch nos links da sidebar.
- **Consistência garantida:** regras de lint proibindo hex soltos, `text-white/NN` fora da escala e `alert()`.
- **Revisão visual:** capturas automáticas das 20 telas (Playwright) a cada mudança, para não regredir.

---

## 5. Critérios de "10/10" (como saber que chegou lá)
- [ ] Nenhum `alert/confirm/prompt` no código.
- [ ] Nenhuma tela mostra "Carregando..." em texto.
- [ ] Toda tela tem **uma** ação primária, e as outras ficam em menu.
- [ ] Nenhum formulário de criação fica fixo na página.
- [ ] Editor de fluxo com prévia Telegram e abre a etapa em menos de 100 ms.
- [ ] ⌘K funciona em qualquer tela.
- [ ] Todas as telas são utilizáveis a 375px.
- [ ] No máximo 5 tamanhos de fonte e 4 níveis de texto no código.
- [ ] Console limpo (sem erro de hidratação) em build de produção.

**Recomendação de ordem:** comece pela Onda 1 (toasts, sheet, menu "⋯", DataTable). Sozinha ela muda a sensação do painel inteiro e destrava todas as outras. Depois ataque **Bots + Editor de fluxo** (2.1 e 2.2), que é onde você passa a maior parte do tempo.
