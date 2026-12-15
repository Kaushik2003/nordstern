'use client';

import { PageHeader, Section } from '@nordstern/shared-ui';
import { useAdminData } from '@/lib/use-admin-data';
import { Listing } from '@/components/ui';
import { ApiKeysTable, SecretsTable, type ApiKey, type SecretRef } from '@/components/tables';

export default function CredentialsPage() {
  const state = useAdminData<{ apiKeys: ApiKey[]; secretRefs: SecretRef[] }>('/admin/credentials');
  const keys = state.data?.apiKeys ?? [], refs = state.data?.secretRefs ?? [];
  return (
    <>
      <PageHeader title="Credentials" desc="Which keys exist and when they last changed. This console cannot read the keys themselves." />
      <div className="space-y-12">
        <Section title="Provider credentials" desc="Keys each anchor uses to collect payments and check identity." flush>
          <Listing state={state} what="credentials" count={refs.length} empty={{ title: 'No provider credentials stored' }}><SecretsTable refs={refs} showAnchor /></Listing>
        </Section>
        <Section title="API keys" desc="Keys operators created for their own software." flush>
          <Listing state={state} what="API keys" count={keys.length} empty={{ title: 'No API keys' }}><ApiKeysTable keys={keys} showOrg /></Listing>
        </Section>
      </div>
    </>
  );
}
