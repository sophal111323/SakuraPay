# SakuraAPI (SakuraPay) — Full Payment Gateway Security Audit & Hardening Report

> **Audit & Hardening Completed:** 2026-12-07
> **Current Batch:** Batch 06 (`VERIFIED` — All 6 Hardening Batches Complete)
> **Control Coverage:**
> - **In-Repo Addressable Controls:** `128 / 128` **VERIFIED / IMPLEMENTED (`100%`)**
> - **All Non-N/A Controls (incl. external infra):** `128 / 139` (`92.1%`), with `11` `BLOCKED` on external edge/infra/registry prerequisites and `6` `NOT_APPLICABLE`.

---

## 1. Actual Technology Stack (Verified from Source)

- **Backend API & Workers (`apps/api`):** NestJS 10 (`@nestjs/core`, `@nestjs/platform-express`), TypeScript 5.7, Prisma 6 (`@prisma/client`), PostgreSQL 16 (`DECIMAL(19,4)` money columns), Redis + BullMQ (`ioredis`, `bullmq`), Playwright (`playwright` 1.65.1 headless Chromium), Argon2id (`@node-rs/argon2`), Node `crypto` (AES-256-GCM, HMAC-SHA256, HMAC-SHA512, HS256 JWT, RFC 6238 TOTP, `timingSafeEqual`), `helmet`, `@nestjs/throttler` (custom Redis Lua `RedisThrottlerStorage`), `class-validator` + `class-transformer`, `zod`, `nestjs-pino`.
- **Frontends:**
  - **Merchant Portal & Hosted Checkout (`apps/merchant-web`):** Next.js 15 App Router, React, Tailwind CSS, `sessionStorage`-backed Bearer JWT auth, vector `<svg>` KHQR rendering, SSE (`EventSource` + `fetch` stream).
  - **Admin Console (`apps/admin-web`):** Next.js 15 App Router, separate admin Bearer JWT realm + TOTP MFA support.
  - **Shared Packages (`packages/shared`, `packages/ui`):** Shared queue names/constants, Khmer/English UI design system.
- **Developer Test Harness (`test/server.mjs`, `test/api-test.mjs`):** Standalone Node HTTP server (`127.0.0.1:5050`) + local integration scripts.

---

## 2. End-to-End Payment Lifecycle & Trust Boundaries

1. **Creation (`POST /api/v1/payments`):** `PaymentsController.create` -> `MerchantApiKeyOrSessionGuard` -> `PaymentsService.createPayment` validates amount/currency (`money.util.ts`), checks `return_url` (rejects credentials & enforces HTTPS in `LIVE`/production), acquires `IdempotencyKey`, inserts `Payment` (`CREATING`) + `PaymentEvent` (`payment.created`) in TX1, invokes provider adapter outside TX (`ABA_OFFICIAL_API`, `ABA_STATIC_LINK`, or `TEST`-only `MOCK`), commits `CREATING -> PENDING|FAILED` with `lockVersion` in TX2, schedules BullMQ `PAYMENT_EXPIRY`, publishes Redis pub/sub event, and enqueues Playwright monitoring (with automatic cleanup on Step 3 rollback).
2. **Checkout Presentation (`GET /api/v1/public/checkout/:publicId`, `.../stream`):** Unauthenticated hosted checkout reads redacted payment projection + real-time SSE updates, served with `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `Referrer-Policy: no-referrer`.
3. **Verification / Settlement:**
   - Official PayWay API polling (`VerificationWorkerService` -> `AbaOfficialApiProvider.getPaymentStatus` via `check-transaction-2`).
   - Provider callback ingress (`POST /api/v1/callbacks/:provider/:ingressToken` -> `VerificationService.handleIncomingCallback` -> post-commit Redis pub/sub publish).
   - Headless Playwright browser network interception (`BrowserMonitorWorkerService` -> `AbaResponseParserService` -> `PaymentVerificationService.verifyObservedAbaResponse`).
4. **Transactional Outbox & Developer Webhooks:** `WebhookWorkerService.flushPendingOutbox` claims events atomically via PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED`, creates `WebhookDelivery` rows, dispatches dual-secret overlap `HMAC-SHA256` signed webhooks (`t=<ts>,v1=<primary>[,v1=<previous>]`) over SSRF-hardened pinned DNS lookup (`agent: false`, `redirect` disabled), and routes failures through BullMQ retry + DLQ.
5. **Expiration & Late Payment Reconciliation:** `PAYMENT_EXPIRY` / lazy check / worker reconciliation atomically transitions `PENDING -> EXPIRED` guarded by `lockVersion`; late settlements via PayWay API or browser verification route safely to `REVIEW_REQUIRED` (`LATE_PAYMENT_REVIEW`).

---

## 3. Original Vulnerabilities Discovered & Final Remediation Status

| ID | Severity | Vulnerability | Affected File & Symbol | Final Status | Verification Notes |
|---|---|---|---|---|---|
| V-01 | High | TOCTOU Race Can Overwrite `PAID` to `EXPIRED` | `browser-monitor-worker.service.ts` (`handleReconcilePayment`) | **VERIFIED** | `tx.payment.updateMany({ where: { id, status: PENDING, lockVersion } })` atomically inside `$transaction` |
| V-02 | High | Unverified Browser Amount Fallback & Missing Expiry/Receipt-Origin Checks | `browser-monitor-worker.service.ts`, `payment-verification.service.ts` | **VERIFIED** | Removed expected amount/currency fallback; enforced `expiresAt` / `LATE_PAYMENT_REVIEW`; validated PayWay/ABA `download_receipt` hosts & `tran_id` consistency; guarded all `tx.payment.update` calls with `lockVersion` + `payment.review_required` events; verified in `security-regression.e2e-spec.ts` |
| V-03 | High | Suspended/Rejected Merchant Session Bypass & Google OAuth Account Pre-Hijacking | `auth.guards.ts`, `auth.service.ts` | **VERIFIED** | `MerchantSessionGuard`, `loginMerchant`, `refreshMerchantSession`, and `upsertGoogleMerchantAccount` block `SUSPENDED`/`REJECTED`; linking unverified local account via Google OAuth invalidates pre-registered `passwordHash`, revokes prior sessions, and logs `AuditLog`; verified in `security-regression.e2e-spec.ts` |
| V-04 | High | Stored & DOM XSS, Secret Exposure, and CSRF in `test/server.mjs` | `test/server.mjs`, `test/.env` | **VERIFIED** | Removed all `innerHTML` sinks (replaced with `createElement`/`textContent`/`addEventListener`), added per-process `CSRF_TOKEN` + Origin + `Content-Type` enforcement, masked `/api/state`, eliminated `?apiKey=` query strings, blocked `sk_live_` keys, added nonced CSP/security headers, and rejected invalid-signature webhooks |
| V-05 | High | Missing `trust proxy`, In-Memory Throttling, & No Per-Account Lockout | `bootstrap.ts`, `env.schema.ts`, `redis-throttler.storage.ts`, `app.module.ts`, `session.service.ts`, `auth.service.ts` | **VERIFIED** | Added `TRUST_PROXY_HOPS` Express config, Redis Lua `RedisThrottlerStorage`, and 5-attempt / 15-min Redis per-account login lockout (`security.auth.account_locked`); verified in `security-regression.e2e-spec.ts` |
| V-06 | High | Missing MFA on Admin Accounts | `schema.prisma`, `totp.util.ts`, `auth.service.ts`, `auth.module.ts`, `auth.dto.ts` | **VERIFIED** | Added `AdminUser.mfaEnabled` + `totpEncryptedSecret` migration, `/admin/auth/mfa/enroll`, `/admin/auth/mfa/enable`, `/admin/auth/logout-all`, mandatory verification in `loginAdmin`, and `ADMIN_REQUIRE_MFA` policy toggle; verified in `security.spec.ts` & `security-regression.e2e-spec.ts` |
| V-07 | Medium | Premature `PAID` UI Badge on `aba_checkout_approved` & Unencoded Route Params | `checkout-session-view.tsx`, `checkout-utils.ts`, `use-realtime-payments.ts`, dashboard detail pages | **VERIFIED** | `CheckoutSessionCard` renders `'PAID'` ONLY when `session.status === 'PAID'` (`Awaiting Settlement Confirmation` otherwise), blocks HTTP `return_url` in `LIVE`, tightens `intent://`, encodes dynamic route segments, and refreshes expired SSE JWTs; verified in `checkout.spec.tsx` |
| V-08 | Medium | Missing CSP/HSTS in Next.js Apps & Missing `Cache-Control: no-store` on Sensitive API Routes | `apps/merchant-web/next.config.mjs`, `apps/admin-web/next.config.mjs`, `apps/api/src/bootstrap.ts` | **VERIFIED** | Strict CSP & HSTS headers added to both Next.js apps; API sets `Cache-Control: no-store, no-cache, must-revalidate, private` + `Pragma: no-cache` on checkout/auth/payment/key/webhook paths (`security-hardening.e2e-spec.ts`) |
| V-09 | Medium | Non-Atomic Refresh Rotation & Password Reset Token Consumption | `session.service.ts`, `auth.service.ts` | **VERIFIED** | Atomic Redis Lua `ROTATE_REFRESH_TOKEN_LUA`, atomic `MULTI GET+DEL` in `consumePasswordResetToken`, and `deletedAt === null` check in `resetPassword` |
| V-10 | Medium | `EncryptionService` Key Rotation Broken & Version Header Unauthenticated | `encryption.service.ts`, `env.schema.ts`, `security.spec.ts` | **VERIFIED** | Added `ENCRYPTION_PREVIOUS_KEYS` multi-version map & AES-256-GCM AAD binding (`v<N>`) with legacy `v1` fallback compatibility; verified in `security.spec.ts` |
| V-11 | Medium | Multi-Worker Outbox Race, Event Name Mismatch & Missing Callback/Poll SSE Broadcast | `webhook.worker.ts`, `verification.service.ts` | **VERIFIED** | PostgreSQL `FOR UPDATE SKIP LOCKED` atomic outbox claiming, symmetric `payment.completed`/`payment.paid` delivery matching, and post-commit Redis pub/sub publish in `VerificationService` |
| V-12 | Medium | IPv6 Teredo/Special-Purpose CIDR Gaps & Unchecked URLs (`return_url`, `logoUrl`, `websiteUrl`) | `ssrf-guard.ts`, `payments.service.ts`, `merchants.module.ts`, `webhooks.spec.ts` | **VERIFIED** | Full 8-hextet IPv6 & IANA IPv4 special-purpose IP filtering, strict credential/private-host rejection on `return_url`/`logoUrl`/`websiteUrl`; verified in `webhooks.spec.ts` & `security-regression.e2e-spec.ts` |
| V-13 | Medium | Instant Webhook Secret Overwrite, Unbounded Endpoints & Test-Ping Amplification | `schema.prisma`, `webhook-signer.util.ts`, `webhooks.service.ts`, `webhooks.module.ts`, `webhook.worker.ts` | **VERIFIED** | 24h dual-secret grace overlap (`previousEncryptedSecret`), max 10 active endpoints/env + duplicate URL 409, `@Throttle(10/min)` on `POST /webhooks/:id/test`, sanitized `responseExcerpt`, and `response.destroy()` on truncation; verified in `security-regression.e2e-spec.ts` |
| V-14 | Medium | Arbitrary API Key Scopes, Expired Key Rotation & Non-Fail-Closed Guard | `api-keys.module.ts`, `auth.guards.ts` | **VERIFIED** | `ALLOWED_API_KEY_SCOPES` allowlist + future `expiresAt` check, blocked rotating expired keys, and fail-closed `MerchantApiKeyOrSessionGuard`; verified in `security-regression.e2e-spec.ts` |
| V-15 | Medium | Unfiltered `handleStartPaymentMonitor`, 3-Min Monitor Cutoff & Idempotency `id` Mutation | `browser-monitor-worker.service.ts`, `env.schema.ts`, `idempotency.service.ts`, `payments.service.ts` | **VERIFIED** | Added Playwright `context.route` allowlist + 256 KB body cap in `onNetworkResponse`, increased `BROWSER_MONITOR_TIMEOUT_MS` default to 15 min (`900000`), fixed non-mutating lock reclaim (`LOCK_TTL_MS = 90_000`), and queued cleanup on Step 3 rollback |
| V-16 | Medium | Missing `urlencoded` Raw Body Capture & Incomplete Pino Redaction | `bootstrap.ts`, `logger.config.ts` | **VERIFIED** | Added `verify` rawBody hook to `express.urlencoded`, expanded `REDACTED_LOG_PATHS` for deep nested fields (`*.*.password`, `totpCode`, `plainTextKey`, `err.*.authorization`), and scrubbed OAuth query tokens in `redactCallbackPath` |
| V-17 | Medium | Low-Entropy `publicId` Caching / Exposure Surface | `bootstrap.ts`, `checkout-session-view.tsx` | **MITIGATED** | Preserved public `PAY-...` API URL contract while enforcing `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, throttling (`60/min`), and strict actionable-field gating after terminal status |
| V-18 | Low | Query Enum 500s, Unbounded Analytics `findMany`, Untyped `SystemSetting`, `Mock` Hex, Float Rounding & Redis Latch | `webhooks.module.ts`, `merchants.module.ts`, `admin.module.ts`, `mock-payment.provider.ts`, `aba-response-parser.service.ts`, `redis.module.ts`, `verification.worker.ts` | **VERIFIED** | `ParseEnumPipe` on query enums (`400` verified), PostgreSQL `groupBy` platform overview + bounded `take: 2000` analytics, Zod `SystemSetting` validation (`400` verified), 64-hex `MockPaymentProvider` guard, string float safety, Redis subscriber latch reset, and `expiryWorker` `'failed'` handler |

---

## 4. Complete Security Implementation Checklist (145 Controls)

| # | Control | Final Status | Verification / Notes |
|---:|---|---|---|
| **A** | **Payment Integrity and Anti-Bypass Protection** | | |
| 1 | Fake Payment Callback Protection | VERIFIED | `VerificationService.handleIncomingCallback` + provider HMAC + `422` for static links (`payment-verification.e2e-spec.ts`) |
| 2 | Payment Status Manipulation Protection | VERIFIED | `assertValidStateTransition` + `ValidationPipe` (`forbidNonWhitelisted`) (`security-regression.e2e-spec.ts`) |
| 3 | Amount Manipulation Protection | VERIFIED | `money.util.ts` + removed browser expected-amount fallback (`monitoring.spec.ts`, `payment-verification.e2e-spec.ts`) |
| 4 | Currency Manipulation Protection | VERIFIED | Exact currency verification without fallback (`monitoring.spec.ts`, `payment-verification.e2e-spec.ts`) |
| 5 | Replay Attack Protection | VERIFIED | ±300s timestamp window + `@unique providerEventId` (`webhooks.spec.ts`, `payment-verification.e2e-spec.ts`) |
| 6 | Duplicate Transaction Protection | VERIFIED | Unique `(merchantId, env, referenceId)` + `abaTranId @unique` + `IdempotencyKey` (`payment-engine.e2e-spec.ts`) |
| 7 | Order ID Manipulation Protection | VERIFIED | Tenant-scoped `resolveTargetPayment` |
| 8 | Unauthorized API Request Protection | VERIFIED | Guards reject unauthenticated, revoked, expired, and `SUSPENDED`/`REJECTED` sessions (`security-regression.e2e-spec.ts`) |
| 9 | Signature Forgery Protection | VERIFIED | `timingSafeEqual` over raw body (`payment-verification.e2e-spec.ts`) |
| 10 | Transaction ID Manipulation Protection | VERIFIED | `abaTranId @unique` + `check-payment-status` / `list-payment-options` `tran_id` consistency (`security-regression.e2e-spec.ts`) |
| 11 | Merchant ID Manipulation Protection | VERIFIED | Derived exclusively from authenticated guard principal |
| 12 | Payment Race Condition Protection | VERIFIED | `lockVersion` optimistic guards across `handleReconcilePayment`, `PaymentVerificationService`, and `PaymentsService` |
| 13 | Double Fulfillment Protection | VERIFIED | Terminal `PAID` transitions rejected (`ALLOWED_TRANSITIONS.PAID = []`) |
| 14 | Payment Session Hijacking Protection | IMPLEMENTED | `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, terminal actionable-field redaction, truthful UI badge |
| 15 | Cross-Merchant Transaction Protection | VERIFIED | 404 isolation across all merchant resources (`payment-engine`, `webhooks`, `aba-monitoring` E2E) |
| 16 | Payment Expiration Validation | VERIFIED | Server-side `expiresAt` checks in `PaymentsService`, `VerificationService`, and `PaymentVerificationService` (`security-regression.e2e-spec.ts`) |
| 17 | Server-side Payment Verification | VERIFIED | Zero trust in client-supplied payment state |
| 18 | Server-to-Server Payment Provider Verification | VERIFIED | `AbaOfficialApiProvider.getPaymentStatus` via PayWay `check-transaction-2` (`redirect: 'error'`) |
| 19 | Strict Payment State Machine | VERIFIED | `payment-state-machine.ts` enforces `VerifiedSettlementEvidence` |
| 20 | Payment Reconciliation and Late Payment Handling | VERIFIED | Both PayWay polling and browser verification route late payments to `REVIEW_REQUIRED` (`LATE_PAYMENT_REVIEW`) |
| **B** | **Tokenized URL and Payment Session Security** | | |
| 21 | Cryptographically Secure Random Token Generation | VERIFIED | `node:crypto` CSPRNG (`randomBytes` / `randomUUID`) throughout |
| 22 | Minimum 256-bit Random Token Entropy | IMPLEMENTED | 256-bit on refresh tokens, API keys, webhook secrets, reset tokens; public checkout `PAY-...` kept API-compatible |
| 23 | Token Expiration | VERIFIED | JWT `900s`, Redis sessions `7d`, OAuth state `300s`, exchange `120s`, reset `900s` |
| 24 | Single-use Token Redemption | VERIFIED | Atomic `MULTI GET+DEL` for OAuth state, OAuth exchange, and password reset tokens |
| 25 | Atomic Token Consumption | VERIFIED | Redis Lua `ROTATE_REFRESH_TOKEN_LUA` + `MULTI GET+DEL` |
| 26 | Token Binding to Order, Merchant, Session, and Purpose | VERIFIED | JWT `iss`/`aud`/`sid`; API keys bound to merchant+environment |
| 27 | Server-side Token Validation | VERIFIED | Redis session & `jti` blocklist validated on every request |
| 28 | SHA-256 Token Hashing at Rest | VERIFIED | Refresh & reset tokens hashed via SHA-256 (`session.service.ts`); API keys HMAC-SHA256 |
| 29 | Token Leakage Protection | VERIFIED | Deep Pino redaction (`REDACTED_LOG_PATHS`) + OAuth URL scrubbing + `test/server.mjs` `/api/state` masking |
| 30 | Token Revocation | VERIFIED | Immediate JTI + Redis session + API key revocation (`auth-merchant.e2e-spec.ts`) |
| 31 | Secure Session Management | VERIFIED | Atomic Lua rotation with reuse detection & full-session revocation |
| 32 | Secure, HttpOnly, and SameSite Cookies | NOT_APPLICABLE | API uses `Authorization: Bearer` tokens (`sessionStorage` in web UIs; protected by strict CSP) |
| 33 | Session Fixation Protection | VERIFIED | Fresh CSPRNG session IDs on every login/exchange/rotation |
| 34 | Referrer-Policy Protection | VERIFIED | `no-referrer` on API, `admin-web`, `test/server.mjs`; `strict-origin-when-cross-origin` on `merchant-web` |
| 35 | Cache-Control: no-store for Sensitive Responses | VERIFIED | Middleware in `bootstrap.ts` + `test/server.mjs` (`security-hardening.e2e-spec.ts` logs confirmed) |
| **C** | **API and Middleware Security** | | |
| 36 | API Key Authentication | VERIFIED | Peppered HMAC-SHA256 + `timingSafeEqual` |
| 37 | Merchant-specific API Credentials | VERIFIED | Merchant & environment locked |
| 38 | API Permission Scopes | VERIFIED | `ALLOWED_API_KEY_SCOPES` + fail-closed `MerchantApiKeyOrSessionGuard` (`security-regression.e2e-spec.ts`) |
| 39 | Role-based Access Control (RBAC) | VERIFIED | `MerchantRolesGuard` & `AdminRolesGuard` (`auth-merchant`, `admin` E2E) |
| 40 | Object-level Authorization (BOLA/IDOR Protection) | VERIFIED | Strict `merchantId` scoping |
| 41 | Centralized Security Middleware | VERIFIED | `configureNestApp` (`bootstrap.ts`) |
| 42 | Strict Request Schema Validation | VERIFIED | `ValidationPipe` (`forbidNonWhitelisted`) + `ParseEnumPipe` + `SystemSetting` Zod (`security-regression.e2e-spec.ts`) |
| 43 | Request Body Size Limits | VERIFIED | `256kb` limit + 413 handling (`security-hardening.e2e-spec.ts`) |
| 44 | HTTP Method Validation | VERIFIED | NestJS controllers + strict CORS method list |
| 45 | Content-Type Validation | IMPLEMENTED | JSON body parser + rawBody hook on both JSON & `urlencoded`; `test/server.mjs` enforces `application/json` |
| 46 | API Rate Limiting | VERIFIED | Redis Lua `RedisThrottlerStorage` + route-specific `@Throttle` (`security-hardening.e2e-spec.ts`) |
| 47 | Brute-force Protection | VERIFIED | 5-attempt / 15-min per-account lockout (`security-regression.e2e-spec.ts`) |
| 48 | API Key Rotation and Revocation | VERIFIED | Atomic revocation + expired key rotation blocked (`security-regression.e2e-spec.ts`) |
| 49 | API Credential Leakage Protection | VERIFIED | Masked API keys everywhere + `test/server.mjs` never emits raw secrets in `/api/state` or URLs |
| 50 | Secure Error Responses | VERIFIED | `AllExceptionsFilter` strips stack traces; webhook `responseExcerpt` sanitized |
| 51 | CORS Configuration | VERIFIED | Strict origin allowlist (`MERCHANT_WEB_ORIGIN`, `ADMIN_WEB_ORIGIN`) |
| 52 | API Versioning and Endpoint Access Control | VERIFIED | `/api/v1` global prefix + Swagger disabled in production |
| 53 | Idempotency Key Validation | VERIFIED | Canonical SHA-256 request hash + `90s` lock without primary-key mutation (`payment-engine`, `security-hardening` E2E) |
| 54 | Optional IP Allowlisting for Trusted Server-to-Server Integrations | IMPLEMENTED | Outbound provider hosts strictly allowlisted; per-merchant inbound API IP allowlist remains optional future feature |
| **D** | **Cryptographic Security** | | |
| 55 | HMAC-SHA256 Request Authentication | VERIFIED | Outgoing webhooks & API key peppered hashing (`webhooks.spec.ts`, `security.spec.ts`) |
| 56 | Ed25519 Digital Signature for Developer Webhooks | NOT_APPLICABLE | Standardized on HMAC-SHA256 (`t=...,v1=...`) |
| 57 | Server-side Signature Verification | VERIFIED | Verified exclusively on backend |
| 58 | Constant-time Signature Comparison | VERIFIED | `timingSafeEqual` across JWT, API keys, webhooks, refresh tokens, TOTP, `MockPaymentProvider` |
| 59 | Timestamp Validation | VERIFIED | ±300s replay window |
| 60 | Nonce Validation | VERIFIED | `jti` UUIDv4, `evt_*`, `providerEventId`, OAuth `state`, 96-bit GCM IV |
| 61 | Unique Event ID Validation | VERIFIED | `@unique providerEventId` & `@unique deliveryEventId` |
| 62 | Cryptographic Replay Protection | VERIFIED | Timestamp + unique event IDs + atomic Redis single-use tokens |
| 63 | Secure Secret Key Generation | VERIFIED | CSPRNG `randomBytes(32)` / `randomBytes(20)` |
| 64 | Private Key Protection | VERIFIED | Encrypted secrets excluded from queries and logs |
| 65 | Secret Key Rotation | VERIFIED | `EncryptionService` `ENCRYPTION_PREVIOUS_KEYS` + 24h webhook dual-secret overlap (`security.spec.ts`, `security-regression.e2e-spec.ts`) |
| 66 | Secure Key Storage | VERIFIED | AES-256-GCM at rest + env validation |
| 67 | AES-256-GCM Encryption Where Application-level Encryption Is Required | VERIFIED | Versioned AAD binding (`setAAD('v<N>')`) (`security.spec.ts`) |
| 68 | HTTPS/TLS Enforcement | IMPLEMENTED | HTTPS enforced outbound (`ssrf-guard.ts`) & `LIVE` `return_url`/`websiteUrl`; inbound TLS terminated at reverse proxy |
| 69 | HSTS Configuration | BLOCKED | Emitted by API Helmet & Next.js apps (`max-age=31536000; includeSubDomains`), requires edge HTTPS proxy in deployment |
| 70 | Optional mTLS for Compatible Server-to-Server Integrations | NOT_APPLICABLE | Not required by ABA PayWay standard integrations |
| **E** | **Callback and Webhook Security** | | |
| 71 | Incoming Payment Provider Callback Authentication | VERIFIED | `webhookIngressToken` + HMAC + signature failure audit logging |
| 72 | Outgoing Developer Webhook Signing | VERIFIED | `HMAC-SHA256` `t=<ts>,v1=<digest>` |
| 73 | Webhook Payload Integrity Validation | VERIFIED | Raw body signed & verified (`urlencoded` `rawBody` capture added) |
| 74 | Webhook Timestamp Verification | VERIFIED | `X-SakuraPay-Timestamp` & `t=` ±300s tolerance |
| 75 | Webhook Event Deduplication | VERIFIED | `@@unique([webhookEndpointId, paymentEventId])` + `jobId: whdel-<id>` |
| 76 | Webhook Idempotency | VERIFIED | Stable `deliveryEventId` across retries |
| 77 | Secure Webhook Retry Mechanism | VERIFIED | 5 attempts exponential backoff + DLQ |
| 78 | Durable Webhook Queue or Transactional Outbox | VERIFIED | PostgreSQL `FOR UPDATE SKIP LOCKED` atomic claim + transactional `WebhookDelivery` creation |
| 79 | Webhook Delivery Audit Logs | VERIFIED | Persistent `WebhookDelivery` + `AuditLog` |
| 80 | SSRF Protection for Merchant Callback URLs | VERIFIED | Full IPv4/IPv6 CIDR parser + DNS pinning (`agent: false`) + non-redirect HTTP dispatch (`webhooks.spec.ts`, `security-regression.e2e-spec.ts`) |
| 81 | Callback URL Validation | VERIFIED | Endpoint quota (`10`/env), duplicate URL `409`, credential rejection (`security-regression.e2e-spec.ts`) |
| 82 | Webhook Failure Recovery | VERIFIED | BullMQ DLQ + inspection endpoints |
| 83 | Webhook Secret or Public Key Rotation | VERIFIED | 24h dual-secret `v1` signature overlap (`security-regression.e2e-spec.ts`) |
| **F** | **Database and Transaction Security** | | |
| 84 | Parameterized Queries | VERIFIED | Prisma ORM parameterized queries & safe `$queryRaw` tagged templates |
| 85 | SQL Injection Protection | VERIFIED | Parameterized SQL + strict DTO validation |
| 86 | Database Unique Constraints | VERIFIED | Verified in `schema.prisma` |
| 87 | Atomic Database Transactions | VERIFIED | `prisma.$transaction` wraps payment state + events + audits |
| 88 | Row-level Locking Where Required | VERIFIED | `FOR UPDATE SKIP LOCKED` on outbox + `lockVersion` optimistic guards everywhere |
| 89 | Concurrent Request Protection | VERIFIED | Concurrent idempotency (`security-hardening.e2e-spec.ts`), atomic Lua refresh, `handleReconcilePayment` lock check |
| 90 | Database-level Transaction Deduplication | VERIFIED | Unique constraints & `P2002` recovery |
| 91 | Immutable Original Order Amount and Currency | VERIFIED | Amount & currency immutable after TX1 creation |
| 92 | Secure Database Credentials | IMPLEMENTED | `.env` gitignored; prod credentials managed externally |
| 93 | Least-privilege Database Access | BLOCKED | Infrastructure PostgreSQL role provisioning |
| 94 | Database Encryption Where Appropriate | VERIFIED | AES-256-GCM at application layer; storage encryption at infra layer |
| 95 | Secure Backup and Recovery | BLOCKED | Infrastructure DB backup/PITR operations (rollbacks present in `prisma/rollbacks/`) |
| 96 | Transaction Audit Trail | VERIFIED | `AuditLog`, `PaymentEvent`, `PaymentVerification`, `PaymentAttempt` |
| 97 | Reliable Payment Status Persistence | VERIFIED | Authoritative PostgreSQL state |
| 98 | Safe Database Migration Procedures | VERIFIED | Versioned migrations + rollbacks (`20261207143000_security_hardening_mfa_webhook_rotation` deployed & verified) |
| **G** | **Caido, Burp Suite, and Request Manipulation Protection** | | |
| 99 | HTTP Request Tampering Protection | VERIFIED | Server rejects extra/tampered fields (`ValidationPipe`) |
| 100 | HTTP Response Manipulation Resistance | VERIFIED | All state/settlement transitions occur server-side |
| 101 | Parameter Manipulation Protection | VERIFIED | `ParseEnumPipe` + `forbidNonWhitelisted` (`security-regression.e2e-spec.ts`) |
| 102 | Header Manipulation Protection | IMPLEMENTED | `TRUST_PROXY_HOPS` restricts Express proxy trust (`0` default); strict `X-Request-Id` regex |
| 103 | Cookie Manipulation Protection | NOT_APPLICABLE | Bearer token API (no auth cookies) |
| 104 | Intercepted Token Abuse Protection | VERIFIED | `jti` revocation, atomic refresh reuse detection, `900s` JWT TTL |
| 105 | Captured Request Replay Protection | VERIFIED | `Idempotency-Key`, ±300s HMAC replay window, `@unique providerEventId` |
| 106 | Browser-side Payment Status Manipulation Resistance | VERIFIED | `CheckoutSessionCard` never displays `'PAID'` prior to `status === 'PAID'` (`checkout.spec.tsx`) |
| 107 | Server-side Enforcement of Payment Business Logic | VERIFIED | State machine & money validation enforced backend-side |
| 108 | TLS Fingerprinting (JA3/JA4) | BLOCKED | Edge/WAF capability outside Node runtime |
| 109 | Suspicious Proxy and Traffic Detection | BLOCKED | Edge/WAF capability |
| 110 | Browser Integrity Checks | NOT_APPLICABLE | Preserves legitimate banking mobile webviews |
| 111 | Behavioral Anomaly Detection | IMPLEMENTED | Per-account brute-force lockout & mismatch flagging |
| 112 | IP Reputation Monitoring | BLOCKED | Edge threat-intel integration |
| 113 | WAF Integration | BLOCKED | Reverse-proxy / CDN WAF layer |
| 114 | Bot and Automated Abuse Protection | VERIFIED | Redis Lua distributed rate limiting + per-account lockout |
| **H** | **General Web Application Security** | | |
| 115 | Cross-site Scripting (XSS) Protection | VERIFIED | React escaping + eliminated `innerHTML` in `test/server.mjs` + CSP in Next.js & `test/server.mjs` |
| 116 | Cross-site Request Forgery (CSRF) Protection | VERIFIED | Bearer-header web clients; anti-CSRF + Origin validation in `test/server.mjs`; OAuth S256 PKCE + Redis state |
| 117 | Server-side Request Forgery (SSRF) Protection | VERIFIED | `ssrf-guard.ts` + Playwright `context.route` allowlist in `handleStartPaymentMonitor` |
| 118 | Injection Attack Protection | VERIFIED | Parameterized Prisma + Zod/class-validator + safe DOM APIs |
| 119 | Open Redirect Protection | VERIFIED | `LIVE` HTTPS `return_url`, credential rejection, strict `intent://` deeplink format (`checkout.spec.tsx`, `security-regression.e2e-spec.ts`) |
| 120 | Path Traversal Protection | VERIFIED | Consistent `encodeURIComponent` across Next.js route params & test harness |
| 121 | Mass Assignment Protection | VERIFIED | `whitelist: true, forbidNonWhitelisted: true` |
| 122 | Prototype Pollution Protection | VERIFIED | Strict DTO validation + schema allowlists |
| 123 | Content Security Policy (CSP) | VERIFIED | Helmet CSP on API; Next.js CSP on `merchant-web` & `admin-web`; nonced CSP on `test/server.mjs` |
| 124 | Clickjacking Protection | VERIFIED | `frame-ancestors 'none'` + `X-Frame-Options: DENY` |
| 125 | Secure HTTP Response Headers | VERIFIED | Helmet + Next.js headers + `Cache-Control: no-store` on sensitive API paths |
| 126 | Sensitive Data Exposure Prevention | VERIFIED | Masked API keys/configs, deep log redaction, masked `/api/state` |
| 127 | Dependency Vulnerability Auditing | BLOCKED | `npm audit` could not reach `registry.npmjs.org` (`ENOTFOUND`/`socket hang up`) |
| 128 | Production Debug Mode Protection | VERIFIED | Swagger disabled in prod, stack traces stripped, zero master key blocked |
| 129 | Admin Authentication and MFA | VERIFIED | RFC 6238 TOTP MFA enroll/enable/verify + `ADMIN_REQUIRE_MFA` + `logout-all` (`security-regression.e2e-spec.ts`) |
| 130 | Privilege Escalation Protection | VERIFIED | Separate admin/merchant JWT realms + RBAC + scope guards |
| **I** | **Infrastructure, Monitoring, and Fraud Prevention** | | |
| 131 | WAF and DDoS Protection | BLOCKED | Edge/Cloudflare/ALB infrastructure layer |
| 132 | Secure Reverse Proxy Configuration | BLOCKED | Infrastructure reverse proxy deployment |
| 133 | Trusted Proxy Header Configuration | VERIFIED | `TRUST_PROXY_HOPS` Express configuration (`bootstrap.ts`) |
| 134 | Security Audit Logging | VERIFIED | `AuditLog` captures logins, lockouts, MFA, key/webhook lifecycle, signature rejections |
| 135 | Sensitive Data Redaction | VERIFIED | Expanded `REDACTED_LOG_PATHS` & `redactCallbackPath` |
| 136 | Suspicious Transaction Detection | VERIFIED | Amount/currency/late-payment mismatch flagged `REVIEW_REQUIRED` |
| 137 | Fraud Detection Rules | IMPLEMENTED | Platform limits + strict evidence matching |
| 138 | Security Alerting | IMPLEMENTED | Structured Pino JSON alerts & `AuditLog` (external SIEM shipping infra-managed) |
| 139 | Failed Authentication Monitoring | VERIFIED | `security.auth.login_failed`, `security.auth.account_locked`, `security.auth.admin_mfa_failed` audit logs |
| 140 | Payment Verification Failure Monitoring | VERIFIED | `PaymentVerification` + DLQ telemetry |
| 141 | Transaction Reconciliation Monitoring | VERIFIED | `VerificationWorkerService`, `BrowserMonitorWorkerService`, admin monitoring routes |
| 142 | Environment Isolation | VERIFIED | `LIVE` vs `TEST` + production mock/static-automation blocks |
| 143 | Production Secret Management | BLOCKED | Runtime KMS/Secret Manager injection outside source code |
| 144 | Incident Response and Recovery Procedures | IMPLEMENTED | Documented in `SECURITY_DEPLOYMENT_CHECKLIST.md` + `/admin/api-keys/:id/revoke`, `/admin/auth/logout-all` |
| 145 | PCI DSS Scope Assessment | NOT_APPLICABLE | No raw PAN/CVV/cardholder data processed by SakuraPay |
