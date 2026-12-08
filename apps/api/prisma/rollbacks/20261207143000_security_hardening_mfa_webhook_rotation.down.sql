-- Rollback for 20261207143000_security_hardening_mfa_webhook_rotation
ALTER TABLE "admin_users"
  DROP COLUMN IF EXISTS "totp_encrypted_secret",
  DROP COLUMN IF EXISTS "mfa_enabled";

ALTER TABLE "webhook_endpoints"
  DROP COLUMN IF EXISTS "previous_secret_expires_at",
  DROP COLUMN IF EXISTS "previous_encrypted_secret";
