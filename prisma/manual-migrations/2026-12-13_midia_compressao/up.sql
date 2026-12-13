-- Aplicado com `prisma db push` (aditivo: colunas novas com default/nulas).
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "tamanhoOriginalBytes" BIGINT;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "comprimido" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "duracaoSeg" INTEGER;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "progresso" INTEGER;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "tentativas" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "parte" INTEGER;
ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "partes" INTEGER;
CREATE INDEX IF NOT EXISTS "media_botId_source_sourceRef_idx" ON "media"("botId", "source", "sourceRef");
ALTER TABLE "media_import_jobs" ADD COLUMN IF NOT EXISTS "canal" TEXT;

-- Dados: o que caiu em "(sem pasta)" vai para "videos", depois da maior ordem da pasta (sem colidir).
UPDATE "media" m SET "pasta" = 'videos', "ordem" = s.base + s.rn
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "botId" ORDER BY "ordem", "createdAt") AS rn,
         COALESCE((SELECT MAX(x."ordem") FROM "media" x WHERE x."botId" = media."botId" AND x."pasta" = 'videos'), 0) AS base
  FROM "media" WHERE "pasta" = ''
) s
WHERE m.id = s.id;
