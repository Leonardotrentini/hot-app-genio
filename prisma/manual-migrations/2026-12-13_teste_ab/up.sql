-- Teste A/B por etapa do fluxo: versão B (texto, mídia, planos) + início do teste
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "abJson" TEXT;
