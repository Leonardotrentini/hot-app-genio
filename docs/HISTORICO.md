# Histórico de alterações

Registro para continuar o projeto em qualquer PC. A entrada mais nova fica no topo. Não edite entradas antigas e não inclua segredos.

Formato:

```
## AAAA-MM-DD: título curto
- **O que mudou:** resultado para quem usa e arquivos principais
- **Por quê:** motivo ou decisão
- **Testes:** o que foi rodado e o resultado
- **Pendente:** próximos passos, migração ou variável nova (ou "nada")
```

---

## 2026-12-23: senha de exemplo fora do repositório
- **O que mudou:** o README não mostra mais uma senha de login, e `scripts/smoke-e2e.ts` exige `ADMIN_PASSWORD` em vez de usar uma padrão. Comando novo `scripts/trocar-senha.ts`: troca a senha de um usuário do painel, digitada na hora e sem aparecer na tela.
- **Por quê:** a senha de exemplo do README, que é público, funcionava no banco de produção.
- **Testes:** comando testado num PostgreSQL local (troca certa, senhas diferentes, senha curta, e-mail que não existe); `npm test` e `npx tsc --noEmit` sem erros.
- **Pendente:** trocar a senha em produção com o comando novo. A antiga continua no histórico do Git, então só a troca resolve. O `ADMIN_PASSWORD` do `.env` de cada PC também precisa mudar: `db:seed` grava essa senha no banco. Sessões abertas valem por até 7 dias, a menos que o `AUTH_SECRET` seja trocado.

## 2026-12-23: Radar, a biblioteca de operações do mercado
- **O que mudou:** área nova em Visão geral → Radar, com galeria, filtros, kanban por status e ficha (links, funil, planos, dois scores com o motivo de cada nota, histórico, análise e prints). Regras em `src/lib/radar`, rotas em `/api/radar`, telas em `src/app/(dashboard)/radar` e `src/components/radar`. MCP 1.21.0: `radar_listar`, `radar_ver`, `radar_criar`, `radar_atualizar` e `radar_registrar_medicao`. Foto e prints num bucket privado novo (`radar`), com links temporários.
- **Regras:** pesos e faixas do score só em `src/lib/radar/config.ts`. Crescimento compara a última medição com a mais próxima de 30 dias antes (mínimo de 7), cada rede com ela mesma. Campo vazio usa o último valor conhecido; no engajamento, todos os números são da mesma medição. Com anúncios ativos em zero, os dias no ar de medições anteriores não contam. Critério com dado parcial mantém o peso no score e reduz a confiança. Link repetido em outra operação só avisa. Medição errada é desconsiderada, nunca apagada, e operação só se arquiva. O servidor não acessa os links.
- **Por quê:** decidir com critério quem modelar e com quem fazer parceria.
- **Testes:** `tests/radar-score.test.ts` e `tests/radar.test.ts` (35 novos); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Migração aplicada, desfeita e comparada com o schema num PostgreSQL local. Telas conferidas no navegador com dados falsos, no computador e no celular. Envio de imagens testado com um Storage simulado, não no Supabase real.
- **Pendente:** enviar uma foto e um print no painel publicado, para confirmar as imagens no Supabase real. A migração `2026-12-23_radar` (quatro tabelas novas) já foi aplicada em produção. Sem variável nova.

## 2026-12-23: recuperação de PIX com 30 etapas e mídia da Biblioteca no editor
- **O que mudou:** a recuperação aceita até 30 etapas (era 10) no painel, na API e no MCP (1.20.0); o limite é `MAX_ETAPAS` em `src/lib/recuperacao-editor.ts`. No editor, cada etapa mostra a miniatura da mídia (no vídeo, um quadro com ▶ e a duração), a pasta e o nome, com "Escolher da Biblioteca", "Trocar", "Enviar arquivo" e "Remover", e avisa "Também usada em: …" quando a mídia se repete na recuperação, no fluxo ou no /start. O seletor é o `midia-picker` das outras telas, que também ganhou a miniatura e o filtro por pasta de cima ("previas" mostra "previas/start").
- **Cron de 1 minuto:** atendia 40 envios por rodada, um de cada vez. No teste com 60 pessoas gerando PIX juntas, cada uma recebia 18 das 25 mensagens antes de vencer. Agora atende 5 pessoas ao mesmo tempo, por até 50 s por rodada (`src/lib/followups.ts`). A mensagem adiada guarda o horário original, para a seguinte não passar na frente e o desconto não voltar atrás. O cron de 5 minutos faz só um reforço de 15 s. O resto não mudou: uma conversa por pessoa e 1 min entre mensagens.
- **Quadro do vídeo:** o Telegram não faz capa de vídeo que chega pela importação. Os do Drive usam a miniatura do próprio Drive, guardada no bucket privado na primeira vez (`miniaturaDrive`, em `src/lib/media/sources.ts`); nos outros sem capa, até 20 MB, o navegador mostra o primeiro quadro.
- **Salvar não apaga mídia:** só "Remover", "Trocar" ou "Enviar arquivo" tiram a mídia de uma etapa. Se a recuperação mudou no MCP ou em outra aba depois que a tela abriu, o salvar é recusado e pede para recarregar. "Copiar de outro bot" não traz a mídia da Biblioteca, que só vale no bot de origem.
- **Por quê:** a etapa com mídia escolhida pelo MCP aparecia como se não tivesse nenhuma.
- **Testes:** `tests/recuperacao-editor.test.ts` (12 novos) e 4 em `tests/conversa-unica.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Tela conferida no navegador com imagens de teste, no computador e no celular. O primeiro commit (`b44ee42`) subiu com 2 testes antigos estourando o tempo limite de 5 s com a máquina carregada (na versão anterior também); o limite passou para 20 s em `vitest.config.ts`.
- **Pendente:** nada. Sem migração nem variável nova. Enquanto a recuperação tiver etapa por sair, o fluxo `sem_compra` fica calado para a pessoa (regra que já existia): sequência mais longa, silêncio mais longo.

## 2026-12-22: rastreamento sem testes e sem PIX repetido
- **O que mudou:** contas de teste (`INSIGHTS_TEST_IDS`, a mesma lista de "Excluir testes") não geram evento nenhum, nem na API de Conversões nem no webhook. O InitiateCheckout sai no máximo uma vez a cada 24 h por lead e bot. Purchase continua um por pedido pago. O que não sai fica em "Últimos disparos" como "Ignorado: teste" ou "Ignorado: repetido" (`destino` = `ignorado` em `tracking_logs`). O IP vai como veio do clique, IPv4 ou IPv6, e é descartado se não for um IP válido; clique de outra pessoa não empresta IP, navegador nem anúncio. Código em `src/lib/tracking.ts`, `src/lib/contas-teste.ts` e `src/app/go/[slug]/route.ts`.
- **Regras:** a janela de 24 h conta do último InitiateCheckout aceito pelo Meta; o ignorado não a renova e a recusa não a abre. Na tabela por anúncio, a coluna PIX continua contando todos os pedidos, menos os de teste.
- **Por quê:** testes e PIX repetidos inflavam os números que o Meta usa para otimizar os anúncios.
- **Testes:** `tests/tracking-regras.test.ts` (13 novos); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo.
- **Pendente:** o aviso do Meta sobre IPv6 deve continuar. O painel e a LP estão em `vercel.app`, que só atende por IPv4: nenhum dos 1.577 cliques da semana chegou com IPv6. Só muda com um domínio próprio atrás de um serviço que receba IPv6 e repasse o IP do visitante. Sem migração nem variável nova.

## 2026-12-22: Insights do fluxo mostra quem parou de interagir
- **O que mudou:** na aba Leads novos, "Saíram aqui" virou "Bloquearam aqui" (mesma conta) e a tabela ganhou "Interagiram" (nº e % de quem chegou) e "Pararam de interagir aqui". Na barra, "Na cadência" foi dividida em "ativo" e "sem interagir". Entre "Viram a oferta" e "Geraram Pix", o funil mostra quantos bloquearam, pararam de interagir e seguem ativos. Contas em `src/lib/flow-jornada.ts`; a consulta nova está em `carregarDados` (`src/lib/flow-insights.ts`).
- **Regras:** interação é toque em botão ou mensagem do lead (inclui foto e áudio), lida das mensagens recebidas em Conversas; gerar Pix também conta, menos na coluna "Interagiram". /start não conta. "Pararam de interagir aqui" é a etapa da última interação de quem não bloqueou, mesmo que recente, e quem nunca interagiu fica em "ao entrar": por isso pararam + bloquearam = entraram. Na barra e no funil, ativo é quem interagiu nas últimas 24 h.
- **Por quê:** só o bloqueio aparecia, e não dava para ver quem ficou em silêncio.
- **Testes:** 6 novos em `tests/flow-painel.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Tela conferida no navegador.
- **Pendente:** nada. Sem migração nem variável nova.

## 2026-12-22: carência do horário de silêncio
- **O que mudou:** cada bot pode ter "silêncio só depois de X horas do /start" (0 = como antes). Etapas `sem_compra` e `apos_start` com menos de X horas do /start saem no horário normal, mesmo no silêncio; de X horas em diante, esperam o fim dele. Fica em Bots → bot → Configurações, num cartão novo que também mostra e edita o horário de silêncio (antes só dava pelo MCP), e em `definir_horario_silencio` (`carenciaHoras`). Regra em `silencioSegura` (`src/lib/flow-steps.ts`), usada ao agendar e ao enviar.
- **O que não mudou:** start, recuperação de PIX, auto-resposta, `apos_compra`, x1 e `vencendo`/`vencido`.
- **Por quê:** quem entra no fim da tarde perdia as mensagens da primeira madrugada, que chegavam atrasadas de manhã.
- **Testes:** 4 novos em `tests/conversa-unica.test.ts` (carência de 24 h com silêncio 02:00–07:00) e 1 em `tests/funil.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Cartão conferido no navegador com dados falsos.
- **Pendente:** a migração `2026-12-22_carencia_silencio` (coluna `quietGraceHours` em `Bot`) já foi aplicada em produção. Quem já estava na fila quando a carência for ligada mantém os horários antigos. Sem variável nova.

## 2026-12-22: Conversas com filtro por bot
- **O que mudou:** a tela Conversas ganhou o seletor "Todos os bots", que combina com Todos / PIX pendente / PIX expirado / Pago e respeita a modelo escolhida. Ao trocar de bot, uma conversa aberta de outro bot é fechada. A lista agora avisa quando está carregando, vazia ou com erro. Arquivos: `src/app/(dashboard)/conversations/page.tsx`, `src/app/api/conversations/route.ts`.
- **Correções:** ao trocar de filtro, a resposta atrasada do filtro anterior podia cobrir a lista ("PIX pendente" mostrando quem não tem PIX). E o filtro de PIX agora vale por bot: antes, quem gerou PIX em um bot aparecia também pela conversa em outro.
- **Por quê:** pedido para separar as conversas de cada bot.
- **Testes:** `tests/conversas-filtro.test.ts` (4 novos); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Tela conferida no navegador com dados falsos, no computador e no celular.
- **Pendente:** nada. Sem migração nem variável nova.

## 2026-12-22: Insights do fluxo mostra onde cada lead parou
- **O que mudou:** a página foi refeita. No topo: Entraram → Viram a oferta → Geraram Pix → Pagaram, com quantos saíram entre um e outro, o maior vazamento em uma frase e a situação atual de cada lead. A cadência mostra só as etapas já alcançadas, separa Início e Sem compra, e deixa compra, vencendo e vencido na aba Clientes. Há também recuperação de Pix por mensagem, lista de leads ao clicar em qualquer número (com link para a conversa) e atualização a cada 60 s quando o período inclui hoje. Filtro Hoje (padrão) / Ontem / 7 / 30 dias / Datas, guardado no link. Contas em `src/lib/flow-jornada.ts` (sem banco), consultas em `painelFluxo` (`src/lib/flow-insights.ts`), lista em `GET /api/flow-insights/leads`.
- **Regras:** "Entraram" são leads únicos com /start no período (por bot), sem testes, e todo o resto é contado sobre eles, da entrada até agora. "Saíram aqui" é bloqueio, pela última etapa recebida. Quem bloqueou e voltou não conta como saída. Pix e vendas ficam na etapa anterior ao primeiro Pix do lead. Quem gerou Pix pelo botão de planos conta como quem viu a oferta. Etapa apagada do fluxo aparece como linha própria, com o horário aproximado.
- **Por quê:** a tela dava três totais de entrada diferentes, "Aguardando" repetia o mesmo lead em todas as etapas futuras e o período personalizado travava. O "Aguardando" foi corrigido também no MCP (`insights_fluxo`) e no editor de fluxo.
- **Testes:** `tests/flow-painel.test.ts` (21 novos); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Totais conferidos com um SQL à parte no banco de produção (só leitura). Tela conferida no navegador, no computador e no celular.
- **Pendente:** variável nova `INSIGHTS_TEST_IDS` (IDs do Telegram usados em teste, separados por vírgula), já cadastrada na Vercel (Production): sem ela, os testes entram na conta e a tela avisa. O MCP e o Relatório continuam contando o movimento do período, com testes, então podem diferir da página. Sem migração.

## 2026-12-22: post que não sai do canal continua na lista
- **O que mudou:** ao apagar um post enviado, ele só some do histórico se saiu mesmo do canal. Se o Telegram recusar, ou se o post for antigo e sem id, ele continua na lista com o motivo, e a tela oferece "Já apaguei, tirar da lista" (`soHistorico` no `DELETE /api/channel-posts`). As mensagens são apagadas uma a uma, porque `deleteMessages` pula em silêncio as que não encontra. Arquivos: `src/lib/channel-posts.ts`, `src/app/(dashboard)/channels/page.tsx`.
- **Por quê:** posts apagados no painel continuavam no canal sem ninguém perceber.
- **Testes:** `tests/channel-history.test.ts` atualizado; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo da tela de Canais. Tela conferida no navegador com dados falsos. Não testado num canal de verdade.
- **Pendente:** os posts que já sumiram do histórico precisam ser apagados à mão no Telegram. Sem migração nem variável nova.

## 2026-12-22: editar também os posts antigos, pelo link
- **O que mudou:** posts enviados antes de o painel guardar o id da mensagem ganharam o botão de editar. Na primeira vez, a pessoa cola o link do post no Telegram; o servidor confere canal, mídia e hora de envio (por uma cópia encaminhada ao cofre e apagada em seguida), guarda o id e abre a edição (`vincularPostPeloLink` em `src/lib/editar-enviado.ts`, `POST /api/channel-posts/vincular-link`).
- **Por quê:** o botão não aparecia nos posts de 11/12, e o Telegram não informa ao bot o id de mensagens antigas.
- **Testes:** 4 novos em `tests/editar-enviado.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo da tela de Canais. Tela conferida no navegador com dados falsos. Não testado num canal de verdade.
- **Pendente:** não vale para álbum antigo; o bot precisa de cofre. No MCP, o post antigo precisa ser liberado antes pelo painel. Sem migração nem variável nova.

## 2026-12-22: auto-resposta quando o lead escreve no bot
- **O que mudou:** quem escreve um texto no bot recebe uma mensagem curta com os botões dos planos ativos. Com PIX pendente, recebe como pagar no copia e cola e os botões Copiar PIX e Já paguei do PIX dele. No máximo uma a cada 30 minutos por lead. Fica desligada até o bot ter um texto: painel, em Bots → bot → Configurações → Auto-resposta, ou `textoAutoResposta` e `textoAutoRespostaPix` em `atualizar_bot` (MCP). Aparece em Conversas com `[auto-resposta]`. Código em `src/lib/auto-resposta.ts`.
- **Por quê:** quem escrevia ficava sem resposta. Ela usa um tipo próprio na fila (`auto_resposta`), então não pula nem atrasa etapas. Para manter 1 minuto entre mensagens, é ela que espera (`vagaNaConversa` em `src/lib/conversa.ts`): sai na hora se ninguém falou no último minuto e nada sai no próximo; sem vaga em 10 minutos, não sai. Durante a recuperação, os planos vão com o desconto que o lead já recebeu.
- **Testes:** `tests/auto-resposta.test.ts` (18); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Não testado com um lead de verdade, e o cartão do painel não foi conferido no navegador.
- **Pendente:** escrever o texto em cada bot que for usar. A migração `2026-12-22_auto_resposta` (duas colunas novas em `Bot`) já foi aplicada em produção. Sem variável nova.

## 2026-12-22: mudar a legenda de um post já enviado
- **O que mudou:** o botão "Trocar mídia" virou "Editar legenda e mídia" (ou só "Editar legenda" em álbum e post de texto): muda a legenda, a mídia ou as duas no mesmo post do canal. Os links do bot levam o código do post, os botões ficam, e a tela avisa se a legenda perdeu o link. `trocar-midia` virou `editar-enviado` (`src/lib/editar-enviado.ts`, `POST /api/channel-posts/editar-enviado`). MCP 1.19.0: `editar_post_enviado` no lugar de `trocar_midia_post`.
- **Por quê:** a foto nova nem sempre combina com o texto que estava no post.
- **Testes:** 7 novos em `tests/editar-enviado.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo da tela de Canais. Tela conferida no navegador com dados falsos. Não testado num canal de verdade.
- **Pendente:** em álbum, o texto não pode passar do limite de 1024 para o outro lado. Post enviado antes de o painel guardar o id da mensagem continua sem edição. Sem migração nem variável nova.

## 2026-12-22: trocar a mídia de um post já enviado
- **O que mudou:** no histórico de Canais, os posts enviados com uma foto ou um vídeo têm "Trocar mídia". A mídia nova (Biblioteca ou computador) entra no mesmo post, com o mesmo texto, link rastreado e botões (`src/lib/trocar-midia.ts`, `POST /api/channel-posts/trocar-midia`). Antes da troca, a mídia antiga é copiada para o cofre e entra na Biblioteca, pasta `trocadas`; se não der para guardar, nada muda. MCP 1.18.0: `trocar_midia_post`.
- **Por quê:** pôr fotos entre os vídeos já postados. O Telegram não deixa mudar a ordem nem inserir posts no meio.
- **Testes:** 6 novos em `tests/trocar-midia.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo da tela de Canais. Tela conferida no navegador com dados falsos. Não testado num canal de verdade.
- **Pendente:** não vale para álbum, post só de texto nem post enviado antes de o painel guardar o id da mensagem. Texto mudado à mão no Telegram volta ao que está no painel. Sem migração nem variável nova.

## 2026-12-22: posts do canal aparecem como no Telegram
- **O que mudou:** em Canais, a Cadência, o Editar e o Reprogramar mostram o post como ele chega no canal: foto do canal, mídia ou álbum, texto, botões e hora, mudando enquanto a pessoa edita. O histórico ganhou o modo "Telegram", com os posts de um canal em sequência, e "Ver como no Telegram" em cada post da lista. A prévia segue as regras do envio (`src/lib/previa-post.ts`: botões do álbum em mensagem à parte, texto acima de 1024 separado) e avisa quando o Telegram recusaria o texto. Componente em `src/components/telegram-canal.tsx`; foto do canal em `GET /api/channels/[id]/photo`. `ensureBotStartMention` foi para `src/lib/tg-html.ts`, no lugar de `telegramHtmlPreview`, que saiu. Links soltos, @usuario e #hashtag ficam azuis também nas prévias dos bots. A tela de Canais não passa mais da largura do celular.
- **Por quê:** conferir o post antes de publicar sem abrir o Telegram.
- **Testes:** 7 novos em `tests/previa-post.test.ts` e `tests/foto-canal.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo de `setState` em efeito nessa tela. Tela conferida no navegador com dados falsos, no computador e no celular; falta ver com mídias e foto de canal reais.
- **Pendente:** o cartão de link do Telegram não é reproduzido, só avisado. Vídeo acima de 20 MB mostra só a capa. Sem migração nem variável nova.

## 2026-12-22: mensagens do start saem 24 horas por dia
- **O que mudou:** o horário de silêncio do bot não segura mais as etapas do gatilho `start` (`src/lib/flow-steps.ts`). As outras etapas do fluxo (`sem_compra`, `apos_start`, `apos_compra`, `vencendo`, `vencido`, `x1`) continuam esperando o fim dele. Textos do editor de Cadência e do MCP atualizados.
- **Por quê:** quem chamava o bot de madrugada recebia só as boas-vindas e só via os planos de manhã.
- **Testes:** 1 novo em `tests/conversa-unica.test.ts` (start à 01:00); `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo.
- **Pendente:** etapas do start que já estavam na fila antes da publicação saem no horário em que foram marcadas (fim do silêncio). Sem migração nem variável nova.

## 2026-12-21: código PIX aparece uma vez só e o botão copia na hora
- **O que mudou:** (1) "Copiar PIX" agora copia o código direto (`copy_text` do Telegram, `src/lib/pix-botao.ts`), sem mandar outra mensagem. (2) Ao gerar o PIX, o código, o prazo e os botões vão numa mensagem só, depois do QR, com "Copiar" em primeiro. (3) Os lembretes não repetem mais o código embaixo. Código com mais de 256 caracteres não cabe no botão e segue o jeito antigo. Botões de mensagens já enviadas continuam mandando o código.
- **Por quê:** o mesmo código aparecia várias vezes na conversa e os leads se perdiam.
- **Testes:** 2 novos e 2 ajustados em `tests/pix-pendente.test.ts` e `tests/recuperacao-midia.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Falta testar no celular.
- **Pendente:** aplicativo do Telegram muito antigo pode não ter o botão que copia; nele, o código continua na mensagem do PIX. Sem migração nem variável nova.

## 2026-12-21: plano vencido não é liberado de novo de graça
- **O que mudou:** a reentrega automática (`retryMissingDeliveries` em `src/lib/payment-sync.ts`) só refaz a entrega que falhou. Se o acesso já cobriu o tempo comprado, não libera de novo, tenha vencido, saído ou sido removido.
- **Por quê:** ela olhava pedidos pagos nos últimos 7 dias sem acesso ativo. Quem comprava 3 dias ganhava mais 3 a cada vencimento, e não recebia as etapas de "vencido" na hora certa.
- **Testes:** 3 novos em `tests/conversa-unica.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo.
- **Pendente:** se a duração de um plano for aumentada até 7 dias depois de uma venda, o acesso antigo pode ser refeito uma vez ao vencer. Sem migração nem variável nova.

## 2026-12-21: uma conversa por lead (recuperação de PIX, fluxo e avisos de acesso)
- **O que mudou:** (1) com PIX pendente ou recuperação em andamento, só a recuperação fala. As etapas do fluxo que vencem nesse meio são puladas (status `skipped`, motivo `recuperacao_pix`) e a sequência segue na próxima, no horário original. Vale também para `vencendo`, `vencido` e `x1`; `apos_compra` fica de fora. (2) Só o PIX mais novo do lead tem recuperação, mesmo se um agendamento antigo chegar atrasado. (3) A recuperação nunca oferece menos desconto do que o PIX já tinha. (4) Mudar um membro de canal leva os avisos de vencimento para a data certa e apaga os do canal antigo; a renovação já fazia isso. (5) O silêncio não empurra `vencendo` para depois do vencimento: pula com o motivo `silencio_vencida`. (6) Intervalo de 1 minuto entre todas as filas, com um envio por vez para cada lead (`src/lib/conversa.ts`). (7) Compra cancela também a recuperação de PIX nos outros bots do funil.
- **Por quê:** depois do desconto de 10% saíam 3 ou 4 mensagens seguidas a preço cheio, e mais preço cheio entre os 15% e os 20%.
- **Testes:** `tests/conversa-unica.test.ts` roda o motor real num banco em memória (`tests/banco-memoria.ts`), com um teste ou mais por regra e três linhas do tempo de 30 dias. Substitui `sem-compra-pix.test.ts`, que testava o adiamento antigo. `npm test`, `npx tsc --noEmit` e `next build` sem erros; lint sem erro novo. Não testado com um lead de verdade.
- **Pendente:** as mensagens da recuperação não seguem o horário de silêncio, como antes. Quando o desconto é elevado, o texto da etapa continua com o número escrito nele. `retryMissingDeliveries` entrega de novo o plano de 3 dias quando ele vence, porque olha pedidos pagos nos últimos 7 dias: falta corrigir. Sem migração nem variável nova.

## 2026-12-21: rastreamento conta pessoas e não repete conversão
- **O que mudou:** (1) cada conversão vai uma vez só para cada pixel (trava + consulta ao log em `src/lib/tracking.ts`); queda de rede, erro 5xx ou 429 do Meta ganha uma segunda tentativa. (2) Toque duplo no botão da página (mesmo aparelho e fbclid/fbp em até 15 s) reaproveita o clique em `/go`. (3) UTM codificada duas vezes é gravada como texto normal. (4) O envio do Start ao Meta não atrasa mais a primeira mensagem do bot. (5) Tela de Rastreamento: números por pessoa e por pedido (`src/lib/tracking-resumo.ts`), tabela "Resultado por anúncio" do clique à compra, aviso quando o Meta recusa o pixel com a explicação em português, guia de qual evento escolher no anúncio e formulários fechados até clicar em "Novo pixel" ou "Novo link". (6) Pixel novo já vem com `Lead` no Start, que é evento padrão do Meta (`Start_{bot}` só aparece no anúncio com conversão personalizada). O pixel já cadastrado não mudou.
- **Por quê:** a tela mostrava 3.246 Starts, mas eram 280 pessoas: o Telegram repetiu o aviso de 4 pessoas por até 24 h (causa corrigida em `71e9d0e`) e cada repetição ia para o Meta, que chegou a contar 1.430 Leads. E 1.303 toques eram de cerca de 595 pessoas.
- **Testes:** 8 novos em `tests/tracking-repetido.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros; consultas novas rodadas só para leitura no banco de produção; tela conferida no navegador, no computador e no celular. Lint: só o erro antigo de `setState` em efeito nessa tela.
- **Pendente:** no Meta, os conjuntos "LEAD - X1 - TAMIRES" e "Cópia" apontam para outro pixel, e o "px k" otimiza por `Contact` (toque no botão). Trocar para o pixel certo e `Lead` antes de rodar. Sem migração nem variável nova.

## 2026-12-21: token do webhook da AmploPay cadastrado e venda real testada
- **O que mudou:** `AMPLOPAY_WEBHOOK_TOKEN` cadastrado na Vercel (Production), com novo deploy. Sem mudança de código.
- **Por quê:** sem o token, cada aviso de pagamento dependia da consulta limitada da AmploPay.
- **Testes:** PIX real de R$ 10,63 pago em produção: aviso aceito (200), pedido pago, acesso criado 7 segundos depois e convite recebido no Telegram, sem tocar em "Verificar Pagamento". Mensagens de recuperação desse pedido canceladas. `npm test` e `npx tsc --noEmit` sem erros.
- **Pendente:** nada.

## 2026-12-21: pagamento não se perde quando a AmploPay limita as consultas
- **O que mudou:** (1) "não pago" e "não consegui consultar" agora são respostas diferentes (`consultarTransacao` em `src/lib/amplopay.ts`, no lugar de `getTransactionStatus`; regras em `src/lib/confirmar-pagamento.ts`). (2) Depois de um 429 ou queda, ninguém consulta até acabar a pausa pedida pela AmploPay. (3) Aviso de pagamento ou toque em "Já paguei" que não pôde ser conferido entra numa fila; o cron de 1 minuto confere e entrega. (4) O PIX só vence depois de confirmado que não foi pago; sem resposta por 24 h, vence assim mesmo. (5) Vencidos das últimas 48 h continuam sendo conferidos, até 3 por rodada. (6) Webhook sem o token certo: consulta a cobrança gravada no nosso pedido, e não o id recebido. Antes dava para confirmar com o id de uma cobrança paga e liberar outro pedido.
- **Por quê:** a AmploPay responde 429 depois de uma ou duas consultas seguidas, e isso era lido como "não pago". O aviso levava 401 e o pedido vencia sem nova conferência.
- **Testes:** 12 novos em `tests/confirmar-pagamento.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros. Lint sem erro novo. Não testado com um pagamento de verdade.
- **Pendente:** nada (token e teste real feitos, ver a entrada de cima). Não achamos documentação pública do limite de consultas. Usa a tabela `travas`, sem migração nova.

## 2026-12-21: recuperação de PIX com mídia protegida e no horário
- **O que mudou:** (1) cada etapa da recuperação tem "Spoiler" e "Proteger", ligados por padrão. Valem para a mídia enviada pelo painel e para a da Biblioteca; as opções aparecem na tela quando a etapa tem mídia. O código copia-e-cola vai em mensagem à parte e continua copiável. (2) A recuperação sai também no cron de 1 minuto (antes, só no de 5). Esse cron deixa as etapas do fluxo com o `despacharEtapas`, para não quebrar a distância entre elas. (3) Como o cron de 1 minuto pode chegar antes de o pedido ser marcado como vencido, a etapa passou a olhar também o horário do vencimento: não manda lembrete nem botões de um PIX que já venceu. (4) MCP 1.17.0: `spoiler` e `protegerConteudo` em `salvar_recuperacao_pix` e `listar_recuperacao_pix`.
- **Atenção:** etapas já salvas e envios já agendados não têm esses campos, então também passam a sair com spoiler e proteção.
- **Testes:** 7 novos em `tests/recuperacao-midia.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros. Lint sem erro novo. Tela não aberta no navegador e envio não testado com Telegram de verdade.
- **Pendente:** nada. Sem migração nem variável nova.

## 2026-12-21: fluxo do /start pausa enquanto há PIX pendente
- **O que mudou:** etapas "Sem compra" e "Após o start" não saem enquanto a pessoa tem PIX válido no bot. Voltam 10 min depois do vencimento, com 1 min entre as que foram adiadas. Quem paga continua tendo as "Sem compra" canceladas. A recuperação de PIX não mudou. Arquivo: `src/lib/flow-steps.ts` (`runFlowJob`).
- **Por quê:** a recuperação e o fluxo saíam juntos e enchiam o chat.
- **Investigado, sem mudança:** relato de que "todas as fotos do fluxo apagam em 20 s" no bot da Tamires. As 549 exclusões gravadas batem, uma a uma, com os envios de 4 etapas de vídeo configuradas com 20 ou 25 s. Nenhuma foto, botão ou mensagem do /start foi apagada, e não há exclusão repetida nem com erro.
- **Testes:** 3 novos em `tests/sem-compra-pix.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros.
- **Pendente:** se a ideia é os vídeos ficarem no chat, tirar "Apagar depois de" dessas etapas no painel. Sem migração nem variável nova.

## 2026-12-21: PIX sem duplicar e mais rápido
- **O que mudou:** (1) tocar em comprar responde na hora com "⏳ Gerando seu acesso, amor… só um instante 💕". (2) Se já existe PIX pendente e válido para o mesmo plano, valor e tipo de compra, o bot reenvia esse mesmo PIX. Não cria outra cobrança, evento nem recuperação. PIX com menos de 1 min para vencer não é reaproveitado. (3) Dois toques ao mesmo tempo: o segundo só recebe "seu Pix já está sendo gerado 💕" (trava por bot e pessoa, até 90 s). (4) O PIX vai para a pessoa logo depois de salvo; recuperação, evento, conversão do Meta e registro na conversa ficam para depois da resposta. Arquivo: `src/lib/funnel.ts`.
- **Por quê:** o PIX levava uns 9 s e cada toque criava um novo (houve 8 em 2 min para a mesma pessoa).
- **Decisões:** com order bump ativo, a oferta vem antes e o aviso só aparece depois da resposta a ela. "Gerar PIX" pelo painel (Conversas) continua criando sempre um novo.
- **Testes:** 7 novos em `tests/pix-pendente.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros. Não testado com PIX nem Telegram de verdade.
- **Pendente:** tocar em comprar duas vezes num bot real e medir o tempo. A demora do gateway não depende do código. Sem variável nova.

## 2026-12-21: bloqueio do bot não trava mais o webhook
- **O que mudou:** (1) quando a pessoa bloqueou o bot (403), o webhook marca o lead como bloqueado, cancela os envios dele e responde 200. Erros 400 que sempre se repetem ("chat not found", "query is too old" etc.) também respondem 200. Rede, 5xx e 429 continuam 500, para o Telegram tentar de novo. (2) O mesmo update do mesmo bot é ignorado por 24 h (tabela nova `travas`, `src/lib/travas.ts`), a não ser que a 1ª tentativa tenha dado erro passageiro. O cron de 5 minutos limpa as vencidas.
- **Por quê:** o Telegram reenviava sem parar o /start de quem bloqueou. Eram 9 pessoas gerando cerca de 75 "starts" por hora, com a cadência reagendada a cada vez.
- **Testes:** 6 novos em `tests/webhook-telegram.test.ts`; `npm test`, `npx tsc --noEmit` e `next build` sem erros. Trava conferida no Postgres de produção: de 10 tentativas ao mesmo tempo, só 1 pegou. Lint: 34 erros antigos, nenhum novo.
- **Pendente:** nada em produção: `prisma/manual-migrations/2026-12-21_travas/up.sql` já aplicada e conferida em 2026-12-21, antes do deploy. No outro PC, `npx prisma generate`. Os "starts" repetidos já gravados continuam nos relatórios. Sem variável nova.

## 2026-12-19: rastreamento pronto para rodar anúncio
- **O que mudou:** (1) "Entrou no grupo" não dispara mais em canal de entrega de plano nem em cofre (`canalFechado` em `src/lib/tracking.ts`); continua valendo para o grupo de prévias e para quem chega por link `/go`. (2) Tela de Rastreamento: explicação de cada destino, "x1" renomeado para "Conta pessoal (x1 sem bot)", cofres fora da lista de grupos, "Copiar link" e "Excluir" nos links, parâmetros de URL para o anúncio, aviso de pixel com código de teste e botão para tirá-lo, e texto dizendo que o webhook é opcional. (3) Cadastrar o @ de um bot como conta pessoal é recusado com a orientação certa.
- **Por quê:** a entrada de compradores no VIP contaria como entrada no grupo de prévias, e a tela não deixava claro que um bot de x1 usa o destino "Bot".
- **Testes:** `npm test` (308 testes, 5 novos em `tests/tracking-caminho.test.ts`, com o caminho anúncio → prévias → start → PIX → compra e o valor), `npx tsc --noEmit` e `next build` sem erros; tela conferida no navegador com dados de mentira. Lint: só o erro antigo de `setState` em efeito na tela. Nenhum evento foi enviado ao Meta; o token do pixel não foi testado.
- **Pendente:** criar os links, clicar em "Testar" no pixel e fazer um teste real pelo painel. Sem migração nem variável nova.

## 2026-12-19: desconto à vista na Recuperação de PIX
- **O que mudou:** (1) cada etapa da recuperação mostra sempre o campo "Desconto" (10, 20, 30, 50% ou outro valor até 90%). Escolher um desconto marca "Mostrar planos" sozinho. Antes o campo só aparecia depois de marcar essa opção. (2) Quando os planos saem em mensagem separada, com desconto, o título vira "🔥 X% de desconto só pra você:" em vez de "Escolha um plano:". (3) O seletor virou o componente `src/components/escolher-desconto.tsx`, usado também nas etapas do fluxo.
- **Por quê:** o desconto já existia, mas estava escondido.
- **Testes:** `npm test` (303 testes, 3 novos em `tests/recuperacao-desconto.test.ts`), `npx tsc --noEmit`, lint dos arquivos alterados e `next build` sem erros; tela conferida no navegador com dados de mentira. Não testado com Telegram nem com PIX de verdade.
- **Pendente:** nada. Sem migração nem variável nova.

## 2026-12-19: desconto nas etapas de acesso vencendo e vencido
- **O que mudou:** (1) etapas com gatilho "Acesso vencendo" ou "Acesso vencido" ganharam "Desconto para renovar" (coluna `descontoPct`, 0 a 90). Vale em todos os botões de compra da etapa: planos mostrados depois, botão de plano e "Ver todos os planos" (`show_plans:<pct>`). O PIX sai com o mesmo valor do botão. Nos outros gatilhos o desconto é ignorado. (2) Sem texto próprio, a mensagem acima dos planos vira "🔥 X% de desconto só pra você:". (3) MCP 1.16.0: `descontoPct` nas etapas.
- **Por quê:** facilitar a oferta de renovação sem criar um plano separado.
- **Comportamento já existente:** compra com desconto entra como `downsell` nos relatórios e não oferece o order bump; o botão enviado não expira.
- **Testes:** `npm test` (300 testes, 6 novos em `tests/desconto-fluxo.test.ts`), `npx tsc --noEmit`, `next build` sem erros; tela conferida no navegador com dados de mentira. Lint: só o `any` antigo de `handleBotUpdate`. Não testado com Telegram nem com PIX de verdade.
- **Pendente:** nada em produção: `prisma/manual-migrations/2026-12-19_desconto_fluxo/up.sql` já aplicada e conferida em 2026-12-19, antes do deploy. No outro PC, `npx prisma generate`. Sem variável nova.

## 2026-12-19: texto acima dos planos editável em cada etapa
- **O que mudou:** (1) a etapa do fluxo com "Planos mostrados depois" ganhou o campo "Texto acima dos planos" (coluna `textoPlanos`), com emojis, formatação e variáveis. Em branco, continua "Escolha um plano:". Se a formatação for inválida, o texto sai puro, com os botões. O teste A/B usa o texto da etapa nas duas versões. (2) Prévia: a foto não mostra mais o ícone e o nome do arquivo embaixo, e o botão de plano aparece como no Telegram ("nome — preço", numa linha). (3) MCP 1.15.0: `textoPlanos` nas etapas.
- **Por quê:** o texto era fixo no código.
- **Testes:** `npm test` (294 testes, 4 novos em `tests/texto-planos.test.ts`), `npx tsc --noEmit`, lint dos arquivos alterados e `next build` sem erros; tela conferida no navegador com dados de mentira. Não testado com o Telegram de verdade.
- **Pendente:** nada em produção: `prisma/manual-migrations/2026-12-19_texto_planos/up.sql` já aplicada e conferida em 2026-12-19, antes do deploy. No outro PC, `npx prisma generate`. O botão "Ver todos os planos" (`sendPlans`) ainda usa o texto fixo. Sem variável nova.

## 2026-12-19: prévia da mídia ao passar o mouse
- **O que mudou:** (1) nas etapas do fluxo e na versão B do teste A/B, a lista de mídias virou o mesmo seletor do /start (miniaturas, pastas, busca e envio do computador). (2) Parar o mouse sobre uma mídia, na grade ou na já escolhida, abre uma prévia grande: foto ampliada ou vídeo tocando sem som (`src/components/previa-flutuante.tsx`). Vale também no /start e nos bônus. (3) Vídeo acima de 20 MB sem cópia guardada mostra a capa (`GET /api/media/[id]/miniatura`, `capaDoVideo` em `src/lib/media/previas.ts`). Na 1ª vez, o bot reenvia o vídeo ao cofre sem aviso, apaga a mensagem em seguida e guarda a capa no bucket privado `biblioteca-previas`.
- **Por quê:** escolher pelo nome do arquivo não dava para saber o que era. A lista padrão do navegador não permite prévia.
- **Testes:** `npm test` (290 testes, 4 novos em `tests/capa-video.test.ts`), `npx tsc --noEmit`, lint dos arquivos alterados e `next build` sem erros. Tela conferida no navegador com dados de mentira. A busca da capa não foi testada com Telegram nem Storage de verdade; o Telegram pode não ter capa para alguns vídeos, e aí aparece só o aviso.
- **Pendente:** nada. Sem migração nem variável nova.

## 2026-12-19: atraso em segundos e etapas do fluxo no horário
- **O que mudou:** (1) o atraso das etapas aceita segundos (coluna `atrasoSegundos`, 0–59, somada ao `atrasoMinutos`). Etapa com segundos não segue a regra de 1 por minuto: basta ficar a 5 s das outras. Logo depois do /start um `after()` espera e manda as que vencem em até 90 s. (2) As etapas saíam só no cron de 5 minutos, em geral uns 2 min atrasadas. Agora o cron de 1 minuto (`/api/cron/pending-deletions`) também manda as etapas e espera o horário exato das que vencem nos 50 s seguintes. Arquivos: `src/lib/flow-despacho.ts` (novo), `processFollowUp` em `src/lib/followups.ts`, `src/lib/flow-steps.ts`, `src/components/flow-steps-editor.tsx`. O horário de silêncio continua valendo, também para os segundos. (3) MCP 1.14.0: `atrasoSegundos`.
- **Por quê:** dar ritmo de conversa ao fluxo.
- **Testes:** `npm test` (286 testes, 6 novos em `tests/atraso-segundos.test.ts`), `npx tsc --noEmit`, lint e `next build` sem erros novos; tela conferida no navegador com dados de mentira. Não testado com o Telegram de verdade.
- **Pendente:** migração `prisma/manual-migrations/2026-12-19_atraso_segundos` já aplicada em produção em 2026-12-19 (coluna conferida depois). No outro PC, `npx prisma generate`. A recuperação de PIX continua no cron de 5 minutos. Sem variável nova.

## 2026-12-19: /start com botões, efeitos e vídeo na prévia
- **O que mudou:** (1) a mensagem padrão do /start (Fluxo e Configurações) tem até 8 botões, cada um com texto próprio e ordem ajustável: próxima etapa ou uma etapa escolhida, comprar um plano, ver todos os planos e link. As etapas do fluxo usam o mesmo editor (`src/components/botoes-editor.tsx`, `src/lib/botoes.ts`). "Próxima etapa" manda na hora a próxima etapa publicada que estava agendada para a pessoa e a tira da fila; sem etapa, mostra os planos. Toque duplo não repete. Botão de plano pausado não sai. (2) Efeitos: animação de tela cheia (fogo, coração, festa, curtir) só no /start; se o Telegram recusar, a mensagem sai sem ela. Barra de negrito, itálico, riscado e texto escondido. Spoiler, proteção e "apagar sozinha" viraram uma lista com explicação. (3) A prévia toca o vídeo de verdade e mostra spoiler, tempo para sumir, efeito e botões. O Telegram não deixa baixar acima de 20 MB; por isso, ao enviar um vídeo maior pelo botão de upload, o navegador guarda uma cópia pequena (480p, até 1 min) no bucket privado `biblioteca-previas` do Supabase, criado sozinho no primeiro uso. (4) HTML inválido no /start sai como texto puro. (5) MCP 1.13.0: `botoesStart` e `efeitoStart` em `atualizar_bot` e `ver_bot`.
- **Por quê:** montar a primeira mensagem inteira num lugar só e ver como ela chega.
- **Testes:** `npm test` (280 testes, 14 novos em `tests/start-botoes.test.ts`), `npx tsc --noEmit` e `next build` sem erros; lint só com o erro antigo de `funnel.ts`. Tela e cópia do vídeo conferidas no navegador com dados de mentira. Não testado com Telegram nem com o Storage de verdade. Os códigos dos efeitos vieram de projetos públicos (o Telegram não publica a lista): conferir num bot real.
- **Pendente:** migração `prisma/manual-migrations/2026-12-19_botoes_efeito_start` já aplicada em produção em 2026-12-19 (colunas conferidas depois). No outro PC, rodar `npx prisma generate`. Vídeos grandes que já estavam no cofre não têm cópia: na prévia, "Escolher o mesmo arquivo para ver aqui" cria uma. Sem variável nova.

## 2026-12-19: vídeos grandes e várias mídias no bônus do plano
- **O que mudou:** (1) o bônus "No privado, pelo bot" aceita até 10 fotos e vídeos, escolhidos do cofre ou enviados juntos do computador (sobem um por vez; falha em um não para os outros). Saem em álbum, na ordem escolhida; documento vai separado. O campo no JSON passou de `midiaId` para `midiaIds` (o formato antigo ainda é lido, sem migração). Enquanto há arquivo subindo, "Salvar" fica travado. (2) Vídeo acima de 49 MB é diminuído no próprio navegador antes de subir (`src/lib/media/comprimir-navegador.ts`, biblioteca `mediabunny`, WebCodecs). Vale também para a mídia do /start. Até uns 2 min mantém até 1080p; até uns 10 min fica em 720p; mais longo é recusado, com a dica de postar no canal-cofre pelo Telegram. (3) MCP 1.12.0: `bonus.midiaIds`.
- **Por quê:** o Telegram só aceita 50 MB por envio de bot, e o worker de compressão não está rodando (há um vídeo parado na fila `compress` desde 2026-12-18).
- **Testes:** `npm test` (266 testes), `npx tsc --noEmit`, lint dos arquivos alterados e `next build` sem erros. No navegador, com dados de mentira: vídeo vertical de 76 MB virou 43 MB em cerca de 15 s, com mesma resolução, duração e som. Não testado com Supabase e Telegram de verdade, nem com vídeo HEVC de iPhone (depende do computador conseguir ler o formato).
- **Pendente:** no outro PC, rodar `npm ci` (dependência nova `mediabunny`). A tela da Biblioteca continua com limite de 50 MB. Sem migração nem variável nova.

## 2026-12-19: bônus e emojis nos planos; link do canal sempre vai na entrega
- **O que mudou:** (1) **Correção:** plano de canal com "Mensagem depois do pagamento" enviava só a mensagem, sem o link de convite. Agora os links vão sempre no final (`src/lib/mensagem-entrega.ts`, usado em `delivery.ts` e no convite de `memberships.ts`). O mesmo vale para a entrega por link. Se a formatação HTML for inválida, a entrega sai como texto puro. (2) Planos têm até 5 bônus, cada um com sua entrega: no privado pelo bot (texto e/ou mídia do cofre), outro canal (mesma duração do plano), link ou manual. Saem uma vez por pagamento, depois do acesso (`src/lib/bonus.ts`, `src/lib/bonus-entrega.ts`, `markOrderPaid`). Bônus manual ou com falha de envio entra no aviso de venda e em Transações, com o botão "Bônus entregue". (3) Emojis no nome, na mensagem e nos bônus; campo do link no plano de entrega por link, que faltava. (4) MCP 1.11.0: `bonus` em `criar_plano`, `atualizar_plano` e `listar_planos`. (5) Mídia usada em bônus não pode ser excluída da Biblioteca. Esc fecha só o painel de cima.
- **Por quê:** vender planos com bônus sem entregar tudo à mão.
- **Testes:** `npm test` (262 testes, 11 novos em `tests/bonus-plano.test.ts`) e `npx tsc --noEmit` sem erros; lint só com erros antigos. Tela de Planos conferida no navegador com dados de mentira. Transações não foi aberta no navegador. Não testado com pagamento nem Telegram de verdade.
- **Pendente:** migração `prisma/manual-migrations/2026-12-19_bonus_planos` já aplicada em produção em 2026-12-19 (colunas conferidas depois). No outro PC, rodar `npx prisma generate` depois do pull. Quem comprou plano de canal com mensagem personalizada pode não ter recebido o link: conferir em Membros. Sem variável nova.

## 2026-12-19: enviar uma foto ou um vídeo direto na mensagem do /start
- **O que mudou:** a mídia do /start (Configurações e Fluxo) ganhou "Enviar do computador": sobe um arquivo por vez, espera ele chegar ao cofre e já o deixa escolhido; falta só salvar. O arquivo entra na Biblioteca do bot, na pasta `avulsas`. Usa as mesmas rotas e a mesma fila da Biblioteca, com o mesmo limite de 50 MB. Arquivos: `src/lib/media/enviar-um.ts`, `src/components/midia-picker.tsx`, `src/components/start-message.tsx`.
- **Por quê:** trocar a mídia do /start sem precisar abrir a Biblioteca.
- **Testes:** `npm test` (251 testes, 4 novos em `tests/enviar-um.test.ts`), `npx tsc --noEmit` e lint sem erros. Tela conferida no navegador com respostas de mentira. Não testado com Supabase e Telegram de verdade.
- **Pendente:** enviar um vídeo real e dar /start no bot. Sem migração nem variável nova.

## 2026-12-19: /start com mídia do cofre, também no Fluxo, e filtro novo das mensagens
- **O que mudou:** (1) a mensagem padrão do /start aceita foto ou vídeo do cofre, escolhido numa grade com miniaturas, pastas e busca, com spoiler, proteção e "apagar após". (2) Ela também aparece no topo do Fluxo ("Mensagem padrão") e é a mesma de Configurações. Salvar vale na hora, sem rascunho. Se houver etapa "No /start" com atraso 0, aparece como "substituída". (3) No Fluxo, os filtros por momento viraram uma grade sem barra de rolagem, e "Nova mensagem" em "Todos" pergunta quando ela sai (antes criava sempre em "Sem compra"). Trocar de mensagem ou criar outra avisa se houver alteração não salva. Arquivos: `src/components/start-message.tsx`, `src/components/midia-picker.tsx`, `src/components/flow-steps-editor.tsx`, página do bot, `PATCH /api/bots/[id]` (campos `startMediaId`, `startSpoiler`, `startProtegerConteudo`, `startApagarAposSegundos`; recusa mídia de outro bot ou que não está pronta).
- **Por quê:** a mídia do /start já existia no banco e no MCP, mas não dava para escolher pelo painel.
- **Testes:** `npm test` (247 testes, 3 novos em `tests/start-midia.test.ts`), `npx tsc --noEmit` e lint sem erros. O Fluxo foi conferido no navegador com dados de mentira. Não testado com mídias reais nem com o Telegram de verdade.
- **Pendente:** dar /start num bot real com mídia. Sem migração nem variável nova.

## 2026-12-19: foto do bot aparece no painel
- **O que mudou:** a lista de bots e a página do bot mostram a foto de perfil que está no Telegram, e ela se atualiza logo depois de "Trocar foto". Sem foto, ou se o Telegram falhar, continua a inicial do nome. Arquivos: `GET /api/bots/[id]/photo` (novo, repassa a imagem sem expor o token), `getBotProfilePhoto` em `src/lib/telegram.ts`, `src/components/bot-avatar.tsx` e as duas telas de bots.
- **Por quê:** a foto era enviada ao Telegram, mas o painel sempre desenhava só a inicial, parecendo que a troca não tinha funcionado.
- **Testes:** `npm test` (244 testes, 4 novos em `tests/foto-bot.test.ts`), `npx tsc --noEmit` e lint dos arquivos alterados sem erros. Não testado no navegador nem com o Telegram de verdade.
- **Pendente:** conferir no painel com um bot real. Sem migração nem variável nova.

## 2026-12-18: vídeo sem esticar e mídia postada direto no cofre
- **O que mudou:** (1) o upload de vídeo para o cofre (`uploadToVault`, usado na importação e no worker) agora manda `width`, `height` e `duration` no `sendVideo`, lidos do próprio MP4 sem ffmpeg (`src/lib/media/mp4-info.ts`, considera a rotação de vídeo de celular). (2) Foto/vídeo postado à mão no canal-cofre entra sozinho na Biblioteca do bot como mídia pronta (`source = "cofre"`, `sourceRef = chatId:messageId`). A 1ª hashtag da legenda vira a pasta (`#vip`); sem hashtag, pasta `cofre`. Ignora o que já está na Biblioteca (mesmo file_id). Arquivos: `src/lib/media/cofre-captura.ts`, `src/lib/funnel.ts` (channel_post do cofre), `README.md`, instruções do MCP (versão 1.10.0).
- **Por quê:** os vídeos da Tamires saíam "esticados" no Telegram. A Bot API não lê as dimensões do arquivo; sem width/height o Telegram usa uma proporção padrão e o file_id guardado herda o erro. Reencodar o arquivo (faststart) não resolveu; o mesmo vídeo enviado pelo app do Telegram fica certo. Postar no cofre também evita o limite de download do Drive.
- **Testes:** 9 testes novos em `tests/video-dimensoes.test.ts` (com 3 MP4 pequenos em `tests/fixtures/`) passando. Neste ambiente o `npx prisma generate` não roda (sem acesso a binaries.prisma.sh), então 6 arquivos de teste antigos que importam o cliente Prisma e o `npx tsc --noEmit` não puderam ser conferidos aqui. Não testado com o Telegram de verdade.
- **Pendente:** vídeos já importados continuam com o file_id "esticado": reenviar postando no cofre (com #pasta) ou importando de novo. Não se sabe se o Telegram entrega ao webhook o channel_post das mensagens que o próprio bot manda no cofre; se entregar, o filtro pelo file_id evita duplicar (o upload grava o file_id logo depois, então pode haver uma corrida rara). Sem migração nem variável nova.

## 2026-12-18: canal de venda pelo MCP
- **O que mudou:** a ferramenta `vincular_canal_venda` do MCP (versão 1.9.0) cadastra um canal detectado como canal de venda do bot, igual ao "Adicionar canal" do painel. Ela exige o bot admin com "convidar usuários" e recusa cofres (`src/lib/vault.ts`, `vincularCanalVenda`). Também foram corrigidos os tipos de `tests/flow-audio.test.ts`: o commit anterior passou nos testes, mas falhava no `tsc`.
- **Por quê:** ligar o canal Thayna | VIP 🔥 ao bot de teste @ThaynaMonteiroVIP_bot sem abrir o painel.
- **Testes:** `npm test` e `npx tsc --noEmit` sem erros, com 2 testes novos em `tests/canal-venda.test.ts`.

## 2026-12-18: áudio das etapas pelo MCP
- **O que mudou:** duas ferramentas novas no MCP (versão 1.8.0). `preparar_upload_audio` devolve uma URL assinada do Supabase Storage (bucket `previas-media`, pasta `audios/`) para subir o arquivo do computador por PUT. `anexar_audio_etapa` liga o áudio à etapa: aceita o link do Storage (confere com HEAD se o arquivo chegou), um link do Drive/Dropbox/https (o servidor baixa até 20 MB, confere se é áudio e guarda no Storage) ou `null` para tirar. A lógica fica em `src/lib/flow-audio.ts`, e o README explica o uso.
- **Por quê:** o Claude (ou quem usa o MCP) consegue colocar os áudios no fluxo sozinho, sem abrir o painel.
- **Testes:** `npm test` e `npx tsc --noEmit` sem erros, com 4 testes novos em `tests/flow-audio.test.ts`. Não testado contra o Supabase e o Telegram de verdade.

## 2026-12-18: áudio .ogg sai como mensagem de voz
- **O que mudou:** o áudio da etapa do fluxo em `.ogg`/`.oga`/`.opus` agora sai com `sendVoice`, como a bolinha com a onda de quem grava no celular. Os outros formatos continuam como arquivo de áudio (`sendAudio`). Vale para as etapas (`src/lib/flow-steps.ts`, `ehAudioDeVoz`) e para o fluxo antigo (`src/lib/flow-runtime.ts`). No editor, um `.ogg` sem tipo informado pelo navegador sobe como `audio/ogg` (`src/components/flow-steps-editor.tsx`).
- **Por quê:** os áudios da Thayna no fluxo do x1 precisam parecer gravados na hora, e não um arquivo de música.
- **Testes:** `npm test` (225 testes, 1 novo em `tests/x1-fluxo.test.ts`) e `npx tsc --noEmit` sem erros. O lint do `flow-runtime.ts` já tinha 3 erros de `any`, que não são desta mudança. Não testado com o Telegram de verdade.

## 2026-12-18: copiar mídias enviadas do computador para outro bot
- **O que mudou:** `copiar_midias` (e a cópia do painel) passa a copiar mídias enviadas do computador. Antes, elas eram puladas porque o arquivo original não fica guardado. Agora a mídia entra no destino com `source = "telegram"` e `sourceRef` = id da mídia de origem. Na fila, o bot de origem baixa o arquivo do próprio cofre (`getFile`) e o destino o envia ao cofre dele. Limite de 20 MB: o Telegram não deixa o bot baixar arquivos maiores. Acima disso, ou se a mídia não estiver pronta, ela é pulada com o motivo. Arquivos: `src/lib/media/acervo.ts` (`copiarMidias`), `src/lib/media/library.ts` (`downloadDoTelegram`, fila), `src/lib/mcp/tools.ts` (descrição).
- **Por quê:** usar nos bots novos de teste (@ThaynaMonteiro_bot, @ThaynaMonteiroVIP_bot) as mesmas mídias já guardadas nos cofres dos bots da Thayna, sem subir tudo de novo. Sem mudança no banco (`source` é texto livre).
- **Testes:** `npm test` (224 testes, novos em `tests/copiar-midia-telegram.test.ts` e `tests/acervo.test.ts`) e `npx tsc --noEmit` sem erros. Não testado com o Telegram de verdade.

## 2026-12-18: bot novo entra na modelo selecionada
- **O que mudou:** ao cadastrar um bot (`POST /api/bots`) com uma modelo escolhida no seletor do painel, o bot já é gravado nessa modelo. Em "Todas" ou "Sem modelo", ele continua sem modelo. Arquivo: `src/app/api/bots/route.ts`.
- **Por quê:** os bots criados com a modelo "Thayna" selecionada eram salvos sem modelo e sumiam da lista filtrada, parecendo que não tinham sido salvos. Os dois bots de teste do x1 (@ThaynaMonteiro_bot e @ThaynaMonteiroVIP_bot) foram colocados na modelo Thayna pelo MCP.
- **Testes:** `npm test` (222 testes, 2 novos em `tests/modelos.test.ts`) e `npx tsc --noEmit` sem erros. Não testado no navegador.

## 2026-12-18: x1 automático
- **O que mudou:** novo gatilho de fluxo **"No x1"** (`x1`). Com a conta x1 conectada ao bot pelo Telegram Business, a 1ª mensagem com o código do anúncio dispara as etapas desse gatilho. Elas saem pela própria conta, com as mídias da Biblioteca do bot. Os links `t.me/<bot>` do texto e os botões de plano ou de planos levam ao bot com o código do clique (`?start=c_…`). No bot, quem chega por esse link vê os planos na hora, sem boas-vindas, e só a recuperação (apos_start/sem_compra) fica agendada. O PIX, a entrega do acesso do canal do plano e o fluxo "Depois da compra" são os de sempre. As etapas do x1 param na compra (no bot ou no funil), quando o dono responde à mão (mensagem da conta sem `sender_business_bot`) ou quando a conta é desconectada. Atraso máximo de 23 h: o Telegram só deixa o bot escrever pela conta até 24 h depois da última mensagem recebida. "Apagar após X s" não vale no x1. Editor de Cadência, Insights do fluxo e MCP (`criar_etapa_fluxo`, `insights_fluxo`) conhecem o gatilho. Principais arquivos: `src/lib/flow-steps.ts` (`onX1Flow`, `stopX1Flow`, `tagX1Links`, `sendStep` com `x1`), `src/lib/x1.ts` (`startDoX1`), `src/lib/funnel.ts`, `src/lib/media/send.ts`, `src/components/flow-steps-editor.tsx`, `README.md`.
- **Por quê:** testar venda no x1 sem marcar nada à mão e comparar com o fluxo do bot. Quem escreve sem código (contato antigo da conta) não entra no fluxo.
- **Testes:** `npm test` (220 testes, 12 novos em `tests/x1-fluxo.test.ts`), `npx tsc --noEmit` sem erros e lint só com o `any` antigo do `funnel.ts`. Não testado com o Telegram nem com uma conta Business real. Também foi preciso rodar `npx prisma generate` depois do pull (só tipos locais).
- **Pendente:** testar com uma conta com Telegram Premium conectada ao bot: conferir se as mensagens saem pela conta, se botões inline aparecem nela e se a mensagem do próprio bot não chega de volta como "dono respondeu". Sem migração nem variável nova.

## 2026-12-18: motivo das falhas de post de canal no MCP e no log
- **O que mudou:** quando uma rota devolve `error` + `detail` (ex.: "Falha ao publicar" no post de canal), o MCP passa a mostrar os dois (`src/lib/mcp/tools.ts`, função `call`). A falha de envio de post de canal agora vai para o log da Vercel (`[post] envio falhou`, com os ids das mensagens que já tinham saído). Se não der para gravar a falha, isso também vai para o log, sem esconder o erro original (`src/lib/channel-posts.ts`).
- **Por quê:** no teste dos botões, o post `cmxsbwtlv0001k007f7ndfsfl` no canal "previas - teste" voltou só "Falha ao publicar" e ficou em `processing`, sem erro gravado. A mensagem saiu no canal com o botão, mas nada foi gravado depois: nem o "enviado", nem o "falhou", nem o evento. O log da Vercel não mostrou o motivo.
- **Testes:** `npm test` (208 passando) e `npx tsc --noEmit` sem erros.
- **Pendente:** descobrir a causa da falha. Esse post ficou preso em `processing` e não sai sozinho. Sem migração nem variável nova.

## 2026-12-18: botões nos posts de canal
- **O que mudou:** os posts de canal ganharam botões de link (até 8, um por linha). `ChannelPost.botoesJson` aceita `null` (usa os botões padrão do canal), `"[]"` (sem botões) ou uma lista própria. O canal ganhou `botoesPadraoJson` e `textoBotoesAlbum`. O padrão do canal é aplicado na hora do envio, então vale também para posts já agendados e para os do lote de pasta. Em álbum, o Telegram não aceita botão: o álbum sai e, logo depois, vai uma mensagem com os botões, cujo texto é configurado por canal (padrão "👇"). Links `t.me/…?start=` nos botões ganham o código do post. No painel, a tela de Canais mostra os botões no post novo, em Editar, em Reprogramar e na edição do canal, e o histórico indica quantos botões cada post tem. No MCP: `agendar_post_canal`, `agendar_lote_pasta`, `editar_post_canal`, `reprogramar_post` (copia os botões do original), `editar_canal`, `listar_canais` e `listar_posts_canal`. Principais arquivos: `src/lib/channel-buttons.ts`, `src/lib/channel-posts.ts`, `src/components/botoes-url-editor.tsx`, `src/app/(dashboard)/channels/page.tsx`, `src/lib/mcp/tools.ts`.
- **Por quê:** levar quem vê a prévia direto para o bot de venda.
- **Testes:** `npm test` com 208 testes passando (12 novos em `tests/botoes-posts.test.ts`: foto, vídeo, texto, Biblioteca, álbum, padrão do canal, `[]`, post antigo, lote, reprogramar, edição e validação; 2 testes de MCP atualizados com o campo novo) e `npx tsc --noEmit` sem erros. O eslint na tela de Canais só aponta problemas que já existiam. Não testado no Telegram nem no navegador.
- **Pendente:** migração `prisma/manual-migrations/2026-12-18_botoes_posts` já aplicada em produção em 2026-12-18 (colunas conferidas depois; os 17 canais ficaram sem botões padrão). Depois do deploy, publicar posts de teste num canal de teste. Sem variável nova.

## 2026-12-17: mídia com spoiler, conteúdo protegido e exclusão automática
- **O que mudou:** etapas do fluxo e a mídia do /start ganharam `spoiler` (faíscas), `protegerConteudo` (`protect_content` só na mensagem da mídia) e `apagarAposSegundos` (5–3600). Com "apagar", os botões vão numa mensagem à parte ("👇") e ficam no chat, junto com os planos. A exclusão é gravada em `pending_deletions`, feita por `after()` até 40 s e por um cron novo de 1 minuto (`/api/cron/pending-deletions`, liberado no `middleware.ts`). O cron de 5 minutos também a chama, como reforço. Erros como "mensagem já apagada", "bloqueou o bot" e "chat não encontrado" encerram a linha sem quebrar o fluxo. Ela não respeita o horário de silêncio. O editor de Cadência mostra os 3 controles quando a etapa tem mídia e ícones na lista. No MCP: `criar_etapa_fluxo`, `criar_etapas_fluxo_lote`, `atualizar_etapa_fluxo`, `listar_fluxo`, `atualizar_bot` (`spoilerStart`, `protegerConteudoStart`, `apagarStartAposSegundos`) e `ver_bot`. Principais arquivos: `src/lib/pending-deletions.ts`, `src/lib/media/send.ts`, `src/lib/flow-steps.ts`, `src/lib/funnel.ts`, `src/components/flow-steps-editor.tsx`, `src/lib/mcp/tools.ts`, `vercel.json`.
- **Por quê:** proteger a prévia e fazê-la sumir sem tirar do lead o botão de compra. O spoiler vale para foto e vídeo; documento ignora. A biblioteca não tem tipo "animation". Legenda acima de 1.024 caracteres já sai em mensagem separada, que não é protegida nem apagada. O painel não tem tela para a mídia do /start, então as opções dela só existem no MCP.
- **Testes:** `npm test` com 196 testes passando (12 novos em `tests/midia-protegida.test.ts`, incluindo a etapa antiga sem mudança e o cron apagando quando o `after()` não roda) e `npx tsc --noEmit` sem erros. O eslint nos arquivos alterados só aponta um `any` antigo em `src/lib/funnel.ts:386`. Não testado no Telegram nem no navegador.
- **Pendente:** migração `prisma/manual-migrations/2026-12-17_midia_protegida` já aplicada em produção em 2026-12-17 (colunas e tabela conferidas depois). O cron de 1 minuto exige o plano Pro da Vercel. Depois do deploy, testar com o `testar_fluxo` uma foto e um vídeo com as 3 opções, e o cron com `APAGAR_SO_PELO_CRON=1`. Variável nova opcional: `APAGAR_SO_PELO_CRON`.

## 2026-12-17: link camuflado no Reprogramar e no Editar
- **O que mudou:** o painel lateral de Reprogramar e de Editar post ganhou a linha **Link camuflado**: escolha do bot (por padrão o bot do canal escolhido), texto do link e botão **Gerar link camuflado**. O botão troca os links de bot do texto (t.me/…bot e @…bot) para o bot escolhido, mantendo o texto do link e o `?start`. Se o texto não tem link, coloca um novo no final. Principais arquivos: `src/lib/tg-html.ts` (`retargetBotLinks`), `src/app/(dashboard)/channels/page.tsx`.
- **Por quê:** ao mudar o post para canal de outro bot, o link do texto continuava levando ao bot antigo. Links de canal e convite não são mexidos.
- **Testes:** `npm test` (184 testes, incluindo `tests/link-camuflado.test.ts`), `npx tsc --noEmit` sem erros e lint só com os 3 avisos antigos. Tela não aberta no navegador por falta do `.env`.
- **Pendente:** conferir em produção. Sem migração nem variável nova.

## 2026-12-17: reprogramar para canal de outro bot
- **O que mudou:** ao reprogramar para um canal de outro bot, a mídia do Telegram (da Biblioteca ou recuperada do canal) é copiada: o bot de origem baixa o arquivo e o bot do canal novo o envia ao próprio cofre, e o post novo usa esse arquivo. Post enviado com mídia por link agora reusa o link (vale para qualquer bot) em vez de recuperar a mídia do canal. No painel, a lista de canais do Reprogramar mostra os de outros bots (menos para álbum) e avisa da cópia. Principais arquivos: `src/lib/channel-posts.ts` (`transferirArquivo`, `reschedulePost`), `src/app/(dashboard)/channels/page.tsx`, `src/lib/mcp/tools.ts`.
- **Por quê:** aparecia "A mídia deste post é do Telegram de outro bot" ao trocar o canal para outro bot. Cada bot só consegue enviar arquivos que ele mesmo guardou no Telegram.
- **Limites:** o Telegram só deixa o bot baixar até 20 MB; acima disso aparece um aviso para enviar o arquivo na Biblioteca do outro bot. Álbum não muda de bot. O bot do canal novo precisa ter cofre.
- **Testes:** `npm test` (181 testes), `npx tsc --noEmit` sem erros e lint só com os 3 avisos antigos. Não testado com o Telegram; tela não aberta no navegador por falta do `.env`.
- **Pendente:** conferir em produção com um post real. Sem migração nem variável nova.

## 2026-12-17: Postar agora no Reprogramar
- **O que mudou:** o painel Reprogramar ganhou o botão **Postar agora**, ao lado de "Agendar de novo". Ele pede confirmação, cria a cópia e envia na hora. A rota `POST /api/channel-posts/reprogramar` aceita `sendNow` (dispensa a data) e tem 60 s de limite. Se o envio falha, a cópia fica no histórico com status de falha e o motivo aparece no painel. Principais arquivos: `src/app/(dashboard)/channels/page.tsx`, `src/app/api/channel-posts/reprogramar/route.ts`.
- **Por quê:** pedido para repostar na hora sem escolher data.
- **Testes:** `npm test` (179 testes), `npx tsc --noEmit` sem erros e lint só com os 3 avisos antigos. Tela não aberta no navegador por falta do `.env`.
- **Pendente:** conferir em produção. Sem migração nem variável nova.

## 2026-12-17: botão Reprogramar no histórico de envios
- **O que mudou:** em Canais → Histórico de envios, posts enviados, com falha ou cancelados ganharam o botão **Reprogramar**, ao lado de Apagar. Ele abre o mesmo painel lateral do Editar, para escolher nova data e hora e, se quiser, mudar texto e canal. "Agendar de novo" cria um post agendado novo com a mesma mídia; o original continua no canal. Nova rota `POST /api/channel-posts/reprogramar`, que usa o mesmo `reschedulePost` do MCP e respeita o filtro por modelo. Principais arquivos: `src/app/(dashboard)/channels/page.tsx`, `src/app/api/channel-posts/reprogramar/route.ts`.
- **Por quê:** pedido para reprogramar pelo painel, não só pelo MCP. Mídia da Biblioteca ou recuperada do canal só vai para canais do mesmo bot; mídia por link vai para qualquer canal.
- **Testes:** `npm test` (178 testes, incluindo a rota em `tests/reprogramar-post.test.ts`), `npx tsc --noEmit` sem erros e lint só com os 3 avisos antigos. Tela não aberta no navegador por falta do `.env`.
- **Pendente:** conferir o botão em produção com um post real. Sem migração nem variável nova.

## 2026-12-17: vídeo acima de 20 MB no post de canal
- **O que mudou:** quando o post leva mídia por link (upload feito no próprio post, fora da Biblioteca) e o Telegram responde "failed to get HTTP URL content", o servidor baixa o arquivo (só https público, até 50 MB) e o envia direto ao Telegram. A rota `/api/channel-posts` ganhou 60 s de limite para o "Publicar agora". Principais arquivos: `src/lib/channel-posts.ts` (`sendSingleMedia`, `downloadForUpload`), `src/app/api/channel-posts/route.ts`.
- **Por quê:** por link o Telegram só baixa até 20 MB (foto: 5 MB), mas o painel aceita upload de até 50 MB. Vídeos entre 20 e 50 MB falhavam. O link continua sendo a primeira tentativa, que é mais rápida.
- **Testes:** `npm test` (177 testes, incluindo `tests/midia-por-link.test.ts`), `npx tsc --noEmit` e lint sem erros. Não testado com o Telegram nem com um vídeo real.
- **Pendente:** o post que falhou em 2026-12-17 no Cofre Prévias não é reenviado sozinho: é preciso agendar de novo, de preferência no canal de prévias e não no Cofre. Vários vídeos grandes no mesmo minuto podem passar dos 60 s do cron; o que sobrar sai na rodada seguinte ou fica com falha. Sem migração nem variável nova.

## 2026-12-17: MCP reprograma post que já saiu
- **O que mudou:** nova ferramenta `reprogramar_post` no MCP (versão 1.7.0). Ela cria um post agendado novo com o texto e a mídia de um post já enviado, com falha ou cancelado. Dá para trocar o texto e o canal. O post original fica no canal e no histórico. Se a mídia foi apagada da Biblioteca, ela é recuperada da mensagem no canal: o bot encaminha a mensagem para o próprio cofre, guarda o arquivo e apaga a cópia. Em Canais, posts cuja mídia saiu da Biblioteca mostram "Apagada da Biblioteca" em vez de "Documento — sem prévia". Principais arquivos: `src/lib/channel-posts.ts` (`reschedulePost`), `src/lib/mcp/tools.ts`, `src/app/(dashboard)/channels/page.tsx`.
- **Por quê:** o Telegram não deixa mudar a data de uma mensagem já publicada. Reprogramar repete o post em outra data. Não funciona para álbum com mídia apagada, para post apagado do canal, nem para mídia mandada a canal de outro bot.
- **Testes:** `npm test` (173 testes, incluindo `tests/reprogramar-post.test.ts`) e `npx tsc --noEmit` sem erros. O lint mostra só os 3 avisos que já existiam em `channels/page.tsx`. Não testado com um post real nem com o Telegram; tela não aberta no navegador por falta do `.env`.
- **Pendente:** testar em produção com um post enviado. Quem usa o MCP pode precisar reconectar para ver a ferramenta. Sem migração nem variável nova.

## 2026-12-15: MCP edita post agendado
- **O que mudou:** nova ferramenta `editar_post_canal` no MCP: altera texto, horário e/ou canal de um post que ainda não saiu. `listar_posts_canal` agora devolve o `channelId` e o texto inteiro dos agendados e rascunhos. Arquivo principal: `src/lib/mcp/tools.ts`.
- **Por quê:** pelo MCP só dava para cancelar e agendar de novo. A ferramenta usa a mesma rota do painel, com as mesmas regras. O texto vinha cortado em 200 caracteres, e editar a partir dele perderia o final.
- **Testes:** `npm test` (incluindo `tests/mcp-editar-post.test.ts`) e `npx tsc --noEmit` sem erros. Não testado com um post real.
- **Pendente:** testar em produção; quem já usa o MCP pode precisar reconectar para ver a ferramenta. Sem migração nem variável nova.

## 2026-12-15: uma chave do MCP por pessoa
- **O que mudou:** o MCP aceita, além da `MCP_API_KEY`, chaves individuais em `MCP_API_KEYS` (`nome:chave`, separadas por vírgula), todas com acesso total. Os logs da Vercel mostram quem usou cada ferramenta, sem os argumentos. Principais arquivos: `src/lib/mcp/auth.ts`, `src/app/api/mcp/route.ts`; passo a passo no `README.md`.
- **Por quê:** dar acesso a outra pessoa e poder tirá-lo sem trocar a chave de todo mundo.
- **Testes:** `npm test` (incluindo `tests/mcp-auth.test.ts`) e `npx tsc --noEmit` sem erros. Não testado em produção.
- **Pendente:** conferir o acesso da outra pessoa em produção. `MCP_API_KEYS` já cadastrada na Vercel em 2026-12-15. Sem migração.

## 2026-12-15: rastreamento do x1 (conversa privada)
- **O que mudou:** em Marketing → Rastreamento dá para cadastrar contas de x1 e criar links `/go` que abrem o privado com a mensagem pronta e o código do clique. Com o bot conectado à conta (Telegram Business), a conversa iniciada é detectada sozinha e vai para o pixel (`Contact`, editável). Sem conexão, registra-se pelo código. PIX e venda do x1 são marcados no painel e saem como PIX gerado e compra. Principais arquivos: `src/lib/x1.ts`, `src/components/x1-section.tsx`, `src/app/api/tracking/x1`.
- **Por quê:** rodar anúncio para x1 além das prévias. Conversa sem código aparece no painel, mas não vai para o pixel, porque não dá para separar lead novo de contato antigo. O texto das conversas não é gravado.
- **Também corrigido:** link rastreado repassado a outra pessoa não herda mais o clique de quem o abriu primeiro.
- **Testes:** `npm test` e `npx tsc --noEmit` sem erros; seção do x1 vista no navegador com dados fictícios. Não testado com uma conta real do Telegram nem com o Meta.
- **Pendente:** testar com uma conta real. Migração `prisma/manual-migrations/2026-12-15_x1` já aplicada em produção em 2026-12-15. Sem variável nova.

## 2026-12-13: trocar o canal de um post agendado
- **O que mudou:** em Canais, o painel "Editar post agendado" ganhou o campo Canal (`src/app/(dashboard)/channels/page.tsx`); o `PATCH /api/channel-posts` aceita `channelId`.
- **Por quê:** antes era preciso apagar o post e criar outro para mudar o destino. Ao ir para um canal de outro bot, o post passa a sair por esse bot. Mídia da biblioteca só pode ir para canais do mesmo bot (limite do Telegram). Os links do texto não mudam.
- **Testes:** `npm test` (incluindo `tests/channel-post-edit.test.ts`) e `npx tsc --noEmit` sem erros. Tela não aberta no navegador nem testada com o Telegram por falta do `.env`.
- **Pendente:** conferir a tela com dados reais. Sem migração nem variável nova.

## 2026-12-13: regras para continuar o projeto em outro PC
- **O que mudou:** regras de trabalho em `AGENTS.md`, lidas pelo Claude via `CLAUDE.md`; criação deste histórico; passo do `.env` no `README.md`.
- **Por quê:** permitir que mais de uma pessoa altere o projeto sem perder o contexto.
- **Testes:** `npm test` com 137 testes passando e `npx tsc --noEmit` sem erros. O `npm run lint` já apontava 34 erros e 10 avisos antes desta mudança. O painel não foi aberto localmente por falta do `.env`.
- **Pendente:** configurar o `.env` em cada PC. Alterações anteriores a esta data estão no `git log`.
