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
