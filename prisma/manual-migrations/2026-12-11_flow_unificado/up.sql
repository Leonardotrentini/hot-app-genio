-- Aplicado com `prisma db push`. Aditivo: as 82 etapas existentes ficam publicadas (default true).
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "audioUrl" TEXT;
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "planIdsJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "publicado" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "publicadoEm" TIMESTAMP(3);
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "rascunhoJson" TEXT;
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "excluirAoPublicar" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "flow_steps_botId_publicado_idx" ON "flow_steps"("botId", "publicado");
-- marca a data de publicação das etapas que já existiam
UPDATE "flow_steps" SET "publicadoEm" = "createdAt" WHERE "publicadoEm" IS NULL AND "publicado" = true;
