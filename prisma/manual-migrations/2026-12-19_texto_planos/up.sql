-- Texto acima dos botões de "Planos mostrados depois" de cada etapa. Vazio = "Escolha um plano:". Aditivo.
-- Aplicar ANTES do deploy (o client novo lê a coluna nova).
ALTER TABLE "flow_steps" ADD COLUMN IF NOT EXISTS "textoPlanos" TEXT NOT NULL DEFAULT '';
