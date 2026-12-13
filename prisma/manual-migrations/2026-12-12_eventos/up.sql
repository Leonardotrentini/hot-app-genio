-- Fase 0 (rastreamento para insights). Aditivo: só cria a tabela "events".
-- Aplicar antes do deploy (SQL editor do Supabase ou `prisma db push`).
CREATE TABLE IF NOT EXISTS "events" (
  "id" TEXT NOT NULL,
  "tipo" TEXT NOT NULL,
  "botId" TEXT,
  "channelId" TEXT,
  "telegramUserId" TEXT,
  "stepId" TEXT,
  "postId" TEXT,
  "orderId" TEXT,
  "valorCents" INTEGER,
  "quantidade" INTEGER,
  "origem" TEXT,
  "metaJson" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "events_tipo_createdAt_idx" ON "events"("tipo", "createdAt");
CREATE INDEX IF NOT EXISTS "events_botId_tipo_createdAt_idx" ON "events"("botId", "tipo", "createdAt");
CREATE INDEX IF NOT EXISTS "events_channelId_tipo_createdAt_idx" ON "events"("channelId", "tipo", "createdAt");
CREATE INDEX IF NOT EXISTS "events_stepId_tipo_idx" ON "events"("stepId", "tipo");
CREATE INDEX IF NOT EXISTS "events_postId_tipo_idx" ON "events"("postId", "tipo");
CREATE INDEX IF NOT EXISTS "events_orderId_idx" ON "events"("orderId");
CREATE INDEX IF NOT EXISTS "events_botId_telegramUserId_tipo_createdAt_idx" ON "events"("botId", "telegramUserId", "tipo", "createdAt");
