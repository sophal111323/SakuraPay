-- Add UNKNOWN state and BROWSER_NETWORK_RESPONSE verification source
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'UNKNOWN';
ALTER TYPE "VerificationSource" ADD VALUE IF NOT EXISTS 'BROWSER_NETWORK_RESPONSE';

-- Create verification and browser monitoring session enums
CREATE TYPE "PaymentVerificationStatus" AS ENUM (
  'UNVERIFIED',
  'PENDING',
  'VERIFIED',
  'FAILED',
  'EXPIRED',
  'MISMATCH',
  'UNKNOWN'
);

CREATE TYPE "BrowserMonitorSessionStatus" AS ENUM (
  'QUEUED',
  'INITIALIZING',
  'MONITORING',
  'WAITING_PAYMENT',
  'VERIFIED',
  'FAILED',
  'EXPIRED',
  'UNKNOWN',
  'ERROR',
  'CLOSED'
);

-- Extend payments table without touching existing records
ALTER TABLE "payments"
  ADD COLUMN "aba_tran_id" VARCHAR(128),
  ADD COLUMN "verification_status" "PaymentVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN "browser_session_id" VARCHAR(128);

CREATE UNIQUE INDEX "payments_aba_tran_id_key" ON "payments"("aba_tran_id");
CREATE INDEX "payments_verification_status_idx" ON "payments"("verification_status");
CREATE INDEX "payments_browser_session_id_idx" ON "payments"("browser_session_id");

-- Create payment_monitor_sessions table
CREATE TABLE "payment_monitor_sessions" (
  "id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "merchant_id" UUID NOT NULL,
  "browser_session_id" VARCHAR(128) NOT NULL,
  "worker_id" VARCHAR(128),
  "status" "BrowserMonitorSessionStatus" NOT NULL DEFAULT 'QUEUED',
  "target_origin" VARCHAR(255) NOT NULL,
  "last_event_type" VARCHAR(80),
  "observed_tran_id" VARCHAR(128),
  "observed_amount" DECIMAL(19,4),
  "observed_currency" "Currency",
  "sanitized_evidence" JSONB,
  "error_code" VARCHAR(80),
  "error_message" VARCHAR(500),
  "started_at" TIMESTAMPTZ(6),
  "last_activity_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "expires_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,

  CONSTRAINT "payment_monitor_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "payment_monitor_sessions_browser_session_id_key" ON "payment_monitor_sessions"("browser_session_id");
CREATE INDEX "payment_monitor_sessions_payment_id_created_at_idx" ON "payment_monitor_sessions"("payment_id", "created_at" DESC);
CREATE INDEX "payment_monitor_sessions_merchant_id_status_created_at_idx" ON "payment_monitor_sessions"("merchant_id", "status", "created_at" DESC);
CREATE INDEX "payment_monitor_sessions_status_expires_at_idx" ON "payment_monitor_sessions"("status", "expires_at");
CREATE INDEX "payment_monitor_sessions_observed_tran_id_idx" ON "payment_monitor_sessions"("observed_tran_id");

ALTER TABLE "payment_monitor_sessions"
  ADD CONSTRAINT "payment_monitor_sessions_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "payment_monitor_sessions"
  ADD CONSTRAINT "payment_monitor_sessions_merchant_id_fkey"
  FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
