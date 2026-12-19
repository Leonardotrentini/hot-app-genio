-- Desconto (%) nos planos das etapas de acesso vencendo/vencido. 0 = sem desconto. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê a coluna nova).
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "descontoPct" INTEGER NOT NULL DEFAULT 0;
