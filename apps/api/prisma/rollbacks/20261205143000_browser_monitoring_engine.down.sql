-- Reversible rollback script for 20261205143000_browser_monitoring_engine
DROP TABLE IF EXISTS "payment_monitor_sessions";

DROP INDEX IF EXISTS "payments_browser_session_id_idx";
DROP INDEX IF EXISTS "payments_verification_status_idx";
DROP INDEX IF EXISTS "payments_aba_tran_id_key";

ALTER TABLE "payments"
  DROP COLUMN IF EXISTS "browser_session_id",
  DROP COLUMN IF EXISTS "verification_status",
  DROP COLUMN IF EXISTS "aba_tran_id";

DROP TYPE IF EXISTS "BrowserMonitorSessionStatus";
DROP TYPE IF EXISTS "PaymentVerificationStatus";
-- Note: PostgreSQL does not support dropping individual enum values ('UNKNOWN', 'BROWSER_NETWORK_RESPONSE') without recreating the enum type.
