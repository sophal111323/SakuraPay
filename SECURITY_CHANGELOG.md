# SakuraAPI (SakuraPay) — Security Hardening Changelog

All changes below were implemented across **Batches 01–06** and verified against TypeScript checks, production builds, unit tests, and PostgreSQL/Redis end-to-end tests.

---

## Batch 01 — Core Payment & Authentication Integrity
- **`apps/api/src/modules/monitoring/browser-monitor-worker.service.ts`**
  - Fixed TOCTOU race in `handleReconcilePayment`: replaced unguarded `tx.payment.update({ where: { id } })` with atomic `tx.payment.updateMany({ where: { id, status: PENDING, lockVersion } })`, returning `CONCURRENT_STATE_CHANGE` without emitting `payment.expired` if settlement committed concurrently.
  - Removed fallback to expected `data.amountDecimalString` and `data.currency` when persisting `PaymentMonitorSession.observedAmount` / `observedCurrency`.
- **`apps/api/src/modules/monitoring/payment-verification.service.ts`**
  - Added strict `isAllowedPayWayReceiptUrl()` allowlist (`checkout.payway.com.kh`, `link.payway.com.kh`, `pwapp.ababank.com`, `pay.ababank.com`, HTTPS only, no credentials) before correlating `check-payment-status` approvals.
  - Enforced `tran_id` consistency between `check-payment-status` and `session.observedTranId`.
  - Added overdue / terminated payment detection in `processVerifiedPaidCandidate()` so late browser-observed approvals route to `REVIEW_REQUIRED` (`LATE_PAYMENT_REVIEW_REQUIRED`) instead of settling `PAID`.
  - Replaced unguarded `tx.payment.update` calls with optimistic-locked `tx.payment.updateMany` checks and emitted `payment.review_required` `PaymentEvent` rows on mismatch/late-payment transitions.
- **`apps/api/src/modules/auth/auth.guards.ts` & `apps/api/src/modules/auth/auth.service.ts`**
  - Closed suspended/rejected merchant bypass across `MerchantSessionGuard`, `MerchantApiKeyOrSessionGuard` (session path), `loginMerchant`, `refreshMerchantSession`, and `upsertGoogleMerchantAccount`.
  - Mitigated Google OAuth pre-hijacking: when a verified Google login links to an existing unverified local `User`, `upsertGoogleMerchantAccount` replaces the attacker-known `passwordHash` with a CSPRNG Argon2id hash, revokes all prior merchant sessions, and records `auth.merchant.unverified_password_invalidated`.

## Batch 02 — Harness Security, Checkout UI Truthfulness & Response Headers
- **`test/server.mjs`**
  - Replaced all `innerHTML` DOM sinks with safe `document.createElement` / `textContent` / `addEventListener` APIs.
  - Added per-process `CSRF_TOKEN` (`X-Test-Csrf-Token`), `Origin` allowlist, and `Content-Type: application/json` verification on control endpoints; added per-process `SCRIPT_NONCE` CSP + `X-Frame-Options: DENY` + `X-Content-Type-Options: nosniff` + `Referrer-Policy: no-referrer` + `Cache-Control: no-store` on HTML responses.
  - Stopped exposing raw `apiKey` / `webhookSecret` in `GET /api/state` and `/api/auto-setup`, stopped passing `apiKey` in URL query strings, rejected `sk_live_` keys, and rejected unauthenticated/invalid-signature requests on `/webhook`.
- **`apps/merchant-web/src/components/checkout/checkout-session-view.tsx` & `apps/merchant-web/src/lib/checkout-utils.ts`**
  - Fixed premature `PAID` badge display when `aba_checkout_approved` is truthy before backend `status === 'PAID'` (renders `PENDING` badge and `'Awaiting Settlement Confirmation'` card instead).
  - Enforced `https:` on `sanitizeMerchantReturnUrl` in `LIVE` mode and strict `#Intent;scheme=abamobilebank;end;` suffix check in `sanitizeAbaDeeplinkUrl`.
- **`apps/merchant-web/src/lib/merchant-client.ts`, `use-realtime-payments.ts`, dashboard detail pages & `apps/admin-web` pages**
  - Exported `tryRefreshMerchantToken` and updated `useMerchantRealtimeEvents` to refresh expired access tokens cleanly on 401 instead of looping.
  - Added consistent `encodeURIComponent(...)` encoding on dynamic route parameters.
- **`apps/merchant-web/next.config.mjs`, `apps/admin-web/next.config.mjs`, `apps/api/src/bootstrap.ts`**
  - Added `Content-Security-Policy` and `Strict-Transport-Security` headers in both Next.js apps.
  - Added API middleware emitting `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `Expires: 0` on `/public/checkout`, `/auth`, `/admin/auth`, `/payments`, `/api-keys`, and `/webhooks`.

## Batch 03 — Atomic Sessions, Encryption Key Rotation & Outbox Reliability
- **`apps/api/src/modules/auth/session.service.ts` & `auth.service.ts`**
  - Converted `rotateRefreshToken` to an atomic Redis Lua script (`ROTATE_REFRESH_TOKEN_LUA`) preventing concurrent refresh race conditions.
  - Made `consumePasswordResetToken` atomic via Redis `MULTI GET + DEL` and verified `user.deletedAt === null` in `resetPassword`.
- **`apps/api/src/common/security/encryption.service.ts` & `apps/api/src/config/env.schema.ts`**
  - Added `ENCRYPTION_PREVIOUS_KEYS` multi-version decryption support for zero-downtime key rotation.
  - Bound key version header (`v<N>`) via AES-256-GCM `setAAD()` (with graceful legacy `v1` fallback during migration).
- **`apps/api/src/modules/webhooks/webhook.worker.ts` & `apps/api/src/modules/verification/verification.service.ts`**
  - Upgraded `flushPendingOutbox` to claim events atomically inside `$transaction` using PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED` and fixed symmetric `payment.completed` / `payment.paid` event matching.
  - Injected optional `RedisService` in `VerificationService` to broadcast real-time SSE `publishPaymentEvent` updates immediately after commit.

## Batch 04 — SSRF, Webhook Rotation/Quotas, API Scopes, Proxy Trust & Admin MFA
- **`apps/api/src/common/security/ssrf-guard.ts`, `payments.service.ts`, `merchants.module.ts`**
  - Upgraded `isPrivateOrReservedIp` with canonical 8-hextet IPv6 parsing (blocking Teredo `2001::/32`, `2001:2::/48`, `2001:10::/28`, `2001:db8::/32`, `3fff::/20`, `2002::/16`, IPv4-mapped `::ffff:0:0/96` via IPv4 check) and IANA special-purpose IPv4 CIDRs (`192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `198.18/15`, `198.51.100/24`, `203.0.113/24`).
  - Validated `return_url`, `logoUrl`, and `websiteUrl` against embedded credentials, private hosts, and non-HTTPS schemes (`LIVE`/prod).
- **`apps/api/prisma/schema.prisma` + migration `20261207143000_security_hardening_mfa_webhook_rotation` + `webhooks.*`**
  - Added `previousEncryptedSecret` / `previousSecretExpiresAt` for 24h dual-secret webhook rotation grace windows (`t=...,v1=<new>,v1=<old>`), endpoint quota (`10`/env), duplicate active URL conflict (`409`), `@Throttle(10/min)` on `POST /webhooks/:id/test`, sanitized `responseExcerpt`, and `response.destroy()` on truncation.
- **`apps/api/src/modules/api-keys/api-keys.module.ts`, `auth.guards.ts`, `bootstrap.ts`, `app.module.ts`, `redis-throttler.storage.ts`, `totp.util.ts`, `auth.service.ts`, `auth.module.ts`, `auth.dto.ts`**
  - Restricted `scopes` to `ALLOWED_API_KEY_SCOPES`, enforced future `expiresAt`, blocked expired key rotation, and made `MerchantApiKeyOrSessionGuard` fail-closed.
  - Added `TRUST_PROXY_HOPS` Express proxy trust, distributed Redis Lua `RedisThrottlerStorage`, per-account failed-login lockout (`5` failures -> `900s` lock + `AuditLog`), and RFC 6238 Admin TOTP MFA (`/admin/auth/mfa/enroll`, `/admin/auth/mfa/enable`, `/admin/auth/logout-all`, `ADMIN_REQUIRE_MFA`).

## Batch 05 — Worker Isolation, Log Redaction, Raw Body & Query Validation
- **`apps/api/src/modules/monitoring/browser-monitor-worker.service.ts` & `env.schema.ts`**
  - Added Playwright `context.route('**/*', ...)` allowlist in `handleStartPaymentMonitor`, 256 KB response size cap in `onNetworkResponse`, and raised `BROWSER_MONITOR_TIMEOUT_MS` default from `180000` to `900000`.
- **`apps/api/src/modules/payments/idempotency.service.ts` & `payments.service.ts`**
  - Raised `LOCK_TTL_MS` to `90_000`, stopped mutating `IdempotencyKey.id` during lock reclaim, and queued `CLEANUP_BROWSER_SESSION` when Step 3 fails after Step 2.
- **`apps/api/src/common/logger/logger.config.ts` & `bootstrap.ts`**
  - Deepened `REDACTED_LOG_PATHS` (`*.*.password`, `totpCode`, `plainTextKey`, `err.*.authorization`, etc.), added query parameter scrubbing in `redactCallbackPath`, and captured `req.rawBody` on `express.urlencoded`.
- **`webhooks.module.ts`, `merchants.module.ts`, `admin.module.ts`, `mock-payment.provider.ts`, `aba-response-parser.service.ts`, `redis.module.ts`, `verification.worker.ts`**
  - Added `ParseEnumPipe` on query enum params, PostgreSQL `groupBy` platform overview + bounded `take: 2000` analytics, Zod validation on `SystemSetting.value`, strict 64-hex signature guard on `MockPaymentProvider`, string numeric precision preservation, Redis subscriber error latch fix, and `expiryWorker` `'failed'` listener.

## Batch 06 — Phase 4 Security Regression Suite & Phase 6 Reports
- Added `apps/api/test/security-regression.e2e-spec.ts` and expanded `webhooks.spec.ts`, `security.spec.ts`, and `checkout.spec.tsx`.
