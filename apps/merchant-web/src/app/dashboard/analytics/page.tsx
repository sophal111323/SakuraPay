'use client';

import {
  BentoCard,
  BentoGrid,
  PageTransition,
  PaymentSuccessTrendChart,
  PaymentVolumeChart,
  StatCard,
  StatCardSkeleton,
  useSakuraLang,
} from '@sakurapay/ui';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { merchantApiFetch } from '../../../lib/merchant-client';

function AnalyticsInner(): React.ReactElement {
  const { environment } = useMerchantWorkspace();
  const { km } = useSakuraLang();
  const [data, setData] = React.useState<{
    kpis: {
      usdPaidVolume: string;
      khrPaidVolume: string;
      successRatePercent: number;
      totalPayments: number;
      reviewRequiredPayments: number;
    };
    volumeSeries: Array<{ label: string; amount: number }>;
    trendSeries: Array<{ label: string; paid: number; pendingOrFailed: number }>;
  } | null>(null);

  React.useEffect(() => {
    merchantApiFetch<NonNullable<typeof data>>(
      `/merchant/analytics?environment=${environment}`,
    )
      .then(setData)
      .catch(() => setData(null));
  }, [environment]);

  if (!data) {
    return (
      <div className="sakura-stagger-grid grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCardSkeleton />
        <StatCardSkeleton />
        <StatCardSkeleton />
      </div>
    );
  }

  return (
    <PageTransition className="space-y-6">
      <div className="sakura-stagger-grid grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label={km ? 'ទំហំទឹកប្រាក់ USD បានផ្ទៀងផ្ទាត់' : 'USD Verified Volume'}
          value={`$${data.kpis.usdPaidVolume}`}
          subtitle={km ? `មុខងារ ${environment}` : `${environment} mode`}
        />
        <StatCard
          label={km ? 'ទំហំទឹកប្រាក់ KHR បានផ្ទៀងផ្ទាត់' : 'KHR Verified Volume'}
          value={`៛${Number(data.kpis.khrPaidVolume).toLocaleString()}`}
          subtitle={km ? `មុខងារ ${environment}` : `${environment} mode`}
        />
        <StatCard
          label={km ? 'អត្រាជោគជ័យ (Conversion)' : 'Conversion Rate'}
          value={`${data.kpis.successRatePercent}%`}
          subtitle={km ? `${data.kpis.reviewRequiredPayments} វគ្គត្រូវការត្រួតពិនិត្យ` : `${data.kpis.reviewRequiredPayments} sessions flagged for review`}
        />
      </div>

      <BentoGrid>
        <BentoCard
          colSpan={7}
          title={km ? 'ទិដ្ឋភាពទំហំទូទាត់ ៧ ថ្ងៃ' : '7-Day Volume Trajectory'}
          description={km ? 'ទំហំប្រាក់ទូទាត់ប្រចាំថ្ងៃគិតជា USD។' : 'Daily verified settlement volume in USD equivalent.'}
        >
          <PaymentVolumeChart data={data.volumeSeries} />
        </BentoCard>
        <BentoCard
          colSpan={5}
          tint="soft"
          title={km ? 'ការវិភាគការទូទាត់ប្រចាំថ្ងៃ' : 'Daily Settlement Breakdown'}
          description={km ? 'ប្រៀបធៀប PAID និងកំពុងរង់ចាំ/មិនទាន់ផ្ទៀងផ្ទាត់។' : 'Verified PAID vs unverified/pending requests.'}
        >
          <PaymentSuccessTrendChart data={data.trendSeries} />
        </BentoCard>
      </BentoGrid>
    </PageTransition>
  );
}

export default function MerchantAnalyticsPage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ស្ថិតិ និងការវិភាគ' : 'Analytics'}
      pageSubtitle={km ? 'ការបែងចែកតាមរូបិយប័ណ្ណ អត្រាបំប្លែង និងនិន្នាការ ៧ ថ្ងៃ។' : 'Currency breakdown, settlement conversion, and 7-day volume trends.'}
    >
      <AnalyticsInner />
    </MerchantWorkspaceShell>
  );
}
