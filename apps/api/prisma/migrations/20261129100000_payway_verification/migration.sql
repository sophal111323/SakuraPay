ALTER TYPE "VerificationCapability" ADD VALUE 'API_POLL';

ALTER TABLE "payments" ADD COLUMN "next_verification_at" TIMESTAMPTZ(6);

CREATE INDEX "payments_next_verification_at_idx"
ON "payments"("next_verification_at");
