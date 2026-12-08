# SakuraAPI (SakuraPay) — Security Deployment & Operations Checklist

## 1. Required Environment Variables

### Core Secrets & Cryptography (MUST be unique, CSPRNG generated in production)
- `NODE_ENV=production`
- `ENABLE_SWAGGER=false`
- `JWT_MERCHANT_SECRET` — >= 32 chars CSPRNG, strictly distinct from `JWT_ADMIN_SECRET`
- `JWT_ADMIN_SECRET` — >= 32 chars CSPRNG
- `ENCRYPTION_MASTER_KEY` — 64 hex chars (32 bytes, never all zeros)
- `ENCRYPTION_KEY_VERSION` — positive integer (increment on key rotation)
- `ENCRYPTION_PREVIOUS_KEYS` *(optional, during rotation)* — comma-separated `<version>:<64-hex-key>` pairs for decrypting historical encrypted rows
- `API_KEY_HMAC_PEPPER` — >= 32 chars CSPRNG

### Proxy, Auth Policy & Origins
- `MERCHANT_WEB_ORIGIN=https://<merchant-domain>`
- `ADMIN_WEB_ORIGIN=https://<admin-domain>`
- `TRUST_PROXY_HOPS=1` *(set exact number of trusted reverse-proxy hops in front of API so `req.ip`, rate limiting, and audit logs use real client IPs without allowing `X-Forwarded-For` spoofing)*
- `ADMIN_REQUIRE_MFA=true` *(requires all `AdminUser` accounts to have TOTP MFA enabled before login)*
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`

### Infrastructure & Workers
- `DATABASE_URL` — PostgreSQL TLS connection string using a **least-privilege application DB role** (no `SUPERUSER`, no DDL in runtime API user)
- `REDIS_URL` — `rediss://...` TLS Redis connection string with `AUTH` password in production
- `BROWSER_MONITOR_TIMEOUT_MS=900000` *(aligns Playwright monitoring window with 15-minute payment TTL; note automated static checkout is automatically disabled when `NODE_ENV=production`)*

---

## 2. Database Migration & Rollback Procedures

1. **Pre-deploy backup:** Take an encrypted PostgreSQL snapshot before deploying migrations.
2. **Apply migrations:**
   ```bash
   npm run db:migrate
   ```
   Verify `20261207143000_security_hardening_mfa_webhook_rotation` applied cleanly (`webhook_endpoints.previous_encrypted_secret`, `webhook_endpoints.previous_secret_expires_at`, `admin_users.mfa_enabled`, `admin_users.totp_encrypted_secret`).
3. **Bootstrap Admin MFA before enabling `ADMIN_REQUIRE_MFA=true`:**
   - Sign in to each seeded `AdminUser` -> `POST /api/v1/admin/auth/mfa/enroll` -> `POST /api/v1/admin/auth/mfa/enable` with authenticator 6-digit code -> set `ADMIN_REQUIRE_MFA=true` and restart API.
4. **Rollback SQL (if ever needed):**
   - Execute `apps/api/prisma/rollbacks/20261207143000_security_hardening_mfa_webhook_rotation.down.sql` after rolling back application binaries.

---

## 3. Developer API Integration Changes (Backward Compatibility)

- **Webhook Signature Header During Secret Rotation:**
  - `POST /api/v1/webhooks/:id/rotate-secret` retains `previousEncryptedSecret` for 24 hours and emits `X-SakuraPay-Signature: t=<unix>,v1=<new_hmac>,v1=<old_hmac>`.
  - Developers using a custom verifier (instead of `@sakurapay/api` `verifySakuraPayWebhookSignature`) should split on `,` and validate ANY `v1=` signature matching their current secret rather than assuming only a single `v1=` exists.
- **Strict API Key Scopes & Expiry:**
  - API keys accept only `payments:write`, `payments:read`, `webhooks:manage`, `merchant:read` (max 10 items) and reject past `expiresAt` or rotation of expired keys.
- **`return_url` / `websiteUrl` / `logoUrl`:**
  - Embedded credentials (`user:pass@host`) are rejected; `LIVE` mode `return_url` requires `https://`.
- **Developer Test Harness (`test/server.mjs`):**
  - Strictly development/sandbox only (`127.0.0.1:5050`); rejects `sk_live_` keys and must **never** be deployed in production.

---

## 4. Infrastructure & Reverse Proxy Requirements

1. **TLS Termination & HSTS:** Terminate TLS 1.2/1.3 at Nginx / Cloudflare / ALB with `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` and redirect HTTP -> HTTPS (`301`).
2. **Trusted Proxy Headers:** Strip/overwrite untrusted `X-Forwarded-For` / `Forwarded` headers at the edge proxy and match `TRUST_PROXY_HOPS` to the proxy hop count.
3. **Edge WAF & DDoS:** Enable WAF rules + L7 DDoS protection on `/api/v1/public/checkout/*`, `/api/v1/auth/*`, and `/api/v1/callbacks/*`.
4. **Dependency Audit in CI:** Run `npm audit --omit=dev` in CI/CD with internet registry access prior to every release.
5. **Incident Response:**
   - Compromised merchant key: `POST /api/v1/admin/api-keys/:id/revoke`
   - Compromised merchant account: `PATCH /api/v1/admin/merchants/:id/status` (`SUSPENDED`) — immediately terminates portal sessions, refresh tokens, logins, and API keys.
   - Compromised admin session: `POST /api/v1/admin/auth/logout-all`
   - Compromised encryption master key: Set new `ENCRYPTION_MASTER_KEY`, increment `ENCRYPTION_KEY_VERSION`, move old key to `ENCRYPTION_PREVIOUS_KEYS`, re-encrypt stored secrets, then clear `ENCRYPTION_PREVIOUS_KEYS`.
