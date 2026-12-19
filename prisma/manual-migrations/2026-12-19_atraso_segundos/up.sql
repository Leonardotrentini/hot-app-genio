-- Segundos do atraso das etapas do fluxo (somam ao atrasoMinutos). Aditivo.
-- Aplicar ANTES do deploy (o client novo lê a coluna nova).
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "atrasoSegundos" INTEGER NOT NULL DEFAULT 0;
