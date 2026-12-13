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

## Webhook Telegram em local

Use ngrok/cloudflared, defina `APP_URL` e registre webhook no bot.

## AmploPay

Em **Pagamentos**: desative MOCK e salve Public/Secret Key.  
Webhook: `POST /api/webhooks/amplopay`

## Telas

Dashboard · Estatísticas · Transações · Conversas · Bots · Canais · Planos · Funil · Membros · Disparos · Segmentos · Links · Pagamentos · Lojinha · Códigos


## Vídeos grandes (> 49 MB): worker de compressão
A Vercel envia direto ao cofre só arquivos até 49 MB. Vídeos maiores ficam com status
`compress` e são processados por um worker separado (Node + ffmpeg, Docker) no Railway, que
comprime para ≤ 48 MB (ou divide em partes) e envia ao cofre. Como subir e quais variáveis
usar: [worker/README.md](worker/README.md). Sem o worker rodando, esses vídeos ficam
“Aguardando compressão” no painel.
