import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { Currency, PaymentStatus, Prisma } from '@prisma/client';
import { decimalsExactlyEqual } from './money.util';

const ALLOWED_TRANSITIONS: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  [PaymentStatus.CREATING]: [PaymentStatus.PENDING, PaymentStatus.FAILED],
  [PaymentStatus.PENDING]: [
    PaymentStatus.PAID,
    PaymentStatus.FAILED,
    PaymentStatus.EXPIRED,
    PaymentStatus.CANCELLED,
    PaymentStatus.REVIEW_REQUIRED,
    PaymentStatus.UNKNOWN,
  ],
  [PaymentStatus.EXPIRED]: [PaymentStatus.REVIEW_REQUIRED, PaymentStatus.UNKNOWN],
  [PaymentStatus.REVIEW_REQUIRED]: [
    PaymentStatus.PAID,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
  ],
  [PaymentStatus.UNKNOWN]: [
    PaymentStatus.PAID,
    PaymentStatus.FAILED,
    PaymentStatus.EXPIRED,
    PaymentStatus.CANCELLED,
    PaymentStatus.REVIEW_REQUIRED,
  ],
  [PaymentStatus.PAID]: [],
  [PaymentStatus.FAILED]: [],
  [PaymentStatus.CANCELLED]: [],
};

export interface VerifiedSettlementEvidence {
  readonly verificationId: string;
  readonly observedAmount: string;
  readonly observedCurrency: string;
}

export function canTransitionPaymentStatus(
  from: PaymentStatus,
  to: PaymentStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidStateTransition(params: {
  from: PaymentStatus;
  to: PaymentStatus;
  expectedAmount: Prisma.Decimal;
  expectedCurrency: Currency;
  settlementEvidence?: VerifiedSettlementEvidence;
}): void {
  const { from, to, expectedAmount, expectedCurrency, settlementEvidence } =
    params;

  if (!canTransitionPaymentStatus(from, to)) {
    throw new ConflictException(
      `Illegal payment state transition from ${from} to ${to}`,
    );
  }

  if (to === PaymentStatus.PAID) {
    if (!settlementEvidence) {
      throw new UnprocessableEntityException(
        'Cannot transition payment to PAID without verified settlement evidence',
      );
    }

    if (
      settlementEvidence.observedCurrency.trim().toUpperCase() !==
      expectedCurrency
    ) {
      throw new UnprocessableEntityException(
        'Observed settlement currency does not match payment currency',
      );
    }

    if (
      !decimalsExactlyEqual(expectedAmount, settlementEvidence.observedAmount)
    ) {
      throw new UnprocessableEntityException(
        'Observed settlement amount does not match exact payment amount',
      );
    }
  }
}

export function mapStatusToEventType(status: PaymentStatus): string {
  switch (status) {
    case PaymentStatus.CREATING:
      return 'payment.creating';
    case PaymentStatus.PENDING:
      return 'payment.pending';
    case PaymentStatus.PAID:
      return 'payment.completed';
    case PaymentStatus.FAILED:
      return 'payment.failed';
    case PaymentStatus.EXPIRED:
      return 'payment.expired';
    case PaymentStatus.CANCELLED:
      return 'payment.cancelled';
    case PaymentStatus.REVIEW_REQUIRED:
      return 'payment.review_required';
    case PaymentStatus.UNKNOWN:
      return 'payment.unknown';
  }
}
