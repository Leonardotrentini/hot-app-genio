-- Reverte os campos do editor unificado. Mantém as etapas (id, gatilho, atraso, texto, mídia, botões, ordem).
DROP INDEX IF EXISTS "flow_steps_botId_publicado_idx";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "audioUrl";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "planIdsJson";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "publicado";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "publicadoEm";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "rascunhoJson";
ALTER TABLE "flow_steps" DROP COLUMN IF EXISTS "excluirAoPublicar";
