# HOT Ops

Clone operacional da Syntrex para uso interno: bots Telegram, canais, planos, funil (bump/upsell/downsell), PIX (AmploPay/mock), disparos, conversas e links.

## Local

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
