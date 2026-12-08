import { Currency, PaymentStatus, Prisma } from '@prisma/client';
import { computeCanonicalRequestHash } from './idempotency.service';
import { decimalsExactlyEqual, parseAndValidateAmount } from './money.util';
import {
  assertValidStateTransition,
  canTransitionPaymentStatus,
} from './payment-state-machine';

describe('Phase 5 Payment Engine Domain Primitives', () => {
  describe('parseAndValidateAmount', () => {
    it('validates USD (2 decimals) and KHR (integer) amounts without floating-point drift', () => {
      const usd = parseAndValidateAmount(5, Currency.USD);
      expect(usd.canonicalString).toBe('5.00');
      expect(usd.numericOutput).toBe(5);
      expect(usd.decimal.equals(new Prisma.Decimal('5.00'))).toBe(true);

      const usdCents = parseAndValidateAmount('19.99', Currency.USD);
      expect(usdCents.canonicalString).toBe('19.99');

      const khr = parseAndValidateAmount(20000, Currency.KHR);
      expect(khr.canonicalString).toBe('20000');
      expect(khr.numericOutput).toBe(20000);
    });

    it('rejects fractional KHR, excess USD precision, zero/negative, scientific notation, and out-of-bounds amounts', () => {
      expect(() => parseAndValidateAmount('2000.50', Currency.KHR)).toThrow(
        /fractional/,
      );
      expect(() => parseAndValidateAmount('5.009', Currency.USD)).toThrow(
        /2 decimal places/,
      );
      expect(() => parseAndValidateAmount(0, Currency.USD)).toThrow();
      expect(() => parseAndValidateAmount(-10, Currency.USD)).toThrow();
      expect(() => parseAndValidateAmount('1e3', Currency.USD)).toThrow();
      expect(() => parseAndValidateAmount(50, Currency.KHR)).toThrow(/between/);
      expect(() => parseAndValidateAmount(99999, Currency.USD)).toThrow(
        /between/,
      );
    });

    it('compares exact decimal strings safely', () => {
      expect(decimalsExactlyEqual(new Prisma.Decimal('5.00'), '5')).toBe(true);
      expect(decimalsExactlyEqual(new Prisma.Decimal('5.00'), '5.00')).toBe(
        true,
      );
      expect(decimalsExactlyEqual(new Prisma.Decimal('5.00'), '4.99')).toBe(
        false,
      );
    });
  });

  describe('PaymentStateMachine', () => {
    it('enforces legal transitions and blocks PAID without exact verified settlement evidence', () => {
      expect(
        canTransitionPaymentStatus(
          PaymentStatus.CREATING,
          PaymentStatus.PENDING,
        ),
      ).toBe(true);
      expect(
        canTransitionPaymentStatus(
          PaymentStatus.EXPIRED,
          PaymentStatus.REVIEW_REQUIRED,
        ),
      ).toBe(true);
      expect(
        canTransitionPaymentStatus(
          PaymentStatus.PAID,
          PaymentStatus.CANCELLED,
        ),
      ).toBe(false);

      // Missing evidence -> 422
      expect(() =>
        assertValidStateTransition({
          from: PaymentStatus.PENDING,
          to: PaymentStatus.PAID,
          expectedAmount: new Prisma.Decimal('5.00'),
          expectedCurrency: Currency.USD,
        }),
      ).toThrow(/without verified settlement evidence/);

      // Wrong currency -> 422
      expect(() =>
        assertValidStateTransition({
          from: PaymentStatus.PENDING,
          to: PaymentStatus.PAID,
          expectedAmount: new Prisma.Decimal('5.00'),
          expectedCurrency: Currency.USD,
          settlementEvidence: {
            verificationId: 'ver-1',
            observedAmount: '5.00',
            observedCurrency: 'KHR',
          },
        }),
      ).toThrow(/currency does not match/);

      // Wrong amount -> 422
      expect(() =>
        assertValidStateTransition({
          from: PaymentStatus.PENDING,
          to: PaymentStatus.PAID,
          expectedAmount: new Prisma.Decimal('5.00'),
          expectedCurrency: Currency.USD,
          settlementEvidence: {
            verificationId: 'ver-1',
            observedAmount: '4.50',
            observedCurrency: 'USD',
          },
        }),
      ).toThrow(/amount does not match/);

      // Valid exact settlement -> passes
      expect(() =>
        assertValidStateTransition({
          from: PaymentStatus.PENDING,
          to: PaymentStatus.PAID,
          expectedAmount: new Prisma.Decimal('5.00'),
          expectedCurrency: Currency.USD,
          settlementEvidence: {
            verificationId: 'ver-1',
            observedAmount: '5.00',
            observedCurrency: 'USD',
          },
        }),
      ).not.toThrow();
    });
  });

  describe('computeCanonicalRequestHash', () => {
    it('hashes equivalent objects deterministically regardless of key order', () => {
      const h1 = computeCanonicalRequestHash({
        amount: '5.00',
        currency: 'USD',
        reference_id: 'ORD-1',
      });
      const h2 = computeCanonicalRequestHash({
        reference_id: 'ORD-1',
        currency: 'USD',
        amount: '5.00',
      });
      const h3 = computeCanonicalRequestHash({
        reference_id: 'ORD-1',
        currency: 'USD',
        amount: '6.00',
      });

      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
    });
  });
});
