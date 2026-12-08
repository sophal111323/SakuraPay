-- Bind one encrypted ABA static link + display name + optional scoped webhook endpoint per API key

ALTER TABLE "webhook_endpoints"
  ADD COLUMN "is_key_scoped" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "api_keys"
  ADD COLUMN "aba_encrypted_config" TEXT,
  ADD COLUMN "aba_encryption_key_version" INTEGER,
  ADD COLUMN "aba_masked_display_url" VARCHAR(255),
  ADD COLUMN "aba_display_name" VARCHAR(120),
  ADD COLUMN "aba_link_format" "LinkFormatType",
  ADD COLUMN "webhook_endpoint_id" UUID;

ALTER TABLE "payments"
  ADD COLUMN "api_key_id" UUID;

CREATE INDEX "api_keys_webhook_endpoint_id_idx" ON "api_keys"("webhook_endpoint_id");
CREATE INDEX "payments_api_key_id_idx" ON "payments"("api_key_id");

ALTER TABLE "api_keys"
  ADD CONSTRAINT "api_keys_webhook_endpoint_id_fkey"
  FOREIGN KEY ("webhook_endpoint_id") REFERENCES "webhook_endpoints"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "payments"
  ADD CONSTRAINT "payments_api_key_id_fkey"
  FOREIGN KEY ("api_key_id") REFERENCES "api_keys"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
