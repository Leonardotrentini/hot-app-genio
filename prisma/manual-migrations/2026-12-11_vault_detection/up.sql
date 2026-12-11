-- Aplicado com `prisma db push` (aditivo: tabela nova + colunas opcionais).
CREATE TABLE IF NOT EXISTS "detected_chats" (
  "id" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "chatId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "botStatus" TEXT NOT NULL,
  "canPostMessages" BOOLEAN NOT NULL DEFAULT false,
  "canDeleteMessages" BOOLEAN NOT NULL DEFAULT false,
  "canInviteUsers" BOOLEAN NOT NULL DEFAULT false,
  "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "detected_chats_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "detected_chats_botId_fkey" FOREIGN KEY ("botId") REFERENCES "Bot"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "detected_chats_botId_chatId_key" ON "detected_chats"("botId", "chatId");
CREATE INDEX IF NOT EXISTS "detected_chats_botId_botStatus_idx" ON "detected_chats"("botId", "botStatus");
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "vaultTitle" TEXT;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "vaultStatus" TEXT;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "vaultError" TEXT;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "vaultCheckedAt" TIMESTAMP(3);
