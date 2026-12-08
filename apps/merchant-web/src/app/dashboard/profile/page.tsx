'use client';

import {
  Button,
  DataTable,
  type DataTableColumn,
  FormField,
  GlassCard,
  Input,
  PageTransition,
  Select,
  StatusBadge,
  useSakuraLang,
  useToast,
} from '@sakurapay/ui';
import * as React from 'react';
import {
  MerchantWorkspaceShell,
  useMerchantWorkspace,
} from '../../../components/dashboard/merchant-workspace-shell';
import { merchantApiFetch } from '../../../lib/merchant-client';

interface MemberRow {
  id: string;
  role: string;
  user: { email: string; fullName: string };
}

function ProfileInner(): React.ReactElement {
  const { merchant, refreshMe } = useMerchantWorkspace();
  const { pushToast } = useToast();
  const { km } = useSakuraLang();
  const [businessName, setBusinessName] = React.useState(merchant.businessName);
  const [websiteUrl, setWebsiteUrl] = React.useState('');
  const [contactPhone, setContactPhone] = React.useState('');
  const [members, setMembers] = React.useState<MemberRow[]>([]);

  const [inviteEmail, setInviteEmail] = React.useState('');
  const [inviteName, setInviteName] = React.useState('');
  const [invitePassword, setInvitePassword] = React.useState('');
  const [inviteRole, setInviteRole] = React.useState('DEVELOPER');

  const load = React.useCallback(async () => {
    try {
      const [prof, mems] = await Promise.all([
        merchantApiFetch<{
          businessName: string;
          websiteUrl: string | null;
          contactPhone: string | null;
        }>('/merchant/profile'),
        merchantApiFetch<MemberRow[]>('/merchant/members'),
      ]);
      setBusinessName(prof.businessName);
      setWebsiteUrl(prof.websiteUrl ?? '');
      setContactPhone(prof.contactPhone ?? '');
      setMembers(mems);
    } catch {
      // ignore
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await merchantApiFetch('/merchant/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          businessName,
          ...(websiteUrl ? { websiteUrl } : {}),
          ...(contactPhone ? { contactPhone } : {}),
        }),
      });
      await refreshMe();
      pushToast({ title: km ? 'បានកែប្រែប្រវត្តិរូបអាជីវករ' : 'Merchant profile updated', variant: 'success' });
    } catch (err) {
      pushToast({
        title: km ? 'ការកែប្រែបរាជ័យ' : 'Update failed',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await merchantApiFetch('/merchant/members', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail,
          fullName: inviteName,
          password: invitePassword,
          role: inviteRole,
        }),
      });
      setInviteEmail('');
      setInviteName('');
      setInvitePassword('');
      pushToast({ title: km ? 'បានបន្ថែមសមាជិកក្រុម' : 'Team member added', variant: 'success' });
      void load();
    } catch (err) {
      pushToast({
        title: km ? 'មិនអាចបន្ថែមសមាជិកបានទេ' : 'Could not add member',
        description: err instanceof Error ? err.message : km ? 'កំហុស' : 'Error',
        variant: 'danger',
      });
    }
  };

  const memberCols: readonly DataTableColumn<MemberRow>[] = [
    {
      key: 'name',
      header: km ? 'សមាជិក' : 'Member',
      render: (m) => <span className="font-medium">{m.user.fullName}</span>,
    },
    {
      key: 'email',
      header: km ? 'អ៊ីមែល' : 'Email',
      render: (m) => <span className="text-xs text-sakura-muted">{m.user.email}</span>,
    },
    {
      key: 'role',
      header: km ? 'តួនាទី (RBAC)' : 'RBAC Role',
      render: (m) => <StatusBadge label={m.role} tone="purple" showDot={false} />,
    },
  ];

  return (
    <PageTransition className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard padding="lg">
          <form onSubmit={handleUpdateProfile} className="space-y-4">
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'ព័ត៌មានអាជីវកម្ម' : 'Business Information'}
            </h2>
            <FormField id="prof-bname" label={km ? 'ឈ្មោះអាជីវកម្ម' : 'Business Name'} required>
              <Input
                id="prof-bname"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
              />
            </FormField>
            <FormField id="prof-phone" label={km ? 'លេខទូរស័ព្ទទំនាក់ទំនង' : 'Contact Phone'}>
              <Input
                id="prof-phone"
                placeholder="+85512345678"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
              />
            </FormField>
            <FormField id="prof-web" label={km ? 'អាសយដ្ឋានគេហទំព័រ HTTPS' : 'HTTPS Website URL'}>
              <Input
                id="prof-web"
                placeholder="https://mekongstore.kh"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
              />
            </FormField>
            <Button type="submit" variant="primary" size="sm">
              {km ? 'រក្សាទុកព័ត៌មានអាជីវកម្ម' : 'Save Business Profile'}
            </Button>
          </form>
        </GlassCard>

        <GlassCard tint="soft" padding="lg">
          <form onSubmit={handleAddMember} className="space-y-4">
            <h2 className="text-base font-semibold text-sakura-text">
              {km ? 'បន្ថែមសមាជិកក្រុមតាមតួនាទី' : 'Add Role-Scoped Team Member'}
            </h2>
            <FormField id="mem-name" label={km ? 'ឈ្មោះពេញ' : 'Full Name'} required>
              <Input
                id="mem-name"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
              />
            </FormField>
            <FormField id="mem-email" label={km ? 'អ៊ីមែលការងារ' : 'Work Email'} required>
              <Input
                id="mem-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
            </FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField id="mem-pass" label={km ? 'ពាក្យសម្ងាត់ដំបូង' : 'Initial Password'} required>
                <Input
                  id="mem-pass"
                  type="password"
                  value={invitePassword}
                  onChange={(e) => setInvitePassword(e.target.value)}
                />
              </FormField>
              <FormField id="mem-role" label={km ? 'តួនាទី (RBAC Role)' : 'RBAC Role'} required>
                <Select
                  id="mem-role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  options={[
                    { value: 'ADMIN', label: 'ADMIN' },
                    { value: 'DEVELOPER', label: 'DEVELOPER' },
                    { value: 'FINANCE', label: 'FINANCE' },
                    { value: 'VIEWER', label: 'VIEWER' },
                  ]}
                />
              </FormField>
            </div>
            <Button type="submit" variant="secondary" size="sm">
              {km ? 'បង្កើតគណនីសមាជិក' : 'Create Member Account'}
            </Button>
          </form>
        </GlassCard>
      </div>

      <DataTable
        columns={memberCols}
        data={members}
        getRowKey={(m) => m.id}
        emptyTitle={km ? 'មិនទាន់មានសមាជិកទេ' : 'No members found'}
      />
    </PageTransition>
  );
}

export default function MerchantProfilePage(): React.ReactElement {
  const { km } = useSakuraLang();
  return (
    <MerchantWorkspaceShell
      pageTitle={km ? 'ប្រវត្តិរូប និងក្រុមការងារ' : 'Profile & Team'}
      pageSubtitle={km ? 'គ្រប់គ្រងព័ត៌មានអាជីវកម្ម និងសិទ្ធិសមាជិកក្រុមការងារ។' : 'Manage merchant business metadata and role-based team access.'}
    >
      <ProfileInner />
    </MerchantWorkspaceShell>
  );
}
