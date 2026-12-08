import {
  BrowserMonitorSessionStatus,
  Currency,
  PaymentStatus,
  PaymentVerificationStatus,
  Prisma,
} from '@prisma/client';
import { AbaResponseParserService } from './aba-response-parser.service';
import { MonitoringQueueService } from './monitoring-queue.service';
import { PaymentVerificationService } from './payment-verification.service';

describe('Automated Browser Monitoring Engine (Unit)', () => {
  const parser = new AbaResponseParserService();

  it('3 & 4. rejects untrusted hosts and handles malformed/non-object JSON safely', () => {
    const untrusted = parser.parseResponse({
      responseUrl: 'https://evil.example.com/api/status',
      httpStatus: 200,
      rawBody: JSON.stringify({ status: { code: '00' } }),
    });
    expect(untrusted.isAuthorizedSource).toBe(false);
    expect(untrusted.classification).toBe('UNKNOWN_UNVERIFIED');

    const malformed = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/check',
      httpStatus: 200,
      rawBody: '{not-valid-json',
    });
    expect(malformed.isAuthorizedSource).toBe(true);
    expect(malformed.classification).toBe('UNKNOWN_UNVERIFIED');
    expect(malformed.reason).toBe('MALFORMED_JSON_RESPONSE');
  });

  it('5 & 13. never marks observed unverified action=approved & status.code=00 & empty tran_id as PAID', () => {
    const parsed = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/checkout',
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: { action: 'approved' },
        status: { code: '00', message: 'Success', tran_id: '' },
      }),
    });
    expect(parsed.classification).toBe('UNKNOWN_UNVERIFIED');
    expect(parsed.hasAuthorizedVerificationProof).toBe(false);
    expect(parsed.reason).toBe('UNVERIFIED_APPROVAL_MISSING_TRAN_ID');
  });

  it('distinguishes KHQR generation success and redacts sensitive qr_string in evidence', () => {
    const parsed = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/qr',
      httpStatus: 200,
      rawBody: JSON.stringify({
        qr_string: '000201010212SECRET_QR',
        expire_in_sec: 180,
      }),
    });
    expect(parsed.classification).toBe('KHQR_GENERATION_SUCCESS');
    expect(parsed.hasQrString).toBe(true);
    expect((parsed.sanitizedEvidence.body as Record<string, unknown>).qr_string).toBe('[REDACTED]');
  });

  it('classifies check-payment-status action=request_qr as PAYMENT_PENDING and redacts aba_data/token in list-payment-options', () => {
    const waiting = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/check-payment-status',
      httpStatus: 200,
      rawBody: JSON.stringify({
        data: { 'rq-time': 1796454472, action: 'request_qr' },
        status: { code: '00', message: 'Success', tran_id: '' },
      }),
    });
    expect(waiting.classification).toBe('PAYMENT_PENDING');

    const listOptions = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/list-payment-options',
      httpStatus: 200,
      rawBody: JSON.stringify({
        step: 'abapay_khqr_request_qr',
        aba_data: 'SECRET_ABA_BLOB',
        token: 'SECRET_TOKEN',
        qr_string: 'SECRET_QR',
        transaction_summary: {
          order_details: { amount: '5.00', total: '5.00', currency: 'USD' },
        },
        status: { code: '00', message: 'Success', tran_id: 'ABA-LIST-123' },
      }),
    });
    expect(listOptions.classification).toBe('KHQR_GENERATION_SUCCESS');
    expect(listOptions.action).toBe('abapay_khqr_request_qr');
    expect(listOptions.amount).toBe('5.00');
    expect(listOptions.currency).toBe(Currency.USD);
    expect(listOptions.tranId).toBe('ABA-LIST-123');
    const body = listOptions.sanitizedEvidence.body as Record<string, unknown>;
    expect(body.aba_data).toBe('[REDACTED]');
    expect(body.token).toBe('[REDACTED]');
    expect(body.qr_string).toBe('[REDACTED]');
  });

  it('6. classifies verified paid response only when tran_id, amount, currency, and authorized proof exist', () => {
    const parsed = parser.parseResponse({
      responseUrl: 'https://link.payway.com.kh/api/transaction/status',
      httpStatus: 200,
      rawBody: JSON.stringify({
        verified: true,
        data: {
          action: 'approved',
          payment_status: 'PAID',
          amount: '5.00',
          currency: 'USD',
        },
        status: { code: '00', message: 'Success', tran_id: 'ABA-TRAN-9988' },
      }),
    });
    expect(parsed.classification).toBe('PAYMENT_APPROVED_VERIFIED');
    expect(parsed.tranId).toBe('ABA-TRAN-9988');
    expect(parsed.hasAuthorizedVerificationProof).toBe(true);
  });

  describe('PaymentVerificationService state & security checks', () => {
    const basePayment = {
      id: 'pay_uuid_1',
      publicId: 'PAY-123456',
      merchantId: 'merch_1',
      referenceId: 'ORDER-1001',
      amount: new Prisma.Decimal('5.00'),
      currency: Currency.USD,
      status: PaymentStatus.PENDING as PaymentStatus,
      verificationStatus: PaymentVerificationStatus.PENDING as PaymentVerificationStatus,
      lockVersion: 1,
    };

    const baseSession = {
      id: 'sess_row_1',
      paymentId: 'pay_uuid_1',
      merchantId: 'merch_1',
      browserSessionId: 'bsess_1',
      status: BrowserMonitorSessionStatus.MONITORING,
    };

    function createMocks(overrides?: {
      payment?: Partial<typeof basePayment>;
      existingVerification?: boolean;
      existingTranOwner?: string | null;
    }) {
      const payment = { ...basePayment, ...overrides?.payment };
      const tx = {
        payment: {
          findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id?: string; abaTranId?: string } }) => {
            if (where.abaTranId) {
              return overrides?.existingTranOwner ? { id: overrides.existingTranOwner } : null;
            }
            return payment;
          }),
          update: jest.fn().mockResolvedValue(payment),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        paymentMonitorSession: {
          findUnique: jest.fn().mockResolvedValue(baseSession),
          update: jest.fn().mockResolvedValue(baseSession),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        paymentVerification: {
          findUnique: jest.fn().mockResolvedValue(
            overrides?.existingVerification ? { id: 'ver_existing' } : null,
          ),
          create: jest.fn().mockResolvedValue({ id: 'ver_1' }),
        },
        paymentEvent: {
          create: jest.fn().mockResolvedValue({ id: 'evt_1' }),
        },
        auditLog: {
          create: jest.fn().mockResolvedValue({ id: 'aud_1' }),
        },
      };

      const prisma = {
        $transaction: jest.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
        payment: tx.payment,
        paymentMonitorSession: tx.paymentMonitorSession,
      };

      const queueService = {
        enqueueDispatchPaymentWebhook: jest.fn().mockResolvedValue({ enqueued: true, jobId: 'wh1' }),
        enqueueReconcilePayment: jest.fn().mockResolvedValue({ enqueued: true, jobId: 'rec1' }),
      };

      const service = new PaymentVerificationService(
        prisma as never,
        parser,
        queueService as unknown as MonitoringQueueService,
      );

      return { service, tx, queueService };
    }

    it('6 & 14. transitions PENDING -> PAID on verified response and queues payment.paid webhook', async () => {
      const { service, tx, queueService } = createMocks();
      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          verified: true,
          data: { payment_status: 'PAID', amount: '5.00', currency: 'USD' },
          status: { code: '00', message: 'Success', tran_id: 'ABA-TRAN-1001' },
        }),
        observedAt: new Date().toISOString(),
      });

      expect(res.paymentStatus).toBe(PaymentStatus.PAID);
      expect(res.verificationStatus).toBe(PaymentVerificationStatus.VERIFIED);
      expect(res.shouldCloseBrowserSession).toBe(true);
      expect(tx.paymentEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ eventType: 'payment.paid', toStatus: PaymentStatus.PAID }),
        }),
      );
      expect(queueService.enqueueDispatchPaymentWebhook).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'payment.paid' }),
      );
    });

    it('correlates session observedTranId/amount/currency from list-payment-options with check-payment-status approval + download_receipt', async () => {
      const { service, tx, queueService } = createMocks();
      tx.paymentMonitorSession.findUnique.mockResolvedValue({
        ...baseSession,
        observedTranId: '179655471354854',
        observedAmount: new Prisma.Decimal('5.00'),
        observedCurrency: Currency.USD,
        sanitizedEvidence: { listPaymentOptions: { hasTranId: true } },
      });

      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/pw-app/v1/payment-link/check-payment-status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          data: {
            action: 'approved',
            download_receipt: 'https://checkout.payway.com.kh/api/payment-gateway/v3/payments/download-receipt/abc',
          },
          status: { code: '00', message: 'Success', tran_id: '' },
        }),
        observedAt: new Date().toISOString(),
      });

      expect(res.paymentStatus).toBe(PaymentStatus.PAID);
      expect(res.verificationStatus).toBe(PaymentVerificationStatus.VERIFIED);
      expect(res.sessionStatus).toBe(BrowserMonitorSessionStatus.VERIFIED);
      expect(res.shouldCloseBrowserSession).toBe(true);
      expect(queueService.enqueueDispatchPaymentWebhook).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'payment.paid' }),
      );
    });

    it('7. transitions PENDING -> FAILED on verified failure response', async () => {
      const { service, queueService } = createMocks();
      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          verified: true,
          data: { payment_status: 'FAILED' },
          status: { code: '05', message: 'Declined', tran_id: 'ABA-FAIL-1' },
        }),
        observedAt: new Date().toISOString(),
      });

      expect(res.paymentStatus).toBe(PaymentStatus.FAILED);
      expect(queueService.enqueueDispatchPaymentWebhook).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'payment.failed' }),
      );
    });

    it('10. prevents duplicate processing when payment is already PAID or verification event exists', async () => {
      const { service, tx } = createMocks({
        payment: { status: PaymentStatus.PAID },
      });
      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          verified: true,
          data: { payment_status: 'PAID', amount: '5.00', currency: 'USD' },
          status: { code: '00', tran_id: 'ABA-TRAN-1001' },
        }),
        observedAt: new Date().toISOString(),
      });
      expect(res.duplicate).toBe(true);
      expect(tx.paymentEvent.create).not.toHaveBeenCalled();
    });

    it('11. rejects amount mismatch and moves to REVIEW_REQUIRED', async () => {
      const { service, queueService } = createMocks();
      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          verified: true,
          data: { payment_status: 'PAID', amount: '1.00', currency: 'USD' },
          status: { code: '00', tran_id: 'ABA-MISMATCH-AMT' },
        }),
        observedAt: new Date().toISOString(),
      });
      expect(res.paymentStatus).toBe(PaymentStatus.REVIEW_REQUIRED);
      expect(res.verificationStatus).toBe(PaymentVerificationStatus.MISMATCH);
      expect(res.reason).toBe('AMOUNT_MISMATCH');
      expect(queueService.enqueueDispatchPaymentWebhook).not.toHaveBeenCalled();
    });

    it('12. rejects currency mismatch and moves to REVIEW_REQUIRED', async () => {
      const { service, queueService } = createMocks();
      const res = await service.verifyObservedAbaResponse({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        responseUrl: 'https://link.payway.com.kh/api/status',
        httpStatus: 200,
        rawBody: JSON.stringify({
          verified: true,
          data: { payment_status: 'PAID', amount: '5.00', currency: 'KHR' },
          status: { code: '00', tran_id: 'ABA-MISMATCH-CUR' },
        }),
        observedAt: new Date().toISOString(),
      });
      expect(res.paymentStatus).toBe(PaymentStatus.REVIEW_REQUIRED);
      expect(res.verificationStatus).toBe(PaymentVerificationStatus.MISMATCH);
      expect(res.reason).toBe('CURRENCY_MISMATCH');
      expect(queueService.enqueueDispatchPaymentWebhook).not.toHaveBeenCalled();
    });

    it('8 & 9. keeps payment PENDING and triggers reconciliation on browser session expiration or crash', async () => {
      const { service, tx, queueService } = createMocks();
      await service.handleBrowserSessionTimeoutOrCrash({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        status: 'EXPIRED',
        errorCode: 'BROWSER_MONITOR_SESSION_EXPIRED',
        errorMessage: 'Session timed out',
      });
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
      expect(queueService.enqueueReconcilePayment).toHaveBeenCalledWith(
        expect.objectContaining({ paymentId: 'pay_uuid_1' }),
      );

      await service.handleBrowserSessionTimeoutOrCrash({
        paymentId: 'pay_uuid_1',
        browserSessionId: 'bsess_1',
        status: 'ERROR',
        errorCode: 'BROWSER_PAGE_CRASHED',
        errorMessage: 'Page crashed',
      });
      expect(queueService.enqueueReconcilePayment).toHaveBeenCalledTimes(2);
    });
  });

  it('17. MonitoringQueueService deduplicates jobs and forwards failed jobs to DLQ', async () => {
    const add = jest.fn().mockResolvedValue({ id: 'job1' });
    const dlqAdd = jest.fn().mockResolvedValue({ id: 'dlq1' });
    const redis = {
      getQueue: jest.fn((name: string) =>
        name.includes('dead-letter') ? { add: dlqAdd } : { add },
      ),
    };
    const queueService = new MonitoringQueueService(redis as never);

    await queueService.enqueueStartPaymentMonitor({
      paymentId: 'pay_1',
      publicPaymentId: 'PAY-1',
      merchantId: 'm_1',
      browserSessionId: 'bs_1',
      checkoutUrl: 'https://link.payway.com.kh/ABAPAY123456',
      bankOrigin: 'https://link.payway.com.kh',
      amount: '5.00',
      currency: Currency.USD,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(add).toHaveBeenCalledWith(
      'START_PAYMENT_MONITOR',
      expect.any(Object),
      expect.objectContaining({
        jobId: 'monitor-pay_1-bs_1',
        attempts: 3,
      }),
    );

    await queueService.moveToDeadLetter({
      originalJobId: 'monitor-pay_1-bs_1',
      jobName: 'START_PAYMENT_MONITOR',
      payload: { paymentId: 'pay_1' },
      errorMessage: 'Browser crashed repeatedly',
      attemptsMade: 3,
    });
    expect(dlqAdd).toHaveBeenCalledTimes(1);
  });
});
