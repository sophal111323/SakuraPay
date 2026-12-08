import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const MERCHANT_BASE = 'http://localhost:3000';
const ADMIN_BASE = 'http://localhost:3002';
const API_BASE = 'http://localhost:4000/api/v1';

test.describe('SakuraPay Cross-App Browser E2E', () => {
  test('renders public Landing, Pricing, Docs, and Admin Login with security headers', async ({
    page,
  }) => {
    const landingResp = await page.goto(MERCHANT_BASE);
    expect(landingResp?.status()).toBe(200);
    expect(landingResp?.headers()['x-frame-options']).toBe('DENY');
    await expect(
      page.getByRole('heading', {
        name: /Verifiable USD & KHR Checkout/i,
      }),
    ).toBeVisible();

    await page.goto(`${MERCHANT_BASE}/pricing`);
    await expect(
      page.getByRole('heading', { name: /Simple Pricing/i }),
    ).toBeVisible();

    await page.goto(`${MERCHANT_BASE}/docs`);
    await expect(
      page.getByRole('heading', { name: /SakuraPay REST API/i }),
    ).toBeVisible();

    const adminLoginResp = await page.goto(`${ADMIN_BASE}/login`);
    expect(adminLoginResp?.status()).toBe(200);
    await expect(
      page.getByRole('heading', { name: /Administrator Sign In/i }),
    ).toBeVisible();
  });

  test('allows a pending merchant to save an encrypted Live ABA link as disabled and switch to Test', async ({
    page,
    request,
  }) => {
    const runId = randomUUID().slice(0, 8);
    const link = 'https://link.payway.com.kh/ABAPAYLocalTest' + runId;
    const registration = await request.post(API_BASE + '/auth/merchant/register', {
      data: {
        email: 'aba-settings-' + runId + '@example.com',
        password: 'Sakura#LinkSettings2026!',
        fullName: 'ABA Settings Test',
        businessName: 'ABA Settings Merchant ' + runId,
      },
    });
    expect(registration.status()).toBe(201);
    const { accessToken } = (await registration.json()).data.tokens;
    await page.addInitScript((token: string) => {
      sessionStorage.setItem('sp_merchant_access_token', token);
      sessionStorage.setItem('sp_merchant_env', 'LIVE');
    }, accessToken);

    await page.goto(MERCHANT_BASE + '/dashboard/settings/aba');
    await expect(page.getByText('Live activation requires merchant approval.', { exact: false })).toBeVisible();
    const input = page.getByLabel('Authorized HTTPS ABA Merchant Link');
    await input.fill(link);
    await page.getByRole('button', { name: 'Save Live Link as Disabled' }).click();
    await expect(page.getByText('LIVE ABA Link saved as disabled')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enable Link', exact: true })).toBeDisabled();

    const live = await request.get(API_BASE + '/merchant/aba-settings?environment=LIVE', {
      headers: { Authorization: 'Bearer ' + accessToken },
    });
    expect((await live.json()).data.settings[0]).toMatchObject({ isEnabled: false, connectionStatus: 'DISABLED' });
    await page.getByRole('button', { name: 'Test Stored Encrypted Config' }).click();
    await expect(page.getByText(/Valid \(DISABLED\)/)).toBeVisible();

    await input.fill(link);
    await page.getByRole('button', { name: 'Switch to Test mode' }).click();
    await expect(input).toHaveValue(link);
    await page.getByRole('button', { name: 'Validate & Save Encrypted Link' }).click();
    await expect(page.getByText('Encrypted TEST ABA Link saved')).toBeVisible();
    const testConfig = await request.get(API_BASE + '/merchant/aba-settings?environment=TEST', {
      headers: { Authorization: 'Bearer ' + accessToken },
    });
    expect((await testConfig.json()).data.settings[0]).toMatchObject({ isEnabled: true });
  });

  test('completes Merchant registration, dashboard navigation, and Hosted Checkout verification flow', async ({
    page,
    request,
  }) => {
    const runId = randomUUID().slice(0, 8);
    const email = `pw-merch-${runId}@mekong.kh`;
    const password = 'Sakura#Playwright2026!';

    // 1. Register via UI
    await page.goto(`${MERCHANT_BASE}/register`);
    await page.getByLabel(/Full Name/i).fill('Sokha Playwright');
    await page.getByLabel(/Business Name/i).fill(`Playwright Mart ${runId}`);
    await page.getByLabel(/Business Email/i).fill(email);
    await page.getByLabel(/Password/i).fill(password);
    await page
      .getByRole('button', { name: /Register Merchant Workspace/i })
      .click();

    await expect(
      page.getByRole('heading', { name: new RegExp(`Welcome, Playwright Mart ${runId}`) }),
    ).toBeVisible({ timeout: 15_000 });

    // 2. Navigate to Merchant Dashboard Overview
    await page
      .getByRole('button', { name: /Continue to Merchant Dashboard/i })
      .click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(
      page.getByRole('heading', { name: /Gateway Overview/i }),
    ).toBeVisible({ timeout: 15_000 });

    // 3. Configure MockProvider & create TEST payment via API using session token from browser
    const accessToken = await page.evaluate(() =>
      sessionStorage.getItem('sp_merchant_access_token'),
    );
    expect(accessToken).toBeTruthy();

    const mockRes = await request.put(`${API_BASE}/merchant/mock-provider`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      data: { signingSecret: `pw_mock_secret_${runId}_2026`, isEnabled: true },
    });
    expect(mockRes.ok()).toBe(true);

    const payRes = await request.post(`${API_BASE}/payments`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Idempotency-Key': `pw-idem-${runId}`,
      },
      data: {
        amount: 12.5,
        currency: 'USD',
        reference_id: `PW-ORD-${runId}`,
        description: 'Playwright E2E Order',
        environment: 'TEST',
      },
    });
    expect(payRes.status()).toBe(201);
    const payJson = (await payRes.json()) as {
      data: { payment_id: string };
    };
    const paymentId = payJson.data.payment_id;

    // 4. Open Hosted Checkout -> verify amount, TEST banner, and QR code
    await page.goto(`${MERCHANT_BASE}/checkout/${paymentId}`);
    await expect(page.getByText('TEST MODE CHECKOUT')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('$12.50').first()).toBeVisible();
    await expect(page.getByText('KHQR · SakuraPay')).toBeVisible();

    // 5. Simulate signed PAID callback -> Hosted Checkout auto-transitions to Payment Verified
    const simRes = await request.post(
      `${API_BASE}/merchant/mock-provider/simulate-callback`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        data: { paymentId, status: 'PAID' },
      },
    );
    expect(simRes.ok()).toBe(true);

    await expect(
      page.getByRole('heading', { name: /Payment Verified/i }),
    ).toBeVisible({ timeout: 15_000 });
  });
});
