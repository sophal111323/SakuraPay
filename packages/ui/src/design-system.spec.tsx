import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  BentoCard,
  BentoGrid,
  Button,
  cn,
  DataTable,
  EmptyState,
  EnvironmentBadge,
  ErrorState,
  FormField,
  GlassCard,
  Input,
  MerchantStatusBadge,
  PaymentStatusBadge,
  SAKURAPAY_COLORS,
  sakuraPayTailwindPreset,
  Select,
  StatCard,
  StatCardSkeleton,
} from './index';

describe('@sakurapay/ui Design System', () => {
  it('enforces the exact SakuraPay color palette specification', () => {
    expect(SAKURAPAY_COLORS).toEqual({
      primaryPurple: '#7C3AED',
      deepPurple: '#5B21B6',
      lavender: '#EDE9FE',
      softPurple: '#F5F0FF',
      white: '#FFFFFF',
      background: '#FAF9FF',
      text: '#211B35',
      mutedText: '#817A95',
      success: '#16A34A',
      warning: '#F59E0B',
      danger: '#EF4444',
    });
    expect(sakuraPayTailwindPreset.theme.extend.colors.sakura.primary).toBe(
      '#7C3AED',
    );
  });

  it('merges Tailwind utility classes deterministically with cn()', () => {
    expect(cn('px-3 py-2', 'px-6')).toBe('py-2 px-6');
  });

  it('renders Button variants, loading state, and reduced-motion classes', () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" isLoading>
        Submit Payment
      </Button>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain('motion-reduce:transition-none');
    expect(html).toContain('Submit Payment');
  });

  it('renders accessible FormField, Input, and Select with validation alerts', () => {
    const html = renderToStaticMarkup(
      <FormField id="aba-url" label="ABA Link" required error="Invalid link domain">
        <Input id="aba-url" hasError defaultValue="http://bad" />
      </FormField>,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Invalid link domain');
    expect(html).toContain('aria-invalid="true"');

    const selectHtml = renderToStaticMarkup(
      <Select
        options={[
          { value: 'USD', label: 'US Dollar' },
          { value: 'KHR', label: 'Cambodian Riel' },
        ]}
        defaultValue="USD"
      />,
    );
    expect(selectHtml).toContain('Cambodian Riel');
  });

  it('renders all 7 PaymentStatusBadge and 4 MerchantStatusBadge states cleanly', () => {
    const statuses = [
      'CREATING',
      'PENDING',
      'PAID',
      'FAILED',
      'EXPIRED',
      'CANCELLED',
      'REVIEW_REQUIRED',
    ] as const;

    const paymentBadgesHtml = renderToStaticMarkup(
      <div>
        {statuses.map((s) => (
          <PaymentStatusBadge key={s} status={s} />
        ))}
        <MerchantStatusBadge status="PENDING" />
        <MerchantStatusBadge status="ACTIVE" />
        <MerchantStatusBadge status="SUSPENDED" />
        <MerchantStatusBadge status="REJECTED" />
        <EnvironmentBadge environment="LIVE" />
        <EnvironmentBadge environment="TEST" />
      </div>,
    );

    expect(paymentBadgesHtml).toContain('Review Required');
    expect(paymentBadgesHtml).toContain('Paid');
    expect(paymentBadgesHtml).toContain('Pending Review');
    expect(paymentBadgesHtml).toContain('Test Mode');
  });

  it('renders GlassCard, StatCard, BentoGrid, and BentoCard layout surfaces', () => {
    const html = renderToStaticMarkup(
      <BentoGrid>
        <BentoCard colSpan={8} title="Gateway Volume" eyebrow="Overview">
          <GlassCard tint="soft">
            <StatCard
              label="Total Volume"
              value="$1,250.00"
              trend={{ value: '+8.5%', direction: 'up' }}
            />
          </GlassCard>
        </BentoCard>
      </BentoGrid>,
    );

    expect(html).toContain('Gateway Volume');
    expect(html).toContain('$1,250.00');
    expect(html).toContain('backdrop-blur-xl');
  });

  it('renders DataTable rows, skeleton loading states, EmptyState, and ErrorState', () => {
    const columns = [
      { key: 'id', header: 'ID', render: (r: { id: string }) => r.id },
    ];

    const populatedHtml = renderToStaticMarkup(
      <DataTable
        columns={columns}
        data={[{ id: 'PAY-1001' }]}
        getRowKey={(r) => r.id}
      />,
    );
    expect(populatedHtml).toContain('PAY-1001');

    const emptyHtml = renderToStaticMarkup(
      <DataTable
        columns={columns}
        data={[]}
        getRowKey={(r) => r.id}
        emptyTitle="Nothing yet"
      />,
    );
    expect(emptyHtml).toContain('Nothing yet');

    const feedbackHtml = renderToStaticMarkup(
      <div>
        <StatCardSkeleton />
        <EmptyState title="No webhooks" description="Add an endpoint" />
        <ErrorState description="Timeout" requestId="req-123" />
      </div>,
    );
    expect(feedbackHtml).toContain('req-123');
    expect(feedbackHtml).toContain('role="alert"');
  });
});
