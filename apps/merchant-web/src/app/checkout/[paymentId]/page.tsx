'use client';

import { useParams } from 'next/navigation';
import * as React from 'react';
import { HostedCheckoutPageContainer } from '../../../components/checkout/checkout-session-view';

export default function HostedCheckoutPage(): React.ReactElement {
  const params = useParams<{ paymentId: string }>();
  const paymentId = params?.paymentId ?? '';
  return <HostedCheckoutPageContainer paymentId={paymentId} />;
}
