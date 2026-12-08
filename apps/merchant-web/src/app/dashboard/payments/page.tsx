'use client';

import {
  BentoCard,
  BentoGrid,
  Button,
  DataTable,
  type DataTableColumn,
  FormField,
  GlassCard,
  Input,
  Modal,
  PageTransition,
  PaymentStatusBadge,
  Select,
  StatCard,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { Activity, ArrowUpRight, CheckCircle2, Clock, Eye, Plus, ShieldAlert } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { formatCheckoutMoney } from '../../../lib/checkout-utils';
import { merchantApiFetch } from '../../../lib/merchant-client';
import { useMerchantRealtimeEvents } from '../../../lib/use-realtime-payments';

interface PaymentRecord {
  id: string;
  payment_id: string;
  reference_id: string;
  amount: number;
  amount_decimal: string;
  currency: 'USD' | 'KHR';
  description: string | null;
  provider: string;
  aba_tran_id?: string | null;
  verification_status?: string;
  browser_session_id?: string | null;
  status: string;
  checkout_url: string | null;
  created_at: string;
}

interface PaymentMonitoringDetail {
  payment_id: string;
  reference_id: string;
  payment_status: string;
  verification_status: string;
  aba_tran_id: string | null;
  browser_session_id: string | null;
  monitoring_status: string | null;
  webhook_delivery_status: string | null;
  webhook_attempt_count: number;
  last_event_type: string | null;
  last_checked_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  monitoring_error: string | null;
  monitoring_error_message: string | null;
  sanitized_evidence: Record<string, unknown> | null;
}

interface PaymentHistoryDetail {
  payment: PaymentRecord;
  attempts: Array<{
    id: string;
    attemptNumber: number;
    provider: string;
    status: string;
    errorCode: string | null;
  }>;
  events: Array<{
    id: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string;
    createdAt: string;
  }>;
}

function PaymentsPageInner(): React.ReactElement {
  const { environment } = useMerchantWorkspace();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [items, setItems] = React.useState<PaymentRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('');
  const [currencyFilter, setCurrencyFilter] = React.useState('');
  const [fromDate, setFromDate] = React.useState('');
  const [toDate, setToDate] = React.useState('');

  // Create payment modal
  const [createOpen, setCreateOpen] = React.useState(false);
  const [amount, setAmount] = React.useState('5.00');
  const [currency, setCurrency] = React.useState<'USD' | 'KHR'>('USD');
  const [referenceId, setReferenceId] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [creating, setCreating] = React.useState(false);

  // Payment Detail modal
  const [selectedDetail, setSelectedDetail] =
    React.useState<PaymentHistoryDetail | null>(null);
  const [selectedMonitoring, setSelectedMonitoring] =
    React.useState<PaymentMonitoringDetail | null>(null);

  const loadPayments = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ environment });
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (currencyFilter) qs.set('currency', currencyFilter);
      if (fromDate) qs.set('from', new Date(fromDate).toISOString());
      if (toDate) qs.set('to', new Date(`${toDate}T23:59:59.999Z`).toISOString());

      const res = await merchantApiFetch<{ items: PaymentRecord[] }>(
        `/payments?${qs.toString()}`,
      );
      setItems(res.items);
    } catch (err) {
      pushToast({
        title: km ? 'មិនអាចផ្ទុកការបង់ប្រាក់បានទេ' : 'Unable to load payments',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    } finally {
      setLoading(false);
    }
  }, [
    environment,
    search,
    statusFilter,
    currencyFilter,
    fromDate,
    toDate,
    km,
    pushToast,
  ]);

  React.useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  useMerchantRealtimeEvents(
    React.useCallback(() => {
      void loadPayments();
      const pid = selectedDetail?.payment.payment_id;
      if (!pid) return;
      void Promise.all([
        merchantApiFetch<PaymentHistoryDetail>(
          `/payments/${encodeURIComponent(pid)}/events`,
        ),
        merchantApiFetch<PaymentMonitoringDetail>(
          `/payments/${encodeURIComponent(pid)}/monitoring`,
        ).catch(() => null),
      ])
        .then(([detail, monitoring]) => {
          setSelectedDetail(detail);
          setSelectedMonitoring(monitoring);
        })
        .catch(() => undefined);
    }, [loadPayments, selectedDetail?.payment.payment_id]),
  );

  const openDetailModal = async (paymentId: string) => {
    try {
      const [detail, monitoring] = await Promise.all([
        merchantApiFetch<PaymentHistoryDetail>(
          `/payments/${encodeURIComponent(paymentId)}/events`,
        ),
        merchantApiFetch<PaymentMonitoringDetail>(
          `/payments/${encodeURIComponent(paymentId)}/monitoring`,
        ).catch(() => null),
      ]);
      setSelectedDetail(detail);
      setSelectedMonitoring(monitoring);
    } catch (err) {
      pushToast({
        title: km ? 'មិនអាចផ្ទុកព័ត៌មានលម្អិតបានទេ' : 'Failed to load payment details',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const createInFlight = React.useRef(false);
  const createRequest = React.useRef<{ fingerprint: string; key: string; referenceId: string } | null>(null);

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createInFlight.current) return;
    createInFlight.current = true;
    setCreating(true);
    const fingerprint = JSON.stringify([environment, amount, currency, referenceId, description]);
    const paymentRequest = createRequest.current?.fingerprint === fingerprint
      ? createRequest.current
      : { fingerprint, key: crypto.randomUUID(), referenceId: referenceId.trim() || 'ORD-' + crypto.randomUUID() };
    createRequest.current = paymentRequest;
    try {
      const created = await merchantApiFetch<PaymentRecord>('/payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': paymentRequest.key },
        body: JSON.stringify({
          amount,
          currency,
          reference_id: paymentRequest.referenceId,
          description: description || undefined,
          environment,
        }),
      });
      createRequest.current = null;
      setCreateOpen(false);
      setReferenceId('');
      setDescription('');
      pushToast({
        title:
          created.status === 'FAILED'
            ? km
              ? 'អ្នកផ្តល់សេវាមិនអាចបង្កើតវគ្គទូទាត់បានទេ'
              : 'Payment provider could not create a session'
            : km
              ? `បានបង្កើត ${created.payment_id}`
              : `Created ${created.payment_id}`,
        description: `${created.payment_id} · ${created.status}`,
        variant: created.status === 'FAILED' ? 'danger' : 'success',
      });
      void loadPayments();
    } catch (err) {
      pushToast({
        title: km ? 'បង្កើតការបង់ប្រាក់បរាជ័យ' : 'Payment creation failed',
        description:
          err instanceof Error
            ? err.message
            : km
              ? 'សូមពិនិត្យការកំណត់អ្នកផ្តល់សេវា'
              : 'Check provider settings',
        variant: 'danger',
      });
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  };

  const handleSimulateSandbox = async (paymentId: string, status: string) => {
    try {
      await merchantApiFetch('/merchant/mock-provider/simulate-callback', {
        method: 'POST',
        body: JSON.stringify({ paymentId, status }),
      });
      pushToast({
        title: `Simulated signed ${status} callback`,
        variant: 'success',
      });
      await openDetailModal(paymentId);
      void loadPayments();
    } catch (err) {
      pushToast({
        title: 'Sandbox callback simulation failed',
        description: err instanceof Error ? err.message : 'Error',
        variant: 'danger',
      });
    }
  };

  const columns: readonly DataTableColumn<PaymentRecord>[] = [
    {
      key: 'payment_id',
      header: km ? 'លេខសម្គាល់ការបង់ប្រាក់' : 'Payment ID',
      render: (r) => (
        <span className="font-mono text-xs font-semibold text-sakura-deep">
          {r.payment_id}
        </span>
      ),
    },
    {
      key: 'reference_id',
      header: km ? 'លេខយោង Order' : 'Reference ID',
      render: (r) => <span className="font-mono text-xs">{r.reference_id}</span>,
    },
    {
      key: 'amount',
      header: km ? 'ចំនួនទឹកប្រាក់' : 'Amount',
      render: (r) => (
        <span className="font-semibold">
          {formatCheckoutMoney(r.amount_decimal, r.currency)} {r.currency}
        </span>
      ),
    },
    {
      key: 'provider',
      header: km ? 'អ្នកផ្តល់សេវា' : 'Provider',
      render: (r) => <span className="text-xs text-sakura-muted">{r.provider}</span>,
    },
    {
      key: 'status',
      header: km ? 'ស្ថានភាព' : 'Status',
      render: (r) => <PaymentStatusBadge status={r.status} />,
    },
    {
      key: 'actions',
      header: km ? 'ពិនិត្យ' : 'Inspect',
      align: 'right',
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Eye className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void openDetailModal(r.payment_id)}
          >
            {km ? 'មើលរហ័ស' : 'Modal'}
          </Button>
          <Link href={`/dashboard/payments/${r.payment_id}`}>
            <Button size="sm" variant="outline">
              {km ? 'លម្អិត' : 'Details'}
            </Button>
          </Link>
        </div>
      ),
    },
  ];

  const paidCount = items.filter((p) => p.status === 'PAID').length;
  const pendingCount = items.filter((p) => p.status === 'PENDING').length;
  const reviewCount = items.filter(
    (p) => p.status === 'UNKNOWN' || p.status === 'REVIEW_REQUIRED',
  ).length;

  return (
    <PageTransition className="space-y-6">
      <BentoGrid>
        <BentoCard
          colSpan={3}
          tint="soft"
          eyebrow={km ? `តភ្ជាប់ផ្ទាល់ (${environment})` : `${environment} Live Stream`}
          title={km ? 'ប្រតិបត្តិការសរុប' : 'Visible Sessions'}
          icon={<Activity className="h-4 w-4" aria-hidden="true" />}
        >
          <p className="mt-1 text-3xl font-bold tracking-tight text-sakura-text">
            {items.length}
          </p>
        </BentoCard>
        <BentoCard
          colSpan={3}
          tint="lavender"
          eyebrow={km ? 'ផ្ទៀងផ្ទាត់ពេលវេលាពិត' : 'Realtime Settlement'}
          title={km ? 'បានបង់ប្រាក់ជោគជ័យ' : 'Verified Paid'}
          icon={<CheckCircle2 className="h-4 w-4 text-sakura-success" aria-hidden="true" />}
        >
          <p className="mt-1 text-3xl font-bold tracking-tight text-sakura-success">
            {paidCount}
          </p>
        </BentoCard>
        <BentoCard
          colSpan={3}
          tint="white"
          eyebrow={km ? 'កំពុងតាមដាន' : 'Active Monitoring'}
          title={km ? 'កំពុងរង់ចាំ' : 'Pending'}
          icon={<Clock className="h-4 w-4" aria-hidden="true" />}
        >
          <p className="mt-1 text-3xl font-bold tracking-tight text-sakura-deep">
            {pendingCount}
          </p>
        </BentoCard>
        <BentoCard
          colSpan={3}
          tint="soft"
          eyebrow={km ? 'ត្រូវការពិនិត្យ' : 'Needs Attention'}
          title={km ? 'រង់ចាំផ្ទៀងផ្ទាត់ / មិនស្គាល់' : 'Review / Unknown'}
          icon={<ShieldAlert className="h-4 w-4 text-sakura-warning" aria-hidden="true" />}
        >
          <p className="mt-1 text-3xl font-bold tracking-tight text-sakura-warning">
            {reviewCount}
          </p>
        </BentoCard>
      </BentoGrid>

      <GlassCard padding="md" tint="soft">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Input
            placeholder={km ? 'ស្វែងរក PAY-... ឬ លេខយោង...' : 'Search PAY-... or Reference...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: '', label: km ? 'ស្ថានភាពទាំងអស់' : 'All Statuses' },
              { value: 'PENDING', label: km ? 'កំពុងរង់ចាំ (Pending)' : 'Pending' },
              { value: 'PAID', label: km ? 'បានបង់ជោគជ័យ (Paid)' : 'Paid' },
              { value: 'FAILED', label: km ? 'បរាជ័យ (Failed)' : 'Failed' },
              { value: 'EXPIRED', label: km ? 'ផុតកំណត់ (Expired)' : 'Expired' },
              { value: 'UNKNOWN', label: km ? 'មិនទាន់ផ្ទៀងផ្ទាត់ (Unknown)' : 'Unknown' },
              { value: 'REVIEW_REQUIRED', label: km ? 'ត្រូវការត្រួតពិនិត្យ' : 'Review Required' },
              { value: 'CANCELLED', label: km ? 'បានបោះបង់' : 'Cancelled' },
            ]}
          />
          <Select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            options={[
              { value: '', label: km ? 'រូបិយប័ណ្ណទាំងអស់' : 'All Currencies' },
              { value: 'USD', label: 'USD ($)' },
              { value: 'KHR', label: 'KHR (៛)' },
            ]}
          />
          <Input
            type="date"
            aria-label="Start date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            type="date"
            aria-label="End date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>
        <div className="mt-4 flex justify-end">
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
            onClick={() => setCreateOpen(true)}
          >
            {km ? 'បង្កើតការបង់ប្រាក់ថ្មី' : 'Create Payment Session'}
          </Button>
        </div>
      </GlassCard>

      <DataTable
        columns={columns}
        data={items}
        isLoading={loading}
        getRowKey={(r) => r.payment_id}
        emptyTitle={km ? 'មិនមានប្រតិបត្តិការត្រូវគ្នាទេ' : 'No matching payment sessions'}
        emptyDescription={km ? 'សូមផ្លាស់ប្តូរការស្វែងរក ឬបង្កើតការបង់ប្រាក់ថ្មី។' : 'Adjust your search/date filters or create a new payment request.'}
      />

      {/* Create Payment Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={km ? `បង្កើតការបង់ប្រាក់ (${environment})` : `Create ${environment} Payment Session`}
        description={km ? 'បង្កើតសំណើបង់ប្រាក់ដោយប្រើអ្នកផ្តល់សេវាដែលបានបើកដំណើរការ។' : 'Creates an idempotent payment request using your enabled provider.'}
      >
        <form onSubmit={handleCreatePayment} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="pay-amt" label={km ? 'ចំនួនទឹកប្រាក់' : 'Amount'} required>
              <Input
                id="pay-amt"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </FormField>
            <FormField id="pay-cur" label={km ? 'រូបិយប័ណ្ណ' : 'Currency'} required>
              <Select
                id="pay-cur"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as 'USD' | 'KHR')}
                options={[
                  { value: 'USD', label: 'USD ($)' },
                  { value: 'KHR', label: 'KHR (៛)' },
                ]}
              />
            </FormField>
          </div>
          <FormField
            id="pay-ref"
            label={km ? 'លេខយោង Order (Reference ID)' : 'Order Reference ID'}
            optionalLabel={km ? 'បង្កើតស្វ័យប្រវត្តិបើទទេ' : 'Auto-generated if blank'}
          >
            <Input
              id="pay-ref"
              placeholder="ORDER-1001"
              value={referenceId}
              onChange={(e) => setReferenceId(e.target.value)}
            />
          </FormField>
          <FormField
            id="pay-desc"
            label={km ? 'ការពិពណ៌នា' : 'Description'}
            optionalLabel={km ? 'ជាជម្រើស' : 'Optional'}
          >
            <Input
              id="pay-desc"
              placeholder={km ? 'បញ្ចូលទឹកប្រាក់ ឬវិក្កយបត្រ' : 'Digital voucher or invoice'}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </FormField>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => setCreateOpen(false)} className="w-full sm:w-auto">
              {km ? 'បោះបង់' : 'Cancel'}
            </Button>
            <Button type="submit" variant="primary" isLoading={creating} className="w-full sm:w-auto">
              {km ? 'បង្កើតវគ្គទូទាត់' : 'Create Session'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Payment Detail Modal */}
      <Modal
        open={Boolean(selectedDetail)}
        onClose={() => setSelectedDetail(null)}
        size="lg"
        title={
          selectedDetail
            ? `${km ? 'ការបង់ប្រាក់' : 'Payment'} ${selectedDetail.payment.payment_id}`
            : km
              ? 'ព័ត៌មានលម្អិតការបង់ប្រាក់'
              : 'Payment Details'
        }
        description={
          selectedDetail
            ? `${km ? 'លេខយោង' : 'Reference'}: ${selectedDetail.payment.reference_id} · ${km ? 'អ្នកផ្តល់សេវា' : 'Provider'}: ${selectedDetail.payment.provider}`
            : undefined
        }
      >
        {selectedDetail && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sakura-soft/75 p-4">
              <div>
                <p className="text-sakura-muted">{km ? 'ចំនួនទឹកប្រាក់' : 'Amount'}</p>
                <p className="text-xl font-bold text-sakura-text">
                  {formatCheckoutMoney(
                    selectedDetail.payment.amount_decimal,
                    selectedDetail.payment.currency,
                  )}{' '}
                  {selectedDetail.payment.currency}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <PaymentStatusBadge status={selectedDetail.payment.status} />
                {selectedDetail.payment.status === 'PENDING' && (
                  <Link
                    href={`/checkout/${selectedDetail.payment.payment_id}`}
                    target="_blank"
                  >
                    <Button
                      size="sm"
                      variant="secondary"
                      rightIcon={
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      }
                    >
                      {km ? 'ទំព័រទូទាត់ (Checkout)' : 'Hosted Checkout'}
                    </Button>
                  </Link>
                )}
              </div>
            </div>

            {environment === 'TEST' &&
              selectedDetail.payment.provider === 'MOCK' &&
              selectedDetail.payment.status === 'PENDING' && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sakura-primary/15 bg-white p-3.5">
                  <span className="font-medium text-sakura-text">
                    {km ? 'តេស្តក្លែងធ្វើ Sandbox:' : 'Sandbox Verification Simulator:'}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        void handleSimulateSandbox(
                          selectedDetail.payment.payment_id,
                          'PAID',
                        )
                      }
                    >
                      {km ? 'ក្លែងធ្វើ PAID' : 'Simulate Signed PAID'}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        void handleSimulateSandbox(
                          selectedDetail.payment.payment_id,
                          'FAILED',
                        )
                      }
                    >
                      {km ? 'ក្លែងធ្វើ FAILED' : 'Simulate FAILED'}
                    </Button>
                  </div>
                </div>
              )}

            <div>
              <h4 className="mb-2 font-semibold text-sakura-text">
                {km ? 'ការតាមដានកម្មវិធី Browser និងការផ្ទៀងផ្ទាត់' : 'Browser Monitoring & Verification'}
              </h4>
              <div className="grid grid-cols-2 gap-2 rounded-2xl border border-sakura-primary/15 bg-white p-3 text-xs">
                <div>
                  <span className="text-sakura-muted">{km ? 'ការផ្ទៀងផ្ទាត់:' : 'Verification:'}</span>{' '}
                  <span className="font-mono font-semibold">
                    {selectedMonitoring?.verification_status ??
                      selectedDetail.payment.verification_status ??
                      'UNVERIFIED'}
                  </span>
                </div>
                <div>
                  <span className="text-sakura-muted">{km ? 'ស្ថានភាព Browser:' : 'Browser Session:'}</span>{' '}
                  <span className="font-mono font-semibold">
                    {selectedMonitoring?.monitoring_status ?? 'NONE'}
                  </span>
                </div>
                <div>
                  <span className="text-sakura-muted">{km ? 'លេខ ABA Tran ID:' : 'ABA Tran ID:'}</span>{' '}
                  <span className="font-mono">
                    {selectedMonitoring?.aba_tran_id ??
                      selectedDetail.payment.aba_tran_id ??
                      '—'}
                  </span>
                </div>
                <div>
                  <span className="text-sakura-muted">{km ? 'សកម្មភាពចុងក្រោយ:' : 'Last Activity:'}</span>{' '}
                  <span>
                    {selectedMonitoring?.last_checked_at
                      ? new Date(
                          selectedMonitoring.last_checked_at,
                        ).toLocaleString()
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-sakura-muted">{km ? 'ស្ថានភាព Webhook:' : 'Webhook Delivery:'}</span>{' '}
                  <span className="font-mono font-semibold">
                    {selectedMonitoring?.webhook_delivery_status ?? 'NONE'}
                  </span>
                </div>
                {selectedMonitoring?.monitoring_error && (
                  <div className="col-span-2 text-sakura-danger">
                    Error: {selectedMonitoring.monitoring_error}
                    {selectedMonitoring.monitoring_error_message
                      ? ` — ${selectedMonitoring.monitoring_error_message}`
                      : ''}
                  </div>
                )}
              </div>
              {selectedMonitoring?.sanitized_evidence && (
                <pre className="mt-2 max-h-32 overflow-auto rounded-xl border border-sakura-primary/10 bg-slate-50 p-2 font-mono text-[11px] text-slate-700">
                  {JSON.stringify(selectedMonitoring.sanitized_evidence, null, 2)}
                </pre>
              )}
            </div>

            <div>
              <h4 className="mb-2 font-semibold text-sakura-text">
                {km
                  ? `លំដាប់ការផ្លាស់ប្តូរស្ថានភាព (${selectedDetail.events.length})`
                  : `State Transition Timeline (${selectedDetail.events.length})`}
              </h4>
              <div className="space-y-1.5">
                {selectedDetail.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-center justify-between rounded-xl border border-sakura-primary/10 px-3 py-2"
                  >
                    <span className="font-mono font-medium text-sakura-deep">
                      {ev.eventType} ({ev.fromStatus ?? 'INIT'} → {ev.toStatus})
                    </span>
                    <span className="text-sakura-muted">
                      {new Date(ev.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </PageTransition>
  );
}

export default function MerchantPaymentsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ការបង់ប្រាក់' : 'Payments'}
      pageSubtitle={km ? 'ស្វែងរក ច្រោះ បង្កើត និងពិនិត្យសំណើទូទាត់របស់អាជីវករ។' : 'Search, filter, create, and inspect merchant payment requests.'}
    >
      <PaymentsPageInner />
    </MerchantWorkspaceShell>
  );
}
