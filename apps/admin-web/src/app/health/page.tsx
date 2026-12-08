'use client';

import {
  GlassCard,
  PageTransition,
  Skeleton,
  StatCard,
  StatusBadge,
  useSakuraLang,
} from '@sakurapay/ui';
import * as React from 'react';
import { AdminWorkspaceShell } from '../../components/admin-workspace-shell';
import { adminApiFetch } from '../../lib/admin-client';

export default function AdminSystemHealthPage(): React.ReactElement {
  const { km } = useSakuraLang();
  const [data, setData] = React.useState<{
    readiness: {
      status: string;
      uptimeSeconds: number;
      dependencies: {
        database: { status: string; latencyMs: number };
        redis: { status: string; latencyMs: number };
        queues: { status: string; latencyMs: number };
      };
    };
    verificationWorkers: {
      workerConcurrency: number;
      queues: Record<string, Record<string, number>>;
    };
    webhookWorkers: {
      workerConcurrency: number;
      queues: Record<string, Record<string, number>>;
    };
  } | null>(null);

  React.useEffect(() => {
    adminApiFetch<NonNullable<typeof data>>('/admin/health')
      .then(setData)
      .catch(() => setData(null));
  }, []);

  return (
    <AdminWorkspaceShell
      pageTitle={km ? 'សុខភាពប្រព័ន្ធ និង BullMQ Workers' : 'System Health & BullMQ Workers'}
      pageSubtitle={km ? 'ស្ថានភាព PostgreSQL, Redis និងជួររង់ចាំ Background Workers ពេលវេលាពិត។' : 'Live PostgreSQL, Redis, and background worker queue & dead-letter telemetry.'}
    >
      {!data ? (
        <Skeleton className="h-64 w-full rounded-3xl" />
      ) : (
        <PageTransition className="space-y-6">
          <div className="sakura-stagger-grid grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              label="PostgreSQL 16"
              value={data.readiness.dependencies.database.status.toUpperCase()}
              subtitle={km ? `រយៈពេលឆ្លើយតប ${data.readiness.dependencies.database.latencyMs}ms` : `${data.readiness.dependencies.database.latencyMs}ms probe`}
            />
            <StatCard
              label={km ? 'ម៉ាស៊ីន Redis' : 'Redis Engine'}
              value={data.readiness.dependencies.redis.status.toUpperCase()}
              subtitle={km ? `រយៈពេលឆ្លើយតប ${data.readiness.dependencies.redis.latencyMs}ms` : `${data.readiness.dependencies.redis.latencyMs}ms probe`}
            />
            <StatCard
              label={km ? 'រយៈពេលដំណើរការ API' : 'API Uptime'}
              value={`${data.readiness.uptimeSeconds}s`}
              subtitle={km ? `ស្ថានភាពរួម៖ ${data.readiness.status}` : `Overall: ${data.readiness.status}`}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <GlassCard padding="lg" className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  {km ? 'ជួរផ្ទៀងផ្ទាត់ និងផុតកំណត់' : 'Verification & Expiry Queues'}
                </h2>
                <StatusBadge
                  label={km ? `ដំណើរការព្រមគ្នា៖ ${data.verificationWorkers.workerConcurrency}` : `Concurrency: ${data.verificationWorkers.workerConcurrency}`}
                  tone="purple"
                />
              </div>
              <pre className="overflow-x-auto rounded-2xl bg-sakura-soft p-4 font-mono text-xs text-sakura-deep">
                {JSON.stringify(data.verificationWorkers.queues, null, 2)}
              </pre>
            </GlassCard>

            <GlassCard padding="lg" className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  {km ? 'ជួរផ្ញើ Webhook & DLQ' : 'Webhook Delivery & DLQ Queues'}
                </h2>
                <StatusBadge
                  label={km ? `ដំណើរការព្រមគ្នា៖ ${data.webhookWorkers.workerConcurrency}` : `Concurrency: ${data.webhookWorkers.workerConcurrency}`}
                  tone="purple"
                />
              </div>
              <pre className="overflow-x-auto rounded-2xl bg-sakura-soft p-4 font-mono text-xs text-sakura-deep">
                {JSON.stringify(data.webhookWorkers.queues, null, 2)}
              </pre>
            </GlassCard>
          </div>
        </PageTransition>
      )}
    </AdminWorkspaceShell>
  );
}
