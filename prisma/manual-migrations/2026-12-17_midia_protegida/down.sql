DROP TABLE IF EXISTS "pending_deletions";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "startApagarAposSegundos";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "startProtegerConteudo";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "startSpoiler";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "apagarAposSegundos";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "protegerConteudo";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "spoiler";
