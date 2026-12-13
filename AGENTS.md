<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# HOT Ops: regras do projeto

Mais de uma pessoa altera este projeto, em PCs diferentes e com assistentes de IA. O que não estiver no GitHub não existe para o outro PC. Responda em português simples.

## Ao começar

1. Rode `git status` e `git fetch`. Se não houver alteração local pendente, rode `git pull --ff-only`. Se houver alteração pendente ou divergência, avise a pessoa antes de mexer; nunca descarte trabalho.
2. Leia as entradas mais recentes de `docs/HISTORICO.md`.
3. Se `package-lock.json` mudou, rode `npm ci`.

## A cada alteração (obrigatório)

1. Na mesma alteração, acrescente uma entrada no topo de `docs/HISTORICO.md`, no formato descrito lá. Pergunta ou leitura sem mudança de arquivo não gera entrada.
2. Atualize também o documento que ficou desatualizado: `README.md` (uso e instalação), `.env.example` (variável nova, sem valor real), `worker/README.md` (worker), `docs/PLANO-OTIMIZACOES.md` (andamento do plano).
3. Rode `npm test` e `npx tsc --noEmit`. Registre no histórico o que falhou ou não foi testado.
4. O histórico vai no mesmo commit do código. Commit e push só quando a pessoa pedir; ao terminar, lembre que sem push o outro PC não recebe a alteração.

## Cuidados

- Push na `main` pode publicar em produção (Vercel). Avise antes de enviar.
- O `.env` pode apontar para o banco de produção (Supabase). Não rode `db:push`, `db:setup`, `db:seed`, migrações nem scripts de `scripts/` sem conferir o banco de destino e ter autorização.
- Mudança de banco: altere `prisma/schema.prisma` e crie `up.sql` e `down.sql` em `prisma/manual-migrations/AAAA-MM-DD_nome/`. Registre no histórico se a migração já foi aplicada em produção.
- O repositório é público. Nunca coloque senhas, tokens, chaves ou dados de clientes em arquivos versionados, inclusive no histórico.
- `ENCRYPTION_KEY` decifra os tokens dos bots e deve ser a mesma no painel e no worker. Não a troque.

## Onde fica cada coisa

- `src/app/(dashboard)`: telas do painel; `src/app/api`: rotas, webhooks, cron e MCP.
- `src/components`: componentes; `src/lib`: regras de negócio (bots, fluxo, pagamentos, mídia).
- `worker`: compressão de vídeos grandes, roda separado no Railway.
- `tests`: testes com Vitest e banco simulado.
