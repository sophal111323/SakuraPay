-- Batch 04: Dual-secret webhook rotation grace window & Admin TOTP MFA
ALTER TABLE "webhook_endpoints"
  ADD COLUMN IF NOT EXISTS "previous_encrypted_secret" TEXT,
  ADD COLUMN IF NOT EXISTS "previous_secret_expires_at" TIMESTAMPTZ(6);

ALTER TABLE "admin_users"
  ADD COLUMN IF NOT EXISTS "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "totp_encrypted_secret" TEXT;
