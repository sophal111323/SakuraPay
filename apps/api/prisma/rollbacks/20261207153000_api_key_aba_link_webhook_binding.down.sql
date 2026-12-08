-- Rollback migration: 20261207153000_api_key_aba_link_webhook_binding

ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "payments_api_key_id_fkey";
ALTER TABLE "api_keys" DROP CONSTRAINT IF EXISTS "api_keys_webhook_endpoint_id_fkey";

DROP INDEX IF EXISTS "payments_api_key_id_idx";
DROP INDEX IF EXISTS "api_keys_webhook_endpoint_id_idx";

ALTER TABLE "payments" DROP COLUMN IF EXISTS "api_key_id";

ALTER TABLE "api_keys"
  DROP COLUMN IF EXISTS "webhook_endpoint_id",
  DROP COLUMN IF EXISTS "aba_link_format",
  DROP COLUMN IF EXISTS "aba_display_name",
  DROP COLUMN IF EXISTS "aba_masked_display_url",
  DROP COLUMN IF EXISTS "aba_encryption_key_version",
  DROP COLUMN IF EXISTS "aba_encrypted_config";

ALTER TABLE "webhook_endpoints" DROP COLUMN IF EXISTS "is_key_scoped";
