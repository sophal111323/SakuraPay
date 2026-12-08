CREATE TYPE "AbaMonitoringStatus" AS ENUM (
  'STARTING',
  'WAITING',
  'SUCCESS_REPORTED',
  'FAILED_REPORTED',
  'EXPIRED_REPORTED',
  'MONITORING_ERROR'
);

ALTER TABLE "provider_sessions"
  ADD COLUMN "monitoring_status" "AbaMonitoringStatus",
  ADD COLUMN "monitoring_started_at" TIMESTAMPTZ(6),
  ADD COLUMN "monitoring_last_checked_at" TIMESTAMPTZ(6),
  ADD COLUMN "monitoring_completed_at" TIMESTAMPTZ(6),
  ADD COLUMN "monitoring_error_code" VARCHAR(64),
  ADD COLUMN "observed_reference" VARCHAR(128),
  ADD COLUMN "observed_amount" DECIMAL(19,4),
  ADD COLUMN "observed_currency" "Currency";
