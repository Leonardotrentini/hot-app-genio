-- Etapa 1 (Modelos). Aditivo. Aplicar ANTES do deploy (o client novo lê Bot.modeloId).
CREATE TABLE IF NOT EXISTS "modelos" (
  "id" TEXT NOT NULL,
  "nome" TEXT NOT NULL,
  "cor" TEXT NOT NULL DEFAULT '#9dff14',
  "notas" TEXT,
  "ativo" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "modelos_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "modelos_nome_key" ON "modelos"("nome");
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "modeloId" TEXT;
CREATE INDEX IF NOT EXISTS "Bot_modeloId_idx" ON "Bot"("modeloId");
DO $$ BEGIN
  ALTER TABLE "Bot" ADD CONSTRAINT "Bot_modeloId_fkey" FOREIGN KEY ("modeloId") REFERENCES "modelos"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
