'use client';

import type { NavSectionConfig } from '@sakurapay/ui';
import {
  Activity,
  Building2,
  CreditCard,
  FileSearch,
  KeyRound,
  LayoutDashboard,
  ScrollText,
  ServerCog,
  ShieldAlert,
  Webhook,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

export function getAdminNavSections(km: boolean): readonly NavSectionConfig[] {
  return [
    {
      title: km ? 'ការគ្រប់គ្រង និងប្រតិបត្តិការ' : 'Governance & Operations',
      items: [
        {
          id: 'overview',
          label: km ? 'ទិដ្ឋភាពទូទៅ' : 'Overview',
          href: '/',
          icon: <LayoutDashboard className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'merchants',
          label: km ? 'គ្រប់គ្រងអាជីវករ' : 'Merchant Management',
          href: '/merchants',
          icon: <Building2 className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'payments',
          label: km ? 'តាមដានការបង់ប្រាក់' : 'Payment Monitoring',
          href: '/payments',
          icon: <CreditCard className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'providers',
          label: km ? 'ការកំណត់អ្នកផ្តល់សេវា' : 'Provider Configuration',
          href: '/providers',
          icon: <ServerCog className="h-4 w-4" aria-hidden="true" />,
        },
      ],
    },
    {
      title: km ? 'សុវត្ថិភាព និងការតាមដាន' : 'Security & Observability',
      items: [
        {
          id: 'api-keys',
          label: km ? 'គ្រប់គ្រងសោ API' : 'API Key Management',
          href: '/api-keys',
          icon: <KeyRound className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'webhooks',
          label: km ? 'តាមដាន Webhook' : 'Webhook Monitoring',
          href: '/webhooks',
          icon: <Webhook className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'system-logs',
          label: km ? 'កំណត់ត្រាប្រព័ន្ធ' : 'System Logs',
          href: '/logs',
          icon: <ScrollText className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'audit-logs',
          label: km ? 'កំណត់ត្រាសវនកម្ម (Audit)' : 'Audit Logs',
          href: '/audit-logs',
          icon: <FileSearch className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'health',
          label: km ? 'សុខភាពប្រព័ន្ធ' : 'System Health',
          href: '/health',
          icon: <Activity className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'security',
          label: km ? 'ការកំណត់សុវត្ថិភាព' : 'Security Settings',
          href: '/security',
          icon: <ShieldAlert className="h-4 w-4" aria-hidden="true" />,
        },
      ],
    },
  ];
}

export const ADMIN_NAV_SECTIONS: readonly NavSectionConfig[] =
  getAdminNavSections(true);

export function renderAdminNavLink(
  item: { href: string },
  children: React.ReactNode,
  className: string,
): React.ReactNode {
  return (
    <Link href={item.href} className={className}>
      {children}
    </Link>
  );
}
