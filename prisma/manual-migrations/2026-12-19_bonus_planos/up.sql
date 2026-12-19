-- Bônus dos planos. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "Plan" ADD COLUMN IF NOT EXISTS "bonusJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "bonusManual" TEXT;
