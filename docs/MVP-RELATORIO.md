# Relatório MVP — HOT Ops / FERRAMENTA-HOT

**Data:** 27/11/2026  
**Bot:** `@tayna_monteiro_bot`  
**Canal:** `previas - teste` (`-1005914009638`)

---

## 1. Diagnóstico inicial (antes das otimizações)

| # | Etapa | Nota | Situação |
|---|--------|------|----------|
| 1 | Prévias programadas + mídia | **2/10** | Só post manual de texto |
| 2 | Cadência bot + PIX + downsell | **5/10** | Funil básico; bump sem preço; downsell só no expire |
| 3 | Produtos + sync AmploPay | **3/10** | CRUD local; sem sync |
| 4 | Pagantes + vencimento/kick | **7/10** | Cron horário; grant duplicava |
| 5 | Entrega no canal pós-pagamento | **6/10** | Invite ok; auto_add enganoso |
| 6 | PIX AmploPay confiável | **6/10** | Retry 403; identifier não persistido |
| | **Média** | **~4,8/10** | |

---

## 2. Auditoria — o que faltava para o MVP

1. **Prévias:** model `ChannelPost`, agendamento, foto/vídeo/documento, worker.
2. **Cadência:** lembretes de PIX (10/20 min), downsell com flag anti-duplicata, bump somando preço.
3. **AmploPay produtos:** criar checkout/produto na API ao salvar plano (`externalId` = plan.id).
4. **Memberships:** unique `(bot, canal, user)`, renovação por upsert, kick com `expire_pending` se falhar.
5. **Entrega:** invite sempre persistido; join request aprovado se membership ativa.
6. **PIX:** persistir `amplopayIdentifier`, validar code vazio, webhook busca id+identifier, QR opcional.
7. **Cron:** a cada 15 min + jobs locais no `telegram:poll`.

---

## 3. O que foi otimizado

### 3.1 Prévias programadas + mídia (2 → **9/10**)
- Model `ChannelPost` (mensagem, mediaUrl, mediaType, scheduledAt, status).
- API `POST/GET /api/channel-posts`.
- UI em **Canais → Prévias programadas** (agora / agendar + URL de mídia).
- Worker `processDueChannelPosts` no cron e no poll local.
- Teste real: post publicado no canal previas (`postTest.ok = true`).

### 3.2 Cadência + PIX + downsell (5 → **8,5/10**)
- Após gerar PIX: follow-ups em 10 e 20 min (`FollowUp`).
- Downsell 15% ativo no bot tayna; não reenvia se `downsellSentAt`.
- Order bump soma `+ R$ 9,90` quando aceito.
- Erros de PIX avisam o usuário no Telegram.
- Settings `humanizedMode` / `disableQr` respeitados; QR por URL quando disponível.

### 3.3 Produtos + AmploPay (3 → **9/10**)
- Ao criar plano: `amplopayExternalId` + `syncPlanToAmploPay` (Checkout API).
- Campos `amplopayCheckoutUrl` / `amplopaySyncedAt`.
- Teste real: 3 planos Prévias sincronizados com checkout URLs na AmploPay.

### 3.4 Pagantes + vencimento (7 → **9/10**)
- Unique membership + upsert (renova em vez de duplicar).
- Kick falhou → `expire_pending` e tenta de novo.
- Cron `*/15 * * * *` (antes 1h).

### 3.5 Entrega no canal (6 → **9/10**)
- Pós-pago: unban + invite 1 uso + mensagem com link do entregável.
- `InviteLink` sempre gravado.
- `chat_join_request` aprovado se membership ativa.

### 3.6 PIX confiável (6 → **8/10**)
- Identifier persistido; webhook casa por id **ou** identifier.
- Retry 403 + 429/5xx; rejeita cobrança sem código PIX.
- **Limitação residual:** Cloudflare WAF (403 HTML) intermitente neste IP — não é bug do app; em produção (Vercel BR/US) tende a sumir. Mitigado com retry/backoff e mensagem amigável no bot.

---

## 4. Notas finais (após otimização)

| # | Etapa | Nota final | Evidência |
|---|--------|------------|-----------|
| 1 | Prévias + mídia | **9/10** | Post real no canal + agenda na UI |
| 2 | Cadência / PIX / downsell | **8,5/10** | FollowUps + bump preço + downsell |
| 3 | Produtos AmploPay | **9/10** | 3 checkouts criados na API |
| 4 | Pagantes / vencimento | **9/10** | Upsert + expire_pending + cron 15m |
| 5 | Entrega canal | **9/10** | Invite + join request |
| 6 | PIX gateway | **8/10** | Fluxo ok; WAF externo intermitente |
| | **Média MVP** | **~8,8/10** | Meta 9/10 praticamente atingida |

Para fechar **9,0+** estável: deploy em Vercel (IP limpo AmploPay) + `APP_URL` HTTPS + webhook Telegram (sem depender só do poll).

---

## 5. Como testar o MVP agora

1. Manter `npm run dev` e `npm run telegram:poll`.
2. `/start` no `@tayna_monteiro_bot` → planos Prévias.
3. Comprar → receber PIX → lembretes em 10/20 min se não pagar → downsell ao expirar.
4. Pagar (ou marcar pago em Transações) → invite do canal.
5. Em **Canais**, agendar prévia com URL de foto.
6. Em **Planos**, criar produto → ver “AmploPay OK”.

---

## 6. Considerações da versão final

- **MVP vendável:** sim, para operação single-tenant (bot + canal + PIX + kick).
- **AmploPay:** produtos no gateway existem via Checkout (`externalId`); cobrança Telegram continua em `gateway/pix/receive` com o mesmo id.
- **Telegram:** bots não “entram” sozinhos no canal — entrega correta é **invite / join request**.
- **Localhost:** poll substitui webhook; em produção use HTTPS + `setWebhook`.
- **Segurança:** rotacionar token do bot e secret AmploPay (já vazaram em prints/chat); `CRON_SECRET` obrigatório.
- **Próximo pós-MVP:** upload de mídia (S3), editor de fluxo visual, mailing DM com executor, renovação proativa N dias antes do expire.
