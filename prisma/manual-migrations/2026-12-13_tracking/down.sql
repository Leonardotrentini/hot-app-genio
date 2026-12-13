DROP TABLE IF EXISTS "tracking_logs";
DROP TABLE IF EXISTS "tracking_clicks";
DROP TABLE IF EXISTS "tracking_pixels";
ALTER TABLE "SmartLink" DROP COLUMN IF EXISTS "trackingPixelId";
ALTER TABLE "SmartLink" DROP COLUMN IF EXISTS "channelId";
