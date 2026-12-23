-- RADAR: quatro tabelas novas. Aditivo: não altera nenhuma tabela existente.
-- Aplicar ANTES do deploy (a tela /radar e as ferramentas radar_* leem estas tabelas).
BEGIN;
CREATE TABLE IF NOT EXISTS "radar_operacoes" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "nicho" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "objetivo" TEXT NOT NULL DEFAULT 'MODELAR_OFERTA',
    "status" TEXT NOT NULL DEFAULT 'ACHADA',
    "fotoPath" TEXT,
    "prints" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "temLp" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temBotCheckout" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temPrevias" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temDoisPlanos" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temOrderBump" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temDownsell" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "temRecuperacaoPix" TEXT NOT NULL DEFAULT 'NAO_VERIFICADO',
    "gancho" TEXT,
    "modelar" TEXT,
    "evitar" TEXT,
    "vamosTestar" TEXT,
    "observacoes" TEXT,
    "confirmadoEm" TIMESTAMP(3) NOT NULL,
    "confirmadoPor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "radar_operacoes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "radar_links" (
    "id" TEXT NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "observacao" TEXT,
    "ordem" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "radar_links_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "radar_planos" (
    "id" TEXT NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "precoCents" INTEGER NOT NULL,
    "duracaoDias" INTEGER,
    "ordem" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "radar_planos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "radar_medicoes" (
    "id" TEXT NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "medidoEm" TIMESTAMP(3) NOT NULL,
    "redes" JSONB NOT NULL DEFAULT '[]',
    "canalMembros" INTEGER,
    "canalViews" DOUBLE PRECISION,
    "anunciosAtivos" INTEGER,
    "anuncioDiasNoAr" INTEGER,
    "desconsideradaEm" TIMESTAMP(3),
    "criadoPor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "radar_medicoes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "radar_operacoes_status_idx" ON "radar_operacoes"("status");

CREATE INDEX IF NOT EXISTS "radar_links_operacaoId_idx" ON "radar_links"("operacaoId");

CREATE INDEX IF NOT EXISTS "radar_links_chave_idx" ON "radar_links"("chave");

CREATE INDEX IF NOT EXISTS "radar_planos_operacaoId_idx" ON "radar_planos"("operacaoId");

CREATE INDEX IF NOT EXISTS "radar_medicoes_operacaoId_medidoEm_idx" ON "radar_medicoes"("operacaoId", "medidoEm");

DO $$ BEGIN
  ALTER TABLE "radar_links" ADD CONSTRAINT "radar_links_operacaoId_fkey" FOREIGN KEY ("operacaoId") REFERENCES "radar_operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "radar_planos" ADD CONSTRAINT "radar_planos_operacaoId_fkey" FOREIGN KEY ("operacaoId") REFERENCES "radar_operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "radar_medicoes" ADD CONSTRAINT "radar_medicoes_operacaoId_fkey" FOREIGN KEY ("operacaoId") REFERENCES "radar_operacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Fecha o acesso pela API pública do Supabase. O painel conecta como dono e não é afetado.
ALTER TABLE "radar_operacoes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "radar_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "radar_planos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "radar_medicoes" ENABLE ROW LEVEL SECURITY;
COMMIT;
