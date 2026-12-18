-- Botões de URL nos posts de canal + botões padrão por canal. Aditivo.
-- Aplicar ANTES do deploy (o client novo lê as colunas novas).
ALTER TABLE "ChannelPost" ADD COLUMN IF NOT EXISTS "botoesJson" TEXT;
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "botoesPadraoJson" TEXT NOT NULL DEFAULT '[]';
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "textoBotoesAlbum" TEXT NOT NULL DEFAULT '👇';
