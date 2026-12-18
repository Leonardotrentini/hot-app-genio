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
Login: `admin@local.dev` / `admin123`

## Fluxo do bot (modo guiado)

1. `/start` → mensagem + CTA  
2. Planos  
3. Order Bump (se ativo)  
4. PIX (mock ou AmploPay)  
5. Pagou → entrega no canal + upsell  
6. PIX expirou → downsell  
7. Mock: lead envia `/paguei` ou marque pago em **Transações**

## Mídia protegida nas etapas (Cadência)

Na etapa com mídia, o editor de Cadência mostra três opções (também no MCP, e para a mídia do /start em `atualizar_bot`):

- **Spoiler (faíscas):** a foto ou o vídeo chega coberto e só aparece quando o lead toca.
- **Proteger conteúdo:** bloqueia encaminhar e salvar a mídia (e o print na maioria dos celulares).
- **Apagar após X segundos** (5 a 3600, sugestão 25): conta a partir do envio e apaga só a mídia com a legenda.
  Os botões vão numa mensagem separada ("👇") e os planos continuam no chat.

A exclusão fica gravada em `pending_deletions`. Até 40 s ela é feita logo depois do envio (`after()`). O cron
`/api/cron/pending-deletions`, que roda a cada minuto, apaga o que tiver sobrado. Ela não respeita o horário de silêncio.
Para testar só o cron, defina `APAGAR_SO_PELO_CRON=1`.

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
Webhook: `POST /api/webhooks/amplopay`

## MCP (usar o HOT Ops pelo Claude)

Cada pessoa usa a própria chave, sempre com **acesso total** (preços, posts, fluxos, membros).

1. Gere uma chave: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Na Vercel, acrescente `nome:chave` em `MCP_API_KEYS` (separe pessoas com vírgula) e publique de novo.
3. Envie a chave por um canal seguro. No PC da pessoa:
   `claude mcp add -s user --transport http hot-ops https://SEU-DOMINIO/api/mcp --header "Authorization: Bearer CHAVE"`

Para tirar o acesso, apague o par da pessoa e publique de novo. A `MCP_API_KEY` continua valendo como
chave principal. Os logs da Vercel mostram quem usou cada ferramenta (linhas `[mcp]`).

## Telas

Dashboard · Estatísticas · Transações · Conversas · Bots · Canais · Planos · Funil · Membros · Disparos · Segmentos · Links · Pagamentos · Lojinha · Códigos


## Vídeos grandes (> 49 MB): worker de compressão
A Vercel envia direto ao cofre só arquivos até 49 MB. Vídeos maiores ficam com status
`compress` e são processados por um worker separado (Node + ffmpeg, Docker) no Railway, que
comprime para ≤ 48 MB (ou divide em partes) e envia ao cofre. Como subir e quais variáveis
usar: [worker/README.md](worker/README.md). Sem o worker rodando, esses vídeos ficam
“Aguardando compressão” no painel.
