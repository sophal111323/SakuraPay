'use client';

import {
  DashboardShell,
  EnvironmentBadge,
  MerchantStatusBadge,
  Skeleton,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import {
  clearMerchantTokens,
  getStoredGatewayEnv,
  getStoredMerchantTokens,
  merchantApiFetch,
  setStoredGatewayEnv,
} from '../../lib/merchant-client';
import { useMerchantRealtimeEvents } from '../../lib/use-realtime-payments';
import { getMerchantNavSections, renderNextNavLink } from '../merchant-nav';

export interface MerchantSessionContextValue {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly fullName: string;
    readonly phone: string | null;
  };
  readonly merchant: {
    readonly id: string;
    readonly businessName: string;
    readonly slug: string;
    readonly status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
    readonly defaultCurrency: 'USD' | 'KHR';
  };
  readonly role: string;
  readonly environment: 'LIVE' | 'TEST';
  readonly setEnvironment: (env: 'LIVE' | 'TEST') => void;
  readonly refreshMe: () => Promise<void>;
}

const MerchantWorkspaceContext =
  React.createContext<MerchantSessionContextValue | null>(null);

export function useMerchantWorkspace(): MerchantSessionContextValue {
  const ctx = React.useContext(MerchantWorkspaceContext);
  if (!ctx) {
    throw new Error(
      'useMerchantWorkspace must be used inside MerchantWorkspaceShell',
    );
  }
  return ctx;
}

export function MerchantWorkspaceShell({
  pageTitle,
  pageSubtitle,
  headerActions,
  onSearchChange,
  children,
}: {
  readonly pageTitle: string;
  readonly pageSubtitle?: string;
  readonly headerActions?: React.ReactNode;
  readonly onSearchChange?: (q: string) => void;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const pathname = usePathname() ?? '/dashboard';
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [environment, setEnvironmentState] = React.useState<'LIVE' | 'TEST'>(
    'TEST',
  );
  const [meData, setMeData] = React.useState<{
    user: MerchantSessionContextValue['user'];
    merchant: MerchantSessionContextValue['merchant'];
    role: string;
  } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const { connected: realtimeConnected } = useMerchantRealtimeEvents();

  const loadMe = React.useCallback(async () => {
    const { accessToken } = getStoredMerchantTokens();
    if (!accessToken) {
      router.replace('/login');
      return;
    }
    try {
      const data = await merchantApiFetch<{
        user: MerchantSessionContextValue['user'];
        merchant: MerchantSessionContextValue['merchant'];
        role: string;
      }>('/auth/merchant/me');
      setMeData(data);
    } catch {
      clearMerchantTokens();
      router.replace('/login');
    } finally {
      setLoading(false);
    }
  }, [router]);

  React.useEffect(() => {
    setEnvironmentState(getStoredGatewayEnv());
    void loadMe();
  }, [loadMe]);

  const handleEnvChange = React.useCallback(
    (nextEnv: 'LIVE' | 'TEST') => {
      setEnvironmentState(nextEnv);
      setStoredGatewayEnv(nextEnv);
      pushToast({
        title: km
          ? `បានប្តូរទៅមុខងារ ${nextEnv === 'LIVE' ? 'ផ្ទាល់ (LIVE)' : 'សាកល្បង (TEST)'}`
          : `Switched to ${nextEnv} Mode`,
        description:
          nextEnv === 'LIVE'
            ? km
              ? 'កំពុងបង្ហាញការកំណត់ និងប្រតិបត្តិការពិតប្រាកដរបស់អាជីវករ។'
              : 'Viewing live merchant configuration and transactions.'
            : km
              ? 'កំពុងបង្ហាញការកំណត់ និងប្រតិបត្តិការសាកល្បង (Sandbox TEST)។'
              : 'Viewing sandbox TEST configuration and transactions.',
        variant: nextEnv === 'LIVE' ? 'success' : 'info',
      });
    },
    [km, pushToast],
  );

  const handleLogout = React.useCallback(async () => {
    await merchantApiFetch('/auth/merchant/logout', { method: 'POST' }).catch(
      () => undefined,
    );
    clearMerchantTokens();
    router.replace('/login');
  }, [router]);

  if (loading || !meData) {
    return (
      <div className="min-h-screen bg-sakura-bg p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <Skeleton className="h-12 w-72" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Skeleton className="h-28 w-full rounded-3xl" />
            <Skeleton className="h-28 w-full rounded-3xl" />
            <Skeleton className="h-28 w-full rounded-3xl" />
            <Skeleton className="h-28 w-full rounded-3xl" />
          </div>
          <Skeleton className="h-80 w-full rounded-3xl" />
        </div>
      </div>
    );
  }

  const ctxValue: MerchantSessionContextValue = {
    user: meData.user,
    merchant: meData.merchant,
    role: meData.role,
    environment,
    setEnvironment: handleEnvChange,
    refreshMe: loadMe,
  };

  return (
    <MerchantWorkspaceContext.Provider value={ctxValue}>
      <DashboardShell
        sections={getMerchantNavSections(km)}
        activeHref={pathname}
        brandSubtitle={km ? 'វិបផតថលអាជីវករ' : 'Merchant Portal'}
        brandBadge="KH"
        renderLink={renderNextNavLink}
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        environment={environment}
        onEnvironmentChange={handleEnvChange}
        onSearchChange={onSearchChange}
        userDisplayName={meData.merchant.businessName}
        userRoleLabel={`${meData.user.fullName} · ${meData.role}`}
        headerActions={
          <div className="flex items-center gap-2.5">
            {realtimeConnected && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sakura-primary/20 bg-white/85 px-3 py-1 text-[11px] font-semibold text-sakura-deep shadow-sm backdrop-blur-md">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sakura-success" />
                {km ? 'ផ្ទាល់ (Live)' : 'Live'}
              </span>
            )}
            {headerActions}
          </div>
        }
        userMenuItems={[
          {
            id: 'profile',
            label: km ? 'ប្រវត្តិរូបអាជីវករ' : 'Merchant Profile',
            onSelect: () => router.push('/dashboard/profile'),
          },
          {
            id: 'security',
            label: km ? 'សុវត្ថិភាព និងសម័យចូល' : 'Security & Sessions',
            onSelect: () => router.push('/dashboard/security'),
          },
          {
            id: 'logout',
            label: km ? 'ចាកចេញ' : 'Sign Out',
            variant: 'danger',
            onSelect: () => void handleLogout(),
          },
        ]}
        footerSlot={
          <div className="space-y-2 rounded-2xl border border-sakura-primary/12 bg-sakura-soft/75 p-3">
            <div className="flex items-center justify-between gap-2">
              <MerchantStatusBadge status={meData.merchant.status} />
              <EnvironmentBadge environment={environment} />
            </div>
            <p className="truncate text-[11px] text-sakura-muted">
              {meData.user.email}
            </p>
          </div>
        }
      >
        {children}
      </DashboardShell>
    </MerchantWorkspaceContext.Provider>
  );
}
