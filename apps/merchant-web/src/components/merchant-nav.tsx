'use client';

import type { NavSectionConfig } from '@sakurapay/ui';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  ScrollText,
  Settings,
  ShieldCheck,
  UserCircle,
  Webhook,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';

export function getMerchantNavSections(km: boolean): readonly NavSectionConfig[] {
  return [
    {
      title: km ? 'ប្រព័ន្ធទូទាត់' : 'Gateway',
      items: [
        {
          id: 'overview',
          label: km ? 'ទិដ្ឋភាពទូទៅ' : 'Overview',
          href: '/dashboard',
          icon: <LayoutDashboard className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'payments',
          label: km ? 'ការបង់ប្រាក់' : 'Payments',
          href: '/dashboard/payments',
          icon: <CreditCard className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'transactions',
          label: km ? 'ប្រតិបត្តិការជោគជ័យ' : 'Transactions',
          href: '/dashboard/transactions',
          icon: <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'analytics',
          label: km ? 'ស្ថិតិ និងការវិភាគ' : 'Analytics',
          href: '/dashboard/analytics',
          icon: <BarChart3 className="h-4 w-4" aria-hidden="true" />,
        },
      ],
    },
    {
      title: km ? 'ការតភ្ជាប់ & Developer' : 'Integration & Developer',
      items: [
        {
          id: 'api-keys',
          label: km ? 'សោ API និងតំណ ABA' : 'API Keys & ABA Links',
          href: '/dashboard/api-keys',
          icon: <KeyRound className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'webhooks',
          label: km ? 'Webhooks' : 'Webhooks',
          href: '/dashboard/webhooks',
          icon: <Webhook className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'webhook-logs',
          label: km ? 'កំណត់ត្រា Webhook' : 'Webhook Logs',
          href: '/dashboard/webhooks/logs',
          icon: <ScrollText className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'documentation',
          label: km ? 'ឯកសារ API' : 'API Documentation',
          href: '/dashboard/docs',
          icon: <BookOpen className="h-4 w-4" aria-hidden="true" />,
        },
      ],
    },
    {
      title: km ? 'គណនីការងារ' : 'Workspace',
      items: [
        {
          id: 'settings',
          label: km ? 'ការកំណត់ការទូទាត់' : 'Payment Settings',
          href: '/dashboard/settings',
          icon: <Settings className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'profile',
          label: km ? 'ប្រវត្តិរូប និងក្រុមការងារ' : 'Profile & Team',
          href: '/dashboard/profile',
          icon: <UserCircle className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'security',
          label: km ? 'សុវត្ថិភាព' : 'Security',
          href: '/dashboard/security',
          icon: <ShieldCheck className="h-4 w-4" aria-hidden="true" />,
        },
        {
          id: 'support',
          label: km ? 'ជំនួយអតិថិជន' : 'Support',
          href: '/dashboard/support',
          icon: <LifeBuoy className="h-4 w-4" aria-hidden="true" />,
        },
      ],
    },
  ];
}

export const MERCHANT_NAV_SECTIONS: readonly NavSectionConfig[] =
  getMerchantNavSections(true);

export function renderNextNavLink(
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
