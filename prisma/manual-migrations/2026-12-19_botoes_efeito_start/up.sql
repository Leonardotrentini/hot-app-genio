-- Botões e efeito da mensagem padrão do /start. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "startBotoesJson" TEXT;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "startEfeito" TEXT;
