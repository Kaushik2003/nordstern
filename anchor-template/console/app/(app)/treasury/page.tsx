'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bizGet, bizPost } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { num } from '@/lib/format';
import { ExplorerLink } from '@/components/explorer-link';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmButton, errorText, Mono, Notice, PageHeader, Section } from '@/components/ui/kit';

interface Summary { treasury: { address: string; usdc: string | null; xlm: string | null } }
interface Strategy { emergencyStop?: boolean; [k: string]: unknown }

export default function TreasuryPage() {
  const { assetCode } = useAnchor();
  const qc = useQueryClient();
  const summary = useQuery({ queryKey: ['summary'], queryFn: () => bizGet<Summary>('/admin/summary'), refetchInterval: 15000 });
  const strategy = useQuery({ queryKey: ['strategy'], queryFn: () => bizGet<Strategy>('/admin/strategy') });
  const paused = strategy.data?.emergencyStop === true;
  const pause = useMutation({ mutationFn: () => bizPost('/admin/treasury/pause'), onSuccess: () => qc.invalidateQueries({ queryKey: ['strategy'] }) });
  const sweep = useMutation({ mutationFn: () => bizPost('/admin/treasury/sweep') });
  const t = summary.data?.treasury;

  return (
    <>
      <PageHeader title="Treasury" desc={`The ${assetCode} you send to buyers, and the switch that stops all money movement.`} />
      {(pause.isError || sweep.isError) && <Notice tone="danger" className="mb-5">{errorText(pause.error ?? sweep.error, 'That did not go through. Nothing was changed.')}</Notice>}
      {sweep.isSuccess && <Notice tone="success" className="mb-5">Sweep recorded in the audit log.</Notice>}
      <div className="space-y-12">
        <Section>
          <div className="grid gap-x-12 gap-y-6 sm:grid-cols-[auto_1fr]">
            <Balance label="Ready to send to buyers" value={num(t?.usdc)} unit={assetCode} loading={summary.isLoading} />
            <Balance label="For network fees" value={num(t?.xlm)} unit="XLM" loading={summary.isLoading} />
          </div>
          <div className="mt-6 border-t border-line pt-4 text-sm"><p className="text-subtle">Treasury account</p><ExplorerLink kind="account" value={t?.address} className="mt-0.5"><Mono className="break-all">{t?.address}</Mono></ExplorerLink></div>
        </Section>

        <Section title="Money movement" action={strategy.data && <Badge tone={paused ? 'danger' : 'success'}>{paused ? 'Paused' : 'Running'}</Badge>}>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-[60ch] text-[15px] leading-relaxed text-subtle">{paused ? 'New purchases and sales are stopped. Customers see that the service is paused.' : 'Pausing stops new purchases and sales at once. Customers see that the service is paused.'}</p>
            <ConfirmButton variant={paused ? 'default' : 'destructive'} disabled={!strategy.data} busy={pause.isPending} onConfirm={() => pause.mutate()}
              title={paused ? 'Resume money movement?' : 'Pause all money movement?'} confirm={paused ? 'Resume' : 'Pause anchor'} body={paused ? 'Customers will be able to start purchases and sales again.' : 'No customer can start a purchase or a sale until someone resumes the anchor here.'}>{paused ? 'Resume' : 'Pause anchor'}</ConfirmButton>
          </div>
        </Section>

        <Section title="Sweep record">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="max-w-[60ch] text-[15px] leading-relaxed text-subtle">After you move settled rupees to your company account, record it here. This writes an audit entry; it does not move any money.</p>
            <ConfirmButton variant="outline" busy={sweep.isPending} title="Record a sweep?" confirm="Record sweep" onConfirm={() => sweep.mutate()} body="This adds an entry to the audit log. No money moves.">Record a sweep</ConfirmButton>
          </div>
        </Section>
      </div>
    </>
  );
}

const Balance = ({ label, value, unit, loading }: { label: string; value: string; unit: string; loading: boolean }) => (
  <div><p className="text-sm text-subtle">{label}</p>{loading ? <Skeleton className="mt-1 h-9 w-44" /> : <p className="mt-0.5 text-[28px] font-semibold leading-tight tracking-[-0.025em] tabular-nums">{value} <span className="text-base font-medium tracking-normal text-subtle">{unit}</span></p>}</div>
);
