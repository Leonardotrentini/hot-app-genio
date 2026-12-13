DROP INDEX IF EXISTS "media_botId_source_sourceRef_idx";
ALTER TABLE "media" DROP COLUMN IF EXISTS "tamanhoOriginalBytes";
ALTER TABLE "media" DROP COLUMN IF EXISTS "comprimido";
ALTER TABLE "media" DROP COLUMN IF EXISTS "duracaoSeg";
ALTER TABLE "media" DROP COLUMN IF EXISTS "progresso";
ALTER TABLE "media" DROP COLUMN IF EXISTS "tentativas";
ALTER TABLE "media" DROP COLUMN IF EXISTS "parte";
ALTER TABLE "media" DROP COLUMN IF EXISTS "partes";
ALTER TABLE "media_import_jobs" DROP COLUMN IF EXISTS "canal";
-- (a mudança de pasta "" → "videos" não é revertida automaticamente)
