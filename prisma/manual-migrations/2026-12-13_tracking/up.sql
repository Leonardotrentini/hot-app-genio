-- Rastreamento (Pixel + API de Conversões do Meta). Aditivo. Aplicar ANTES do deploy.
ALTER TABLE "SmartLink" ADD COLUMN IF NOT EXISTS "channelId" TEXT;
ALTER TABLE "SmartLink" ADD COLUMN IF NOT EXISTS "trackingPixelId" TEXT;

CREATE TABLE IF NOT EXISTS "tracking_pixels" (
  "id" TEXT NOT NULL,
  "nome" TEXT NOT NULL,
  "pixelId" TEXT NOT NULL,
  "tokenEnc" TEXT NOT NULL,
  "testEventCode" TEXT,
  "modeloId" TEXT,
  "ativo" BOOLEAN NOT NULL DEFAULT true,
  "evStart" TEXT NOT NULL DEFAULT 'Start_{bot}',
  "evEntrou" TEXT NOT NULL DEFAULT 'EntrouGrupo',
  "evPix" TEXT NOT NULL DEFAULT 'InitiateCheckout',
  "evCompra" TEXT NOT NULL DEFAULT 'Purchase',
  "webhookUrl" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tracking_pixels_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_pixels_modeloId_idx" ON "tracking_pixels"("modeloId");

CREATE TABLE IF NOT EXISTS "tracking_clicks" (
  "id" TEXT NOT NULL,
  "linkId" TEXT,
  "slug" TEXT,
  "fbclid" TEXT,
  "fbc" TEXT,
  "fbp" TEXT,
  "ip" TEXT,
  "userAgent" TEXT,
  "url" TEXT,
  "referer" TEXT,
  "utmSource" TEXT,
  "utmMedium" TEXT,
  "utmCampaign" TEXT,
  "utmContent" TEXT,
  "utmTerm" TEXT,
  "botId" TEXT,
  "channelId" TEXT,
  "telegramUserId" TEXT,
  "linkedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tracking_clicks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_clicks_telegramUserId_createdAt_idx" ON "tracking_clicks"("telegramUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "tracking_clicks_linkId_createdAt_idx" ON "tracking_clicks"("linkId", "createdAt");

CREATE TABLE IF NOT EXISTS "tracking_logs" (
  "id" TEXT NOT NULL,
  "pixelRowId" TEXT,
  "destino" TEXT NOT NULL,
  "evento" TEXT NOT NULL,
  "eventName" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "botId" TEXT,
  "telegramUserId" TEXT,
  "clickId" TEXT,
  "valorCents" INTEGER,
  "ok" BOOLEAN NOT NULL,
  "httpStatus" INTEGER,
  "resposta" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "tracking_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tracking_logs_createdAt_idx" ON "tracking_logs"("createdAt");
CREATE INDEX IF NOT EXISTS "tracking_logs_pixelRowId_createdAt_idx" ON "tracking_logs"("pixelRowId", "createdAt");
