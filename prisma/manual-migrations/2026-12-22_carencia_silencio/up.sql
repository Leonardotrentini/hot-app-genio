-- Silêncio só depois de X horas do /start (0 = sempre, como antes). Aditivo.
-- Aplicar ANTES do deploy (o client novo lê a coluna nova).
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "quietGraceHours" INTEGER NOT NULL DEFAULT 0;
