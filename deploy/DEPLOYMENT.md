# SakuraPay Production Deployment Runbook (Ubuntu 24.04 LTS)

> [!CAUTION]
> **Security Rules:**
> - Never reuse development secrets or all-zero keys in production.
> - Restrict `.env` permissions (`chmod 600 /opt/sakurapay/.env`).
> - Never enable `MockPaymentProvider` in `LIVE` mode (enforced in code).

---

## 1. Prepare Ubuntu VPS
```bash
sudo bash deploy/ubuntu-vps-setup.sh
```

## 2. Configure PostgreSQL & Production Environment
1. Create a dedicated PostgreSQL user and database:
   ```bash
   sudo -u postgres psql -c "CREATE USER sakurapay WITH PASSWORD 'STRONG_DB_PASSWORD';"
   sudo -u postgres psql -c "CREATE DATABASE sakurapay_prod OWNER sakurapay;"
   ```
2. Generate cryptographic secrets:
   ```bash
   openssl rand -hex 32   # ENCRYPTION_MASTER_KEY (64 hex chars)
   openssl rand -hex 32   # JWT_MERCHANT_SECRET
   openssl rand -hex 32   # JWT_ADMIN_SECRET (MUST differ from JWT_MERCHANT_SECRET)
   openssl rand -hex 32   # API_KEY_HMAC_PEPPER
   ```
3. Copy `.env.example` to `/opt/sakurapay/.env`, set `NODE_ENV=production`, `ENABLE_SWAGGER=false`, production HTTPS origins, `DATABASE_URL`, and `REDIS_URL`, then lock permissions:
   ```bash
   chmod 600 /opt/sakurapay/.env
   ```

## 3. Build, Migrate & Bootstrap Admin

Use the existing environment file for the target deployment. Set `NEXT_PUBLIC_API_BASE_URL` to the external API URL including `/api/v1`. Export the public URLs before a native build because Next.js embeds them in the browser bundle. Back up PostgreSQL before deploying migrations.
```bash
cd /opt/sakurapay
npm ci
export NEXT_PUBLIC_API_BASE_URL=https://api.sakurapay.example/api/v1
export NEXT_PUBLIC_MERCHANT_APP_URL=https://merchant.sakurapay.example
export NEXT_PUBLIC_ADMIN_APP_URL=https://admin.sakurapay.example
npm run db:generate
npm run build
npm run db:migrate

# Optional initial SUPER_ADMIN bootstrap (unset vars afterward)
ADMIN_BOOTSTRAP_EMAIL="admin@sakurapay.example" ADMIN_BOOTSTRAP_PASSWORD="STRONG_ADMIN_PASSWORD" npm run prisma:seed --workspace=@sakurapay/api
```

## 4. Start Processes (PM2 or Docker)
### Option A: PM2 (Native Ubuntu)
```bash
pm2 start deploy/pm2/ecosystem.config.cjs
pm2 save
pm2 startup
```
### Option B: Docker Compose

Set `DATABASE_URL` and `REDIS_URL` in the deployment environment file using the Compose service names `postgres` and `redis` as hosts. Supply the database and Redis passwords and public frontend URLs required by Compose. Run migrations from the new API image before starting the new API and worker.

```bash
docker compose --env-file .env -f deploy/docker/docker-compose.prod.yml build
docker compose --env-file .env -f deploy/docker/docker-compose.prod.yml up -d postgres redis
docker compose --env-file .env -f deploy/docker/docker-compose.prod.yml run --rm api node ../../node_modules/prisma/build/index.js migrate deploy
docker compose --env-file .env -f deploy/docker/docker-compose.prod.yml up -d
```

## 5. Nginx & Let's Encrypt SSL

Provision the TLS certificates first and point each HTTPS server block at the matching certificate and private key. The supplied template expects Let's Encrypt certificate paths.
```bash
sudo cp deploy/nginx/sakurapay.conf /etc/nginx/sites-available/sakurapay.conf
# Edit server_name directives to your real domains
sudo ln -s /etc/nginx/sites-available/sakurapay.conf /etc/nginx/sites-enabled/sakurapay.conf
sudo nginx -t
sudo systemctl reload nginx
```

## 6. Backups & Monitoring
- Schedule daily encrypted PostgreSQL backups with `deploy/scripts/backup-postgres.sh`.
- Schedule `deploy/scripts/healthcheck-monitor.sh` every minute to verify `/api/v1/health/ready` (PostgreSQL, Redis, and BullMQ queues).
- Keep Redis persistence enabled for BullMQ retries. Monitor PayWay status warnings, webhook dead-letter deliveries, and payments in `REVIEW_REQUIRED`.
- To suspend new PayWay payments, disable the provider for that merchant and environment. The worker continues checking outstanding transactions with the stored credentials. Restart the API and worker together after deploying application changes.

## 7. Onboard and verify ABA PayWay KHQR

1. Ask PayWay to enable the QR API and status query for the merchant's sandbox outlet and allowlist the gateway's egress. Use test merchant credentials in **Settings > ABA Link > ABA PayWay KHQR (TEST)**. The merchant owner or admin can also use `PUT /api/v1/merchant/payway-settings` with `environment`, `paywayMerchantId`, and `paywayApiKey`. Responses omit the credentials. Rotate the API key using the same outlet ID.
2. Create an order through `POST /api/v1/payments` with `provider: "ABA_OFFICIAL_API"`, USD or KHR, a unique `reference_id`, and an `Idempotency-Key`. Use an API key with `payments:write` for creation and `payments:read` for status. Enabled PayWay takes precedence over static links when a request leaves the provider unspecified. Static links retain hosted redirection and require an independent settlement process.
3. Open the returned checkout URL and use authorized sandbox bank apps or test facilities to scan and complete one USD and one KHR order per app where supported. Record the bank and app version, scan result, amount, currency, provider reference, status-query result, database state, and webhook delivery ID.
4. Confirm the PayWay outlet, transaction reference, amount, currency, and approval before accepting a settlement. SakuraPay uses the signed PayWay transaction query. The worker continues checking expired or cancelled sessions for 24 hours and records a review when it discovers a late approval. The merchant can cancel a pending PayWay order when PayWay confirms closure.
5. Configure a webhook endpoint with `subscribed_events: ["payment.paid"]` using a session or a key with `webhooks:manage`. The event body includes `id`, `type`, `created_at`, and `data` with the payment ID, merchant order reference, amount, currency, status, and `paid_at`. Verify `X-SakuraPay-Signature` as HMAC-SHA256 over `timestamp + "." + raw request body`, enforce a timestamp tolerance, and deduplicate on `id`. Existing endpoints subscribed to `payment.completed` continue receiving that name. An endpoint that subscribes to both receives one `payment.paid` delivery.
6. After sandbox acceptance passes, obtain PayWay approval and live credentials. Activate the SakuraPay merchant, configure its LIVE outlet, and validate the production configuration using the merchant's approved go-live plan.

The implemented flow uses PayWay to issue dynamic merchant KHQR for both currencies. Bakong's direct SDK and account-based verification require separate authorization and settlement onboarding. Bank eligibility depends on the outlet, currency, and test facilities.

- [ABA PayWay QR API](https://developer.payway.com.kh/qr-api-14530840e0)
- [ABA PayWay transaction check](https://developer.payway.com.kh/check-transaction-14530826e0)
- [ABA PayWay close transaction](https://developer.payway.com.kh/close-transaction-14530822e0)
- [ABA PayWay API endpoints and allowlisting](https://developer.payway.com.kh/api-endpoints-984508m0)
- [National Bank of Cambodia QR payment integration](https://bakong.nbc.gov.kh/en/download/KHQR/integration/QR%20Payment%20Integration.pdf)

## 8. ABA Static Link checkout

The merchant can save an ABA static link per environment in **Settings > ABA Link**. A `POST /api/v1/payments` request authenticated with a local TEST key creates a transaction-specific ABA-issued KHQR when the selected provider is ABA Static Link. Both `reference_id` and `reference` work. Use `checkout_mode: "HOSTED_REDIRECT"` with `reference_id` to request a hosted redirect explicitly. Session-based dashboard requests with only `reference_id` retain their existing checkout behavior. Install Chromium with `npx playwright install chromium`. The API requires an enabled `link.payway.com.kh` Static Link belonging to the calling merchant in TEST. Both `qr_string` and `qr_image` appear in the response's `data` object. The PNG data URL encodes the unchanged string returned by ABA. The checkout expires at the earliest of the bank checkout countdown, the timestamp encoded in the QR, and the gateway session limit.

Send a TEST key with `payments:write` as the Bearer token and use a unique `Idempotency-Key` per order. For a USD link, the request body is:

```json
{ "amount": "1.00", "currency": "USD", "reference_id": "ABA-CHECKOUT-TEST-001" }
```

A TEST setting can point to an actual ABA merchant URL. Use the generated QR for inspection only until a sandbox or an authorized settlement test is available. SakuraPay TEST mode selects the local test order environment; an actual ABA merchant link can still transfer real funds if scanned and paid. If a buyer already paid, check the merchant’s PayWay portal or ABA Merchant app for the receipt’s bank transaction reference, amount, currency, and receiving account before requesting another payment. The SakuraPay expiry timestamp closes the QR window; it does not establish whether funds were transferred. Automated LIVE checkout and automated checkout on production servers return `ABA_STATIC_VERIFICATION_UNAVAILABLE` while this link type lacks an authorized settlement source. On replay, an existing order retains its original response. Use a new order reference and idempotency key to issue a new QR.

KHQRPay documents opening the merchant's public link, filling the amount, and obtaining the ABA-issued QR. Its status endpoint returns a stored result from its own service. ABA's public Payment Link API documents creating a separate link with merchant authentication and checking a transaction ID received from that flow. These sources describe different integrations.

To validate automated Static Link checkout, obtain a merchant-owned ABA sandbox or authorized test link with permission to automate the checkout, and a documented or authorized settlement source that ties confirmation to the same transaction, merchant, amount, and currency. Test ABA Mobile, ACLEDA, and Wing in facilities authorized for that outlet.

- [KHQRPay ABA creation](https://khqrpay.site/aba)
- [KHQRPay status](https://khqrpay.site/status)
- [ABA payment link documentation](https://developer.payway.com.kh/folder-3158157)

## 9. ABA browser monitoring

After the local TEST QR is committed, the API keeps its ABA page open in a dedicated Chromium context associated with the existing provider session. The process shares one Chromium instance across at most three active checkout contexts. The context closes at the QR deadline, browser failure, or API shutdown. Closing or reloading the customer's checkout page leaves the server context open.

A debounced DOM observer and Playwright navigation events trigger checks. Network events flag a temporary interruption. A heartbeat and bounded rescans record loss of visibility and allow recovery in the same context. A lost context cannot resume without a new checkout. The merchant API projects a stale heartbeat after 50 seconds. Monitoring stores safe codes and parsed receipt fields while leaving ABA cookies, tokens, page content, and browser IDs internal.

Use `GET /api/v1/payments/:id/monitoring` with a merchant session or a `payments:read` key. It accepts the payment UUID or public ID in the merchant's scope. It returns the payment state, browser observation, timestamps, a safe error code, and any observed ABA reference or amount. The public checkout response exposes only the `confirmation_delayed` flag and uses its existing polling. `GET /api/v1/payments/:id` remains the canonical payment status endpoint. Authorized platform admins can read per-process context gauges and transition counters under `abaBrowserMonitoring` from `GET /api/v1/admin/health`. The counters reset on restart.

A success, failure, or expiry message observed in ABA's page is recorded as a browser report. A page report can be incomplete or refer to a failed attempt. The payment stays `PENDING` until the existing gateway deadline or authoritative settlement verification. The existing payment engine alone can set `PAID` and issue a signed merchant webhook. ABA's transaction-check API requires an authorized merchant and provider transaction reference. The current Static Link monitoring integration has neither an authorized status lookup nor an authenticated settlement callback for this flow. Automated LIVE checkout remains gated.

Run `npm run db:generate` and `npm run db:migrate` before starting new API processes. Migration `20261129101000_aba_browser_monitoring` is additive. It adds nullable monitoring fields to `provider_sessions`. Local TEST requires Chromium from `npx playwright install chromium`. The monitoring tests use routed Playwright fixtures and disposable PostgreSQL and Redis.

### Monitoring change list

| Area | Files |
| --- | --- |
| Added monitoring and status detection | `apps/api/src/modules/providers/aba-browser-monitor.service.ts`, `apps/api/src/modules/providers/aba-payment-status-detector.ts` |
| Added migration and integration test | `apps/api/prisma/migrations/20261129101000_aba_browser_monitoring/migration.sql`, `apps/api/test/aba-monitoring.e2e-spec.ts` |
| Updated providers and schema | `apps/api/src/modules/providers/aba-static-checkout.service.ts`, `apps/api/src/modules/providers/payment-provider.interface.ts`, `apps/api/src/modules/providers/providers.module.ts`, `apps/api/prisma/schema.prisma` |
| Updated payments and admin API | `apps/api/src/modules/payments/payments.module.ts`, `apps/api/src/modules/payments/payments.service.ts`, `apps/api/src/modules/admin/admin.module.ts` |
| Updated merchant checkout | `apps/merchant-web/src/lib/checkout-utils.ts`, `apps/merchant-web/src/components/checkout/checkout-session-view.tsx` |
| Updated tests and runbook | `apps/api/src/modules/providers/providers.spec.ts`, `apps/api/test/aba-poc.e2e-spec.ts`, `deploy/DEPLOYMENT.md` |

## 10. Repair audit and acceptance

| Phase | Outcome |
| --- | --- |
| 1. Discovery | Reviewed the npm workspace, NestJS API, Next.js portals, Prisma schema and migrations, PostgreSQL, Redis, BullMQ, and the native and container deployment files. |
| 2. Payment audit | Traced merchant authentication, provider settings, payment creation, hosted checkout, verification, and merchant webhooks. |
| 3. Root cause | ABA static-link checkout returned a redirect and an empty QR field without contacting ABA. The direct PayWay adapter rejected every configuration and returned a disabled response on payment creation. |
| 4. Backup and branch | Verified a source archive before editing and switched the workspace to `fix/sakurapay-payment-gateway`. |
| 5. Architecture | Kept the existing provider registry and payment state machine. Added PayWay's documented APIs and used the existing verification and webhook services. |
| 6. Backend | Enforced merchant roles and API-key scopes. Committed payment finalization and the idempotency result in one database transaction. |
| 7. Provider | Added encrypted merchant-scoped PayWay settings and signed requests for dynamic KHQR creation, transaction status, and cancellation. |
| 8. Database | Applied and tested additive migrations for the verification schedule and webhook delivery event name on disposable local PostgreSQL. |
| 9. Checkout | Added the PayWay settings form, made payment form retries reuse their idempotency key, and made checkout status polling single-flight. The existing checkout style and static-link flow remain available. |
| 10. Verification | A worker polls PayWay using the stored outlet and transaction reference. Approval requires exact settlement amount and currency. Late or mismatched payments enter review. |
| 11. Webhooks | Verified `payment.paid` signing, delivery and deduplication. The outbox records publication after queue enqueue, and retries use the same delivery ID. |
| 12. Automated QA | Passed lint and type checks, 40 unit tests, 19 API integration tests, two Chromium tests, and production builds for the API and both web apps. API integration used isolated PostgreSQL and Redis. PayWay contract tests used local fixtures. |
| 13. Bank sandbox | **BLOCKED** pending a PayWay sandbox merchant ID, key, allowlisted egress, and authorized bank-app test facilities. |
| 14. Security and concurrency | Tested concurrent idempotent creation, tenant isolation, read-only key denial, invalid QR checksums, mismatched references, late approvals, provider-confirmed cancellation, and one signed settlement delivery. |
| 15. Deployment | Updated native and Compose instructions, credential onboarding, webhook checks, and rollout criteria. Docker execution requires a host with Docker. |

| Bank app | Sandbox QR scan and payment |
| --- | --- |
| ABA Mobile | **BLOCKED** pending sandbox credentials and an authorized test app or device. |
| ACLEDA | **BLOCKED** pending sandbox credentials and an authorized test app or device. |
| Wing | **BLOCKED** pending sandbox credentials and an authorized test app or device. |

For local acceptance, use an isolated `DATABASE_URL` and `REDIS_URL`. Apply migrations and seed platform settings before API integration tests. Run `npm run lint`, `npm test`, `npm run test:api:e2e`, and `npm run build`. With the built local API and both portals running, run `npm run test:browser:e2e`.

