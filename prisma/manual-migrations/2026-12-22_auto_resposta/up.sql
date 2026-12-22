-- Auto-resposta quando o lead escreve no bot. autoRespostaTexto vazio = desligada. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "autoRespostaTexto" TEXT;
ALTER TABLE "Bot" ADD COLUMN IF NOT EXISTS "autoRespostaPixTexto" TEXT;
