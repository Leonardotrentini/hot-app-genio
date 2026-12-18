-- Mídia com spoiler, conteúdo protegido e exclusão automática. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "spoiler" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "protegerConteudo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "apagarAposSegundos" INTEGER;

ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "startSpoiler" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "startProtegerConteudo" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "startApagarAposSegundos" INTEGER;

CREATE TABLE IF NOT EXISTS "pending_deletions" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "messageId" INTEGER NOT NULL,
  "deleteAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pendente',
  "tentativas" INTEGER NOT NULL DEFAULT 0,
  "erro" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "pending_deletions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "pending_deletions_status_deleteAt_idx" ON "pending_deletions"("status", "deleteAt");
