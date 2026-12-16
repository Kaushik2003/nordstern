'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bizGet, bizPost } from '@/lib/api';
import { useAnchor } from '@/components/anchor-context';
import { PriceOracleCard } from '@/components/price-oracle-card';
import { Button } from '@/components/ui/button';
import { RowsSkeleton } from '@/components/ui/skeleton';
import { errorText, Field, Input, LoadError, Notice, PageHeader, Row, Rows, Section } from '@/components/ui/kit';

// Mirrors the real nordstern.strategy_config JSON. We only expose the fields the backend
// actually stores; anything unknown is preserved untouched on save (POST replaces the
// whole config as a new version).
interface Strategy {
  percentageFee?: number;
  fixedFee?: number;
  minDeposit?: number;
  maxDeposit?: number;
  maxSingleTx?: number;
  dailyVolumeLimit?: number;
  autoPauseThreshold?: number;
  riskScoreThreshold?: number;
  settlementBufferMin?: number;
  emergencyStop?: boolean;
  maintenanceMode?: boolean;
  feeTiers?: { fee: number; limit: number }[];
  supportedRails?: string[];
  [k: string]: unknown;
}

// Only min/max deposit are applied by the business-server: they are checked against the deposit amount IN THE ASSET, the
// same unit the SEP-24 gate and the aggregator use. Everything in RECORDED is stored as policy but applied to nothing, so
// the page keeps the two apart instead of presenting them as one live form. unit 'ASSET' renders the anchor's asset code.
interface F { key: keyof Strategy; label: string; hint: string; unit?: string }
const APPLIED: F[] = [
  { key: 'minDeposit', label: 'Minimum order', hint: 'Counted in the asset (USDC), not rupees, and applied to both buying and selling. Smaller orders are refused.', unit: 'ASSET' },
  { key: 'maxDeposit', label: 'Maximum order', hint: 'Counted in the asset (USDC), not rupees, and applied to both buying and selling. Larger orders are refused.', unit: 'ASSET' },
];
const RECORDED: F[] = [
  { key: 'percentageFee', label: 'Percentage fee', hint: 'Proposed fee per transaction.', unit: '%' },
  { key: 'fixedFee', label: 'Flat fee', hint: 'Proposed flat fee per transaction.' },
  { key: 'maxSingleTx', label: 'Largest single transaction', hint: 'Ceiling for one transaction.' },
  { key: 'dailyVolumeLimit', label: 'Daily volume', hint: 'Total per day across all customers.' },
  { key: 'autoPauseThreshold', label: 'Auto-pause level', hint: 'Treasury level that would pause the anchor.' },
  { key: 'riskScoreThreshold', label: 'Risk score', hint: 'Score above which a case would be flagged.' },
  { key: 'settlementBufferMin', label: 'Settlement buffer', hint: 'Time held before settlement.', unit: 'min' },
];

export default function PricingPage() {
  const qc = useQueryClient();
  const { assetCode } = useAnchor();
  const { data, error, refetch } = useQuery({ queryKey: ['strategy'], queryFn: () => bizGet<Strategy>('/admin/strategy') });
  const [draft, setDraft] = useState<Strategy | null>(null);
  useEffect(() => { if (data && !draft) setDraft(data); }, [data, draft]);

  const save = useMutation({ mutationFn: (cfg: Strategy) => bizPost<{ version: number }>('/admin/strategy', cfg), onSuccess: () => qc.invalidateQueries({ queryKey: ['strategy'] }) });
  const dirty = !!draft && !!data && JSON.stringify(draft) !== JSON.stringify(data);
  const badRange = !!draft && Number(draft.maxDeposit) > 0 && Number(draft.minDeposit) > Number(draft.maxDeposit);

  const header = <PageHeader title="Pricing and limits" desc="Order limits, the policy values you have on record, and the check on your exchange rate." />;
  if (!draft) return <>{header}<Section flush>{error ? <LoadError what="your pricing" retry={refetch} /> : <RowsSkeleton />}</Section></>;

  const inputs = (fields: F[]) => fields.map((f) => (
    <Field key={String(f.key)} label={f.label} hint={f.hint} unit={f.unit === 'ASSET' ? assetCode : f.unit}>
      <Input type="number" step="any" value={Number(draft[f.key] ?? 0)} onChange={(e) => { save.reset(); setDraft({ ...draft, [f.key]: Number(e.target.value) }); }} />
    </Field>
  ));

  return (
    <>
      {header}
      {draft.emergencyStop && <Notice tone="danger" className="mb-5">The anchor is paused, so no orders are accepted. Resume it in Treasury.</Notice>}
      <div className="space-y-12">
        <Section>
          <fieldset>
            <legend className="text-base font-semibold tracking-[-0.01em]">Applied to every purchase</legend>
            <p className="mb-4 mt-0.5 text-sm text-subtle">Checked when a customer enters an amount, in {assetCode}.</p>
            <div className="grid gap-5 sm:grid-cols-2 lg:max-w-2xl">{inputs(APPLIED)}</div>
            {badRange && <p role="alert" className="mt-3 text-sm text-danger">The minimum is above the maximum, so every purchase would be refused.</p>}
          </fieldset>
          <fieldset className="mt-8 border-t border-line pt-6">
            <legend className="float-left w-full text-base font-semibold tracking-[-0.01em]">On record only</legend>
            <p className="clear-both mb-4 max-w-[70ch] pt-0.5 text-sm leading-relaxed text-subtle">Saved with your policy but not applied to any transaction yet. No fee is charged, and these limits are not checked.</p>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{inputs(RECORDED)}</div>
            {draft.feeTiers?.length ? <div className="mt-6 max-w-md"><h3 className="mb-2 text-sm font-medium">Fee tiers</h3><Rows>{draft.feeTiers.map((t, i) => <Row key={i} label={`Up to ${t.limit.toLocaleString('en-IN')}`}>{t.fee}%</Row>)}</Rows></div> : null}
          </fieldset>
          <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-5">
            <Button disabled={!dirty || badRange} busy={save.isPending} onClick={() => save.mutate(draft)}>Save changes</Button>
            {dirty && <Button variant="ghost" onClick={() => { save.reset(); setDraft(data!); }}>Discard</Button>}
            <p role="status" className={`text-sm ${save.isError ? 'text-danger' : save.isSuccess ? 'text-success' : 'text-subtle'}`}>
              {save.isError ? errorText(save.error, 'Your changes were not saved.') : save.isSuccess ? `Saved as version ${save.data.version}.` : dirty ? 'Saving creates a new version of the policy.' : 'Change a value to save a new version.'}
            </p>
          </div>
        </Section>
        <PriceOracleCard />
        {draft.supportedRails?.length ? <p className="text-sm text-subtle">Supported payment rails: {draft.supportedRails.join(', ')}</p> : null}
      </div>
    </>
  );
}
