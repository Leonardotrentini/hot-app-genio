# HOT Ops

Clone operacional da Syntrex para uso interno: bots Telegram, canais, planos, funil (bump/upsell/downsell), PIX (AmploPay/mock), disparos, conversas e links.

## Local

Antes de instalar, copie `.env.example` para `.env` e preencha os valores (peça a quem administra o projeto, por um canal seguro). Sem `DATABASE_URL`, o `npm install` falha. O `.env` não vai para o GitHub: configure um em cada PC.

**Atenção:** `npm run db:setup` altera o banco indicado no `.env`. Use só com um banco de desenvolvimento, nunca com o de produção.

Regras de trabalho: [AGENTS.md](AGENTS.md). Últimas alterações: [docs/HISTORICO.md](docs/HISTORICO.md).

```bash
npm install
npm run db:setup
npm run dev
```

http://localhost:3000  
Login: o `ADMIN_EMAIL` e o `ADMIN_PASSWORD` do seu `.env` (o `db:setup` cria esse usuário). Nunca escreva a senha aqui: o repositório é público.

Para trocar a senha de um usuário (pergunta a senha nova sem mostrar na tela, e vale para o banco do `.env`):

```bash
npx tsx --env-file=.env scripts/trocar-senha.ts email@do.painel
```

## Fluxo do bot (modo guiado)

1. `/start` → mensagem, mídia, efeito e até 8 botões (próxima etapa, plano, todos os planos ou link)  
2. Planos  
3. Order Bump (se ativo)  
4. PIX (mock ou AmploPay)  
5. Pagou → entrega no canal + upsell  
6. PIX expirou → downsell  
7. Mock: lead envia `/paguei` ou marque pago em **Transações**

## Bônus dos planos

Em **Planos**, cada plano aceita até 5 bônus. Eles saem depois do acesso, cada um numa mensagem, uma vez por pagamento:

- **No privado, pelo bot:** texto e/ou até 10 fotos e vídeos, do cofre ou do computador. Vídeo acima de 49 MB é diminuído no navegador (Chrome ou Edge) antes de subir; com mais de uns 10 minutos, poste no canal-cofre pelo app do Telegram e escolha do cofre.
- **Acesso a outro canal:** convite individual; dura o mesmo que o plano.
- **Link:** o bot manda o endereço.
- **Manual:** o bot avisa que vem em breve e o pedido fica marcado em **Transações** até "Bônus entregue".

Se o bot não conseguir enviar um bônus, ele também aparece em Transações para entregar à mão.

## Auto-resposta

Quando o lead escreve um texto no bot (que não seja comando), ele recebe uma mensagem curta com os botões dos planos ativos.
Com PIX pendente, recebe como pagar no copia e cola e os botões do PIX dele. Configure em Bots → bot → Configurações →
Auto-resposta, ou no MCP (`atualizar_bot`: `textoAutoResposta` e `textoAutoRespostaPix`). Mensagem vazia = desligada.

Sai no máximo uma a cada 30 minutos por lead e não mexe na sequência do fluxo: se outra mensagem automática saiu há menos
de 1 minuto ou vai sair no próximo, a resposta espera a vez dela (até 10 minutos).

## Radar (operações do mercado)

Em Visão geral → Radar fica a biblioteca das operações que mineramos: quem modelar e com quem fazer parceria. Não tem ligação
com os bots nem com a Biblioteca de mídias, e o seletor de modelo do menu não filtra esta tela.

1. **Nova operação:** nome, um link e a confirmação obrigatória. O resto se completa na ficha.
2. **Nova medição:** preencha só o que souber. Vazio é "não sei", nunca zero. Cada medição é guardada; a digitada errada pode ser
   desconsiderada, mas não apagada. O crescimento aparece com duas medições separadas por 7 dias ou mais.
3. **Score (0 a 100):** um para Modelar oferta e outro para Parceria, com a nota e o motivo de cada critério. Confiança abaixo de
   50% aparece como "Provisório". É só sugestão: o status nunca muda sozinho. Pesos e faixas em `src/lib/radar/config.ts`.
4. **Testando** exige a resposta de "O que vamos testar a partir disso?".

Registre só dados públicos e comerciais. O painel não acessa os links cadastrados. Foto e prints ficam no bucket privado `radar`
do Supabase, criado no primeiro envio. No MCP: `radar_listar`, `radar_ver`, `radar_criar`, `radar_atualizar` e `radar_registrar_medicao`.

## Mídia protegida nas etapas (Cadência)

Na etapa com mídia, o editor de Cadência mostra três opções (também no MCP). A mensagem padrão do /start tem as mesmas opções, em Configurações ou no topo do Fluxo do bot (no MCP, `atualizar_bot`):

- **Spoiler (faíscas):** a foto ou o vídeo chega coberto e só aparece quando o lead toca.
- **Proteger conteúdo:** bloqueia encaminhar e salvar a mídia (e o print na maioria dos celulares).
- **Apagar após X segundos** (5 a 3600, sugestão 25): conta a partir do envio e apaga só a mídia com a legenda.
  Os botões vão numa mensagem separada ("👇") e os planos continuam no chat.

A exclusão fica gravada em `pending_deletions`. Até 40 s ela é feita logo depois do envio (`after()`). O cron
`/api/cron/pending-deletions`, que roda a cada minuto, apaga o que tiver sobrado. Ela não respeita o horário de silêncio.
O mesmo cron manda as etapas do fluxo no horário; as com atraso em segundos (até 90 s) saem por um `after()` logo depois do /start.
A recuperação de PIX também sai por ele, com até cerca de 1 min de atraso.
Cada bot aceita até 30 etapas de recuperação. Sai uma por minuto para cada pessoa, na ordem, e várias pessoas são atendidas ao mesmo tempo.
Para testar só o cron, defina `APAGAR_SO_PELO_CRON=1`.

## Rastreamento de anúncios (Meta)

Em Marketing → Rastreamento: cadastre o pixel com a modelo, crie um link `/go` por operação e use esse link no anúncio.

- **Destino "Grupo / canal":** grupo de prévias. Conta "Entrou no grupo". Canais de plano e cofres não contam.
- **Destino "Bot (start)":** qualquer bot, inclusive um bot chamado de x1. Conta "Start no bot" com o nome do bot no evento.
- **Destino "Conta pessoal":** conversa com uma conta do Telegram, sem bot (veja a seção seguinte).

PIX gerado e compra saem sozinhos, com o valor, para todos os bots da modelo. Tire o código de teste do pixel antes de
rodar anúncio. O webhook extra é opcional: manda uma cópia de cada conversão para outra ferramenta.

## x1 automático (venda no privado)

O anúncio leva ao link `/go` de uma conta x1 (Marketing → Rastreamento), que abre a conversa privada com a mensagem
já escrita e o código do clique. Com o bot conectado à conta pelo **Telegram Business**, tudo é automático:

1. **Conectar:** na conta do x1 (precisa de Telegram Premium), Configurações → Telegram Business → Chatbots →
   escolher o bot e liberar para quem não é contato. A conta tem que estar cadastrada no painel no mesmo bot.
2. **Montar o fluxo:** no editor de Cadência do bot, etapas com o gatilho **"No x1"** (ou `gatilho: "x1"` no MCP).
   Usam as mídias da Biblioteca do bot. Atraso até 23 h, porque o Telegram só deixa o bot escrever pela conta até
   24 h depois da última mensagem recebida.
3. **Na conversa:** a 1ª mensagem com o código do anúncio dispara as etapas, que saem pela própria conta. Links
   `t.me/<bot>` do texto (use o link camuflado) e botões de plano abrem o bot com o código do clique.
4. **No bot:** quem chega por esse link vê os planos na hora (sem boas-vindas) e paga o PIX normal. O bot entrega o
   acesso do canal do plano e segue o fluxo "Depois da compra". A venda fica atribuída ao anúncio do x1.

As etapas do x1 param quando a pessoa compra (neste bot ou em outro do funil) ou quando o dono da conta responde à mão.
Quem escreve sem o código, como um contato antigo, não recebe nada.

## Prévia dos posts como no Telegram

Em Canais, a Cadência, o Editar e o Reprogramar mostram o post como ele vai aparecer no canal, já com mídia e botões.
No Histórico de envios, o modo **Telegram** mostra os posts de um canal em sequência, enviados e agendados, com Editar,
Reprogramar e Apagar embaixo de cada um. Na lista, use **Ver como no Telegram**.

**Editar legenda e mídia** (posts já enviados): muda a legenda, a foto/vídeo ou as duas no próprio canal, sem mudar o lugar
nem os botões. A mídia nova vem da Biblioteca ou do computador; a antiga fica na Biblioteca, na pasta `trocadas`. Em álbum e
post só de texto muda só o texto. Post antigo, enviado antes de o painel guardar o número da mensagem, pede o link do post na
primeira edição. No MCP: `editar_post_enviado`.

## Botões nos posts de canal

Os posts de canal podem ter botões de link abaixo da mensagem: até 8, um por linha, texto com até 64 caracteres, link
`https://` ou `tg://`.

- **No post** (Canais → Cadência, Editar ou Reprogramar): escolha "Botões padrão do canal", "Botões só deste post" ou
  "Sem botões".
- **No canal** (Canais → Editar): os **botões padrão** saem em todo post sem botões próprios, inclusive nos já agendados
  e nos criados pelo lote de pasta.
- **Álbum:** o Telegram não aceita botão em álbum. O álbum sai e, logo depois, vai uma mensagem curta com os botões.
  O texto dela é configurado no canal (padrão "👇").
- **Rastreamento:** link `t.me/bot?start=…` no botão ganha o código do post, como acontece com os links do texto.
- **No MCP:** `botoes` em `agendar_post_canal`, `agendar_lote_pasta`, `editar_post_canal` e `reprogramar_post`;
  `botoesPadrao` e `textoBotoesAlbum` em `editar_canal`.

## Webhook Telegram em local

Use ngrok/cloudflared, defina `APP_URL` e registre webhook no bot.

## AmploPay

Em **Pagamentos**: desative MOCK e salve Public/Secret Key.  
Webhook: `POST /api/webhooks/amplopay`. Cadastre o token dele em `AMPLOPAY_WEBHOOK_TOKEN`: com o token, o pagamento é
aceito na hora; sem ele, cada aviso precisa ser confirmado por consulta.

A AmploPay limita as consultas de status (erro 429). Quando isso acontece, o sistema para de consultar pelo tempo que ela
pede, o pedido continua pendente e quem avisou que pagou é conferido primeiro, pelo cron de 1 minuto
(`src/lib/confirmar-pagamento.ts`). Um PIX só vence depois de confirmado que não foi pago (ou após 24 h sem resposta).

## MCP (usar o HOT Ops pelo Claude)

Cada pessoa usa a própria chave, sempre com **acesso total** (preços, posts, fluxos, membros).

1. Gere uma chave: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Na Vercel, acrescente `nome:chave` em `MCP_API_KEYS` (separe pessoas com vírgula) e publique de novo.
3. Envie a chave por um canal seguro. No PC da pessoa:
   `claude mcp add -s user --transport http hot-ops https://SEU-DOMINIO/api/mcp --header "Authorization: Bearer CHAVE"`

Para tirar o acesso, apague o par da pessoa e publique de novo. A `MCP_API_KEY` continua valendo como
chave principal. Os logs da Vercel mostram quem usou cada ferramenta (linhas `[mcp]`).

**Áudio nas etapas do fluxo pelo MCP:**
- **Arquivo no computador:** `preparar_upload_audio` devolve uma URL assinada (vale 2 h). Suba o arquivo com `curl -X PUT` e depois chame `anexar_audio_etapa` com o `audioUrl`.
- **Arquivo num link (Drive, Dropbox ou https):** chame `anexar_audio_etapa` direto com o link.

Áudio `.ogg` (Opus) sai como mensagem de voz. Para converter: `ffmpeg -i a.mp3 -c:a libopus -ac 1 -b:a 48k a.ogg`.

## Telas

Dashboard · Estatísticas · Transações · Conversas · Bots · Canais · Planos · Funil · Membros · Disparos · Segmentos · Links · Pagamentos · Lojinha · Códigos


## Subir mídia direto no cofre
Fotos e vídeos postados à mão no canal-cofre de um bot (pelo app do Telegram, no PC ou no celular) entram sozinhos na
Biblioteca desse bot, já prontos. A 1ª hashtag da legenda vira a pasta (`#vip`, `#previas/canal`); sem hashtag, a mídia vai
para a pasta `cofre`. Mande o vídeo como vídeo, não como arquivo. É o jeito mais seguro para vídeos (o app do Telegram grava
largura e altura certas) e não depende do limite de download do Drive.

## Vídeos grandes (> 49 MB): worker de compressão
A Vercel envia direto ao cofre só arquivos até 49 MB. Vídeos maiores ficam com status
`compress` e são processados por um worker separado (Node + ffmpeg, Docker) no Railway, que
comprime para ≤ 48 MB (ou divide em partes) e envia ao cofre. Como subir e quais variáveis
usar: [worker/README.md](worker/README.md). Sem o worker rodando, esses vídeos ficam
“Aguardando compressão” no painel.
