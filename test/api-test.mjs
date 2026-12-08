import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function loadTestEnv() {
  const envPath = join(dirname(fileURLToPath(import.meta.url)), '.env');
  if (!existsSync(envPath)) return;
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim();
    }
    if (key && (!(key in process.env) || process.env[key] === '')) {
      process.env[key] = val;
    }
  }
}
loadTestEnv();

const API_BASE = (process.env.SAKURAPAY_API_BASE ?? 'https://api.sakurapay.site/api/v1').replace(/\/$/, '');
const EXISTING_API_KEY = process.env.SAKURAPAY_API_KEY?.trim();
const ABA_LINK_URL = process.env.SAKURAPAY_TEST_ABA_LINK?.trim();

async function requestJson(path, options = {}) {
  const startedAt = performance.now();
  const res = await fetch(`${API_BASE}${path}`, options);
  const text = await res.text();
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { ok: res.ok, status: res.status, body, durationMs };
}

async function provisionDeveloperKey() {
  const suffix = randomUUID().slice(0, 8);
  const email = `cli-dev-${suffix}@sakurapay-test.local`;
  const reg = await requestJson('/auth/merchant/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'CLI Developer Test',
      businessName: `CLI Dev Store ${suffix}`,
      email,
      password: `CliDev#${suffix}2026`,
    }),
  });
  assert.equal(reg.status, 201, `Register failed: ${JSON.stringify(reg.body)}`);
  const jwt = reg.body.data.tokens.accessToken;

  if (!ABA_LINK_URL) {
    const mock = await requestJson('/merchant/mock-provider', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify({
        signingSecret: `mock_whsec_dev_test_${suffix}_2026`,
        isEnabled: true,
      }),
    });
    assert.equal(mock.status, 200, `Mock provider failed: ${JSON.stringify(mock.body)}`);
  }

  const keyRes = await requestJson('/api-keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
    body: JSON.stringify({
      name: `CLI Test Key ${suffix}`,
      environment: 'TEST',
      ...(ABA_LINK_URL
        ? { abaStaticLink: ABA_LINK_URL, displayName: `CLI Dev Store ${suffix}` }
        : {}),
    }),
  });
  assert.equal(keyRes.status, 201, `API key creation failed: ${JSON.stringify(keyRes.body)}`);
  console.log(`[1/5] Provisioned sandbox merchant (${email}) & API key (${keyRes.body.data.keyPrefix}...)`);
  return keyRes.body.data.plainTextKey;
}

function formatSpeed(ms) {
  return `${ms} ms (${(ms / 1000).toFixed(2)} s)`;
}

async function main() {
  console.log(`=== SakuraPay Developer API System Test (${API_BASE}) ===`);

  const health = await requestJson('/health/ready');
  assert.equal(health.status, 200, `Health check failed: ${JSON.stringify(health.body)}`);
  assert.equal(health.body.data.status, 'healthy');
  console.log(`[0/5] API Health Ready: healthy (${formatSpeed(health.durationMs)})`);

  const apiKey = EXISTING_API_KEY || (await provisionDeveloperKey());
  const refId = `DEV-CLI-${randomUUID().slice(0, 8)}`;
  const idemKey = `idem-${refId}`;

  // 2. Create payment
  const createRes = await requestJson('/payments', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'Idempotency-Key': idemKey,
    },
    body: JSON.stringify({
      amount: 5.0,
      currency: 'USD',
      reference_id: refId,
      description: 'Developer CLI System Test',
      return_url: 'https://merchant.example/payment/result',
    }),
  });
  assert.equal(createRes.status, 201, `Create payment failed: ${JSON.stringify(createRes.body)}`);
  const created = createRes.body.data;
  assert.ok(created.payment_id, 'payment_id should be present');
  assert.equal(created.status, 'PENDING');
  console.log(`[2/5] Created Payment: ${created.payment_id} (status=${created.status}, provider=${created.provider}, speed=${formatSpeed(createRes.durationMs)})`);

  // 3. Idempotency replay
  const replayRes = await requestJson('/payments', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'Idempotency-Key': idemKey,
    },
    body: JSON.stringify({
      amount: 5.0,
      currency: 'USD',
      reference_id: refId,
      description: 'Developer CLI System Test',
      return_url: 'https://merchant.example/payment/result',
    }),
  });
  assert.equal(replayRes.status, 201, 'Idempotency replay should return 201');
  assert.equal(replayRes.body.data.payment_id, created.payment_id, 'Replay must return exact same payment_id');
  console.log(`[3/5] Idempotency Replay Verified: ${replayRes.body.data.payment_id} (${formatSpeed(replayRes.durationMs)})`);

  // 4. Get Payment Status + Monitoring
  const getRes = await requestJson(`/payments/${created.payment_id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assert.equal(getRes.status, 200, `GET payment failed: ${JSON.stringify(getRes.body)}`);
  assert.equal(getRes.body.data.payment_id, created.payment_id);

  const monRes = await requestJson(`/payments/${created.payment_id}/monitoring`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assert.equal(monRes.status, 200, `GET monitoring failed: ${JSON.stringify(monRes.body)}`);
  console.log(`[4/5] Status & Monitoring API Verified: verification_status=${monRes.body.data.verification_status}, monitoring_status=${monRes.body.data.monitoring_status}`);

  // 5. List Payments
  const listRes = await requestJson('/payments?limit=5', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  assert.equal(listRes.status, 200, `List payments failed: ${JSON.stringify(listRes.body)}`);
  assert.ok(
    listRes.body.data.items.some((p) => p.payment_id === created.payment_id),
    'Created payment should appear in GET /payments list',
  );
  console.log(`[5/5] List Payments Verified (${listRes.body.data.items.length} recent items)`);
  console.log('ALL DEVELOPER API SYSTEM TESTS PASSED!');
}

main().catch((err) => {
  console.error('Developer API System Test FAILED:', err);
  process.exit(1);
});
