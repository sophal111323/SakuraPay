'use client';

import { DashboardShell, Skeleton, StatusBadge, useSakuraLang } from '@sakurapay/ui';
import { usePathname, useRouter } from 'next/navigation';
import * as React from 'react';
import {
  adminApiFetch,
  clearAdminTokens,
  getStoredAdminTokens,
} from '../lib/admin-client';
import { getAdminNavSections, renderAdminNavLink } from './admin-nav';

export interface AdminUserProfile {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly role: string;
}

const AdminContext = React.createContext<AdminUserProfile | null>(null);

export function useAdminProfile(): AdminUserProfile {
  const ctx = React.useContext(AdminContext);
  if (!ctx) {
    throw new Error('useAdminProfile must be used inside AdminWorkspaceShell');
  }
  return ctx;
}

export function AdminWorkspaceShell({
  pageTitle,
  pageSubtitle,
  headerActions,
  children,
}: {
  readonly pageTitle: string;
  readonly pageSubtitle?: string;
  readonly headerActions?: React.ReactNode;
  readonly children: React.ReactNode;
}): React.ReactElement {
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const { km } = useSakuraLang();
  const [admin, setAdmin] = React.useState<AdminUserProfile | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const { accessToken } = getStoredAdminTokens();
    if (!accessToken) {
      router.replace('/login');
      return;
    }

    adminApiFetch<{ admin: AdminUserProfile }>('/admin/auth/me')
      .then((res) => setAdmin(res.admin))
      .catch(() => {
        clearAdminTokens();
        router.replace('/login');
      })
      .finally(() => setLoading(false));
  }, [router]);

  const handleLogout = async () => {
    await adminApiFetch('/admin/auth/logout', { method: 'POST' }).catch(
      () => undefined,
    );
    clearAdminTokens();
    router.replace('/login');
  };

  if (loading || !admin) {
    return (
      <div className="min-h-screen bg-sakura-bg p-8">
        <div className="mx-auto max-w-6xl space-y-5">
          <Skeleton className="h-12 w-80" />
          <Skeleton className="h-80 w-full rounded-3xl" />
        </div>
      </div>
    );
  }

  return (
    <AdminContext.Provider value={admin}>
      <DashboardShell
        sections={getAdminNavSections(km)}
        activeHref={pathname}
        brandSubtitle={km ? 'ការគ្រប់គ្រងប្រព័ន្ធ' : 'Platform Governance'}
        brandBadge="ADMIN"
        renderLink={renderAdminNavLink}
        pageTitle={pageTitle}
        pageSubtitle={pageSubtitle}
        headerActions={headerActions}
        userDisplayName={admin.fullName}
        userRoleLabel={admin.role}
        userMenuItems={[
          {
            id: 'security',
            label: km ? 'ការកំណត់សុវត្ថិភាពប្រព័ន្ធ' : 'Platform Security Settings',
            onSelect: () => router.push('/security'),
          },
          {
            id: 'logout',
            label: km ? 'ចាកចេញពីគណនី Admin' : 'Sign Out Admin Session',
            variant: 'danger',
            onSelect: () => void handleLogout(),
          },
        ]}
        footerSlot={
          <div className="space-y-1.5 rounded-2xl border border-sakura-deep/15 bg-sakura-lavender/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-sakura-deep">
                {km ? 'ការត្រួតពិនិត្យសកម្ម' : 'Audit Enforced'}
              </span>
              <StatusBadge label={admin.role} tone="purple" showDot={false} />
            </div>
            <p className="truncate text-[11px] text-sakura-muted">
              {admin.email}
            </p>
          </div>
        }
      >
        {children}
      </DashboardShell>
    </AdminContext.Provider>
  );
}
