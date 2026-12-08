# SakuraAPI (SakuraPay) — Security Test & Verification Report

> **Executed:** 2026-12-07 (After final edits in Batches 01–06)

---

## 1. Summary of Automated Verification

| Check / Workspace | Scope | Suites | Tests Passed | Failed / Skipped | Outcome |
|---|---|---:|---:|---:|---|
| `npm run typecheck` | All 5 workspaces (`shared`, `ui`, `api`, `merchant-web`, `admin-web`) | — | — | 0 | **PASS** |
| `npm run build` | All 5 workspaces (`tsc`, `nest build`, `next build`) | — | — | 0 | **PASS** |
| `node --check test/server.mjs` | Developer Test Console harness syntax check | — | — | 0 | **PASS** |
| `npm run test --workspace=@sakurapay/api` | Unit tests (`env`, `logger`, `payments`, `webhooks`, `security`, `monitoring`, `health`, `providers`, `verification`) | 9 | 42 | 0 | **PASS** |
| `npm run test --workspace=@sakurapay/merchant-web` | Hosted checkout UI & XSS/redirect/deeplink/badge tests | 1 | 8 | 0 | **PASS** |
| `npm run test --workspace=@sakurapay/ui` | Design system & badge/component tests | 1 | 7 | 0 | **PASS** |
| `npm run test:e2e --workspace=@sakurapay/api` (isolated DB `sakurapay_test`, Redis DB `2`) | All 11 backend E2E suites (below) | 11 | 29 | 0 | **PASS** |
| **TOTAL** | **Full Monorepo Build + Unit + E2E Security Verification** | **22** | **86** | **0** | **100% PASS** |

---

## 2. E2E Suites Executed & Verified (11 / 11 Passed)

1. `test/security-regression.e2e-spec.ts` *(Added in Batch 06)* — Suspended merchant session/login/refresh rejection (`403`), API key scope allowlist & expired rotation blocking (`400`/`403`), mass-assignment `status: PAID` rejection (`400`), embedded credential & loopback URL blocking (`400`), `ParseEnumPipe` bad query rejection (`400`), Zod `SystemSetting` rejection (`400`), untrusted `download_receipt` & `tran_id` mismatch isolation, overdue browser settlement routed to `REVIEW_REQUIRED` (`LATE_PAYMENT_REVIEW_REQUIRED`), 3xx SSRF redirect non-following, dual-secret webhook grace rotation verification, Admin RFC 6238 TOTP MFA enrollment & login enforcement, and 5-attempt per-account brute-force lockout (`429`).
2. `test/security-hardening.e2e-spec.ts` — Helmet CSP (`frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, strict CORS allowlist, 256 KB payload cap (`413`), DTO extra-field rejection, concurrent `Idempotency-Key` race, and per-route Redis rate limiting (`429`).
3. `test/payment-verification.e2e-spec.ts` — Forged HMAC callbacks (`401`), stale timestamps (`401`), authentic settlement (`PAID`), duplicate replay (`DUPLICATE_IGNORED`), amount/currency/unknown status mismatches (`REVIEW_REQUIRED`), late expired arrival (`LATE_PAYMENT_REVIEW`), static-link callback block (`422`), and BullMQ DLQ routing.
4. `test/aba-monitoring.e2e-spec.ts` — Cross-merchant isolation (`404`), malformed JSON & unverified approvals (`PENDING`), verified settlement (`PAID`), amount/currency mismatches (`REVIEW_REQUIRED`), and webhook delivery.
5. `test/webhooks.e2e-spec.ts` — SSRF target rejection (`169.254.169.254`, `10.0.0.15`, `localhost:6379`, `127.0.0.1:5433`, `ftp://`), AES-256-GCM secret redaction, signed test ping, rotation, outbox non-premature `payment.completed` delivery, dead-letter exhaustion, and cross-tenant deletion isolation.
6. `test/auth-merchant.e2e-spec.ts` — Argon2id login, JWT audience isolation, refresh token reuse revocation, JTI logout revocation, RBAC (`VIEWER` 403), API key rotation/revocation, and suspension blocking.
7. `test/payment-engine.e2e-spec.ts` — USD/KHR decimal scaling, fractional KHR blocking, `Idempotency-Key` replay & payload mismatch (`409`), duplicate `reference_id` (`409`), cross-tenant read/cancel (`404`), double cancel (`409`), and overdue expiration.
8. `test/admin.e2e-spec.ts` — Admin RBAC (`AUDITOR` 403), secret redaction, payment immutability (`404` on PATCH), emergency key revocation, system settings audit trail.
9. `test/payway-khqr.e2e-spec.ts` — EMVCo KHQR CRC/amount/currency validation & `check-transaction-2` mismatch guards.
10. `test/aba-poc.e2e-spec.ts` — ABA Static Link pattern validation, AES-256-GCM encryption, URL masking, LIVE status gate, tenant isolation.
11. `test/foundation.e2e-spec.ts` — Health liveness/readiness probes and safe 404 envelope handling.

---

## 3. External Check Note
- `npm audit --omit=dev` could not reach `https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` in this environment (`ENOTFOUND` inside sandbox, `socket hang up` outside sandbox). Run `npm audit --omit=dev` in CI/CD with registry connectivity before production promotion.
