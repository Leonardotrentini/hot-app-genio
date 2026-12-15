-- Rastreamento do x1 (conversa privada). Aditivo. Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "SmartLink" ADD COLUMN IF NOT EXISTS "x1AccountId" TEXT;
ALTER TABLE "tracking_pixels" ADD COLUMN IF NOT EXISTS "evX1" TEXT NOT NULL DEFAULT 'Contact';

CREATE TABLE IF NOT EXISTS "x1_accounts" (
  "id" TEXT NOT NULL,
  "nome" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "botId" TEXT NOT NULL,
  "mensagem" TEXT NOT NULL DEFAULT 'Oi! Vim pelo anúncio',
  "telegramUserId" TEXT,
  "businessConnectionId" TEXT,
  "conectadoEm" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "x1_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "x1_accounts_businessConnectionId_key" ON "x1_accounts"("businessConnectionId");
CREATE UNIQUE INDEX IF NOT EXISTS "x1_accounts_botId_username_key" ON "x1_accounts"("botId", "username");

CREATE TABLE IF NOT EXISTS "x1_conversas" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "telegramUserId" TEXT NOT NULL,
  "username" TEXT,
  "firstName" TEXT,
  "lastName" TEXT,
  "clickId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "x1_conversas_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "x1_conversas_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "x1_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "x1_conversas_createdAt_idx" ON "x1_conversas"("createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "x1_conversas_accountId_telegramUserId_key" ON "x1_conversas"("accountId", "telegramUserId");

CREATE TABLE IF NOT EXISTS "x1_vendas" (
  "id" TEXT NOT NULL,
  "conversaId" TEXT NOT NULL,
  "valorCents" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pix',
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "x1_vendas_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "x1_vendas_conversaId_fkey" FOREIGN KEY ("conversaId") REFERENCES "x1_conversas"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "x1_vendas_conversaId_idx" ON "x1_vendas"("conversaId");

-- Dados de clientes: fecha o acesso pela API pública do Supabase. O painel conecta como dono e não é afetado.
ALTER TABLE "x1_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "x1_conversas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "x1_vendas" ENABLE ROW LEVEL SECURITY;
