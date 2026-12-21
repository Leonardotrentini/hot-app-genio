-- Travas curtas com validade: update do Telegram já recebido e PIX sendo gerado. Aditivo.
-- Aplicar ANTES do deploy. Sem a tabela, o código segue sem trava (só registra o erro no log).
CREATE TABLE IF NOT EXISTS "travas" (
  "id" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "travas_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "travas_expiresAt_idx" ON "travas"("expiresAt");

-- Fecha o acesso pela API pública do Supabase. O painel conecta como dono e não é afetado.
ALTER TABLE "travas" ENABLE ROW LEVEL SECURITY;
