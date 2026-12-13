-- Extras: avisos e relatórios no Telegram por modelo. Aditivo. Aplicar ANTES do deploy.
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisoChatId" TEXT;
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisoBotId" TEXT;
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisoCodigo" TEXT;
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisoCodigoExpira" TIMESTAMP(3);
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisosJson" TEXT;
ALTER TABLE "modelos" ADD COLUMN IF NOT EXISTS "avisosEstadoJson" TEXT;
