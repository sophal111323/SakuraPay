import { withJobTimeout } from './verification.worker';

describe('Phase 6 Verification Worker Utilities', () => {
  it('resolves within timeout window', async () => {
    const res = await withJobTimeout(
      Promise.resolve('verified-ok'),
      500,
      'fast-job',
    );
    expect(res).toBe('verified-ok');
  });

  it('aborts and rejects when job exceeds timeout window', async () => {
    const slowPromise = new Promise<string>((resolve) => {
      const t = setTimeout(() => resolve('late'), 200);
      t.unref();
    });

    await expect(
      withJobTimeout(slowPromise, 25, 'hung-provider-poll'),
    ).rejects.toThrow(/timed out after 25ms/);
  });
});
