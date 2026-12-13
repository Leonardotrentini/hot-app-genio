# Worker de vídeos grandes (Railway)

O painel roda na Vercel, que não aguenta ffmpeg em vídeo grande (tempo, memória e /tmp).
Por isso, vídeo acima de **49 MB** não é baixado pela Vercel: a mídia fica com status
`compress` e este worker faz o resto.

```
Vercel (painel/MCP)                       Worker (Railway, Docker com ffmpeg)
importar → status "compress"  ──banco──▶  pega o item → "compressing" (com %)
                                          baixa para o disco → ffmpeg → envia ao cofre
                              ◀─banco──   "ready" (tamanho original → final) ou "error"
```

## O que ele faz com cada vídeo
1. Baixa do Drive/Dropbox para o disco (stream, sem carregar tudo na memória).
2. Lê a duração com `ffprobe` e calcula o bitrate para o arquivo final ficar **≤ 48 MB**.
3. Tenta, nesta ordem:
   - resolução original, H.264 (`libx264 -preset veryfast`) em **2 passadas**, AAC 128k, `-movflags +faststart`;
   - se não couber (ou a qualidade ficaria ruim), **720p** e tenta de novo;
   - se ainda não couber, **divide em partes ≤ 48 MB** (“parte 1/2”, “parte 2/2”), cada uma uma
     mídia separada, em ordem na mesma pasta.
4. Envia ao canal-cofre do bot e grava `file_id`, tamanho original, tamanho final, duração.
5. Falhou? Volta para a fila e tenta até **3 vezes**; depois vira `error` com o motivo.
   Item preso em `compressing` por mais de 30 min (worker reiniciou) volta para a fila sozinho.

Com `TELEGRAM_LOCAL_API_URL` definido, o worker **envia direto sem comprimir** (até 2 GB).

## Subir no Railway
1. Railway → **New Project → Deploy from GitHub repo** → escolha este repositório.
2. No serviço criado: **Settings → Config-as-code → Railway config file** = `worker/railway.json`
   (ele aponta o build para `worker/Dockerfile`; o contexto é a raiz do repositório).
3. **Variables** (copie os valores da Vercel; nada disso vai no código):

| Variável | Obrigatória | Para quê |
|---|---|---|
| `DATABASE_URL` | sim | mesmo banco do painel (pode ser a URL do pooler, igual à da Vercel) |
| `ENCRYPTION_KEY` | sim | **a mesma da Vercel** — decifra o token de cada bot |
| `GOOGLE_DRIVE_API_KEY` ou `GOOGLE_SERVICE_ACCOUNT_JSON` | para Drive | baixar do Google Drive |
| `DROPBOX_ACCESS_TOKEN` ou `DROPBOX_REFRESH_TOKEN` + `DROPBOX_APP_KEY` + `DROPBOX_APP_SECRET` | para Dropbox | baixar do Dropbox |
| `TELEGRAM_LOCAL_API_URL` | não | Local Bot API Server (envia até 2 GB sem comprimir) |
| `WORKER_POLL_SECONDS` | não | intervalo entre checagens da fila (padrão 15) |
| `WORKER_TMP_DIR` | não | pasta de trabalho (padrão: /tmp do container) |
| `WORKER_TARGET_MB` | não | tamanho máximo de cada arquivo final (padrão e máximo 48) |
| `FFMPEG_PATH` / `FFPROBE_PATH` | não | só se o ffmpeg não estiver no PATH |

4. Deploy. Nos logs deve aparecer `worker iniciado · ffmpeg version …`.
   Recursos: 1 vCPU / 1 GB de RAM dão conta; um vídeo de 80 MB leva ~1–3 min.

Rodar local (precisa de ffmpeg instalado): `npx tsx --env-file=.env worker/index.ts --once`

## Opcional: Local Bot API Server (arquivos até 2 GB, sem comprimir)
A Bot API oficial aceita no máximo 50 MB por upload. O servidor `telegram-bot-api` (oficial do
Telegram, roda por sua conta) aceita até 2 GB.

1. Em https://my.telegram.org → **API development tools**, crie um app e anote `api_id` e `api_hash`
   (são credenciais: guarde só nas variáveis do Railway, nunca no código).
2. Railway → **New → Docker Image** → `aiogram/telegram-bot-api:latest`.
   Variáveis: `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, e `TELEGRAM_LOCAL=1`.
   Adicione um **Volume** montado em `/var/lib/telegram-bot-api`.
3. Use a rede privada do Railway: no worker, `TELEGRAM_LOCAL_API_URL=http://<nome-do-servico>.railway.internal:8081`.
4. Cada bot precisa sair da nuvem oficial uma vez antes de usar o servidor local
   (`https://api.telegram.org/bot<TOKEN>/logOut`). Depois disso o bot passa a funcionar **só**
   pelo servidor local — por isso, só defina `TELEGRAM_LOCAL_API_URL` no worker se todos os
   bots usarem esse servidor também na Vercel. Na dúvida, fique com a compressão (padrão).
