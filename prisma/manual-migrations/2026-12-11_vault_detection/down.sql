-- Reverte a detecção de chats/status do cofre. NÃO mexe em "vaultChatId" (os cofres configurados continuam).
DROP TABLE IF EXISTS "detected_chats";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "vaultTitle";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "vaultStatus";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "vaultError";
ALTER TABLE "Bot" DROP COLUMN IF EXISTS "vaultCheckedAt";
