'use client';

import { useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ImageIcon } from 'lucide-react';
import { useAnchor } from '@/components/anchor-context';
import { bizGet, bizPost } from '@/lib/api';
import { words } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { errorText, Mono, PageHeader, Row, Rows, Section } from '@/components/ui/kit';

export default function SettingsPage() {
  const { name, slug, assetCode, network, logoUrl: envLogo, status, role } = useAnchor();
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  // The logo saved here wins over the one set when the anchor was launched.
  const { data } = useQuery({ queryKey: ['settings'], queryFn: () => bizGet<{ logoUrl: string | null }>('/admin/settings') });
  const logo = data?.logoUrl ?? envLogo ?? null;

  // `null` removes the logo; a file goes to blob storage first and its URL is saved.
  const save = useMutation({
    mutationFn: async (picked: File | null) => {
      let logoUrl = '';
      if (picked) {
        const body = new FormData();
        body.append('file', picked);
        const res = await fetch('/api/logo-upload', { method: 'POST', body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error ?? 'The logo was not uploaded.');
        logoUrl = json.url;
      }
      await bizPost('/admin/settings/logo', { logoUrl });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settings'] }); qc.invalidateQueries({ queryKey: ['summary'] }); },
  });

  return (
    <>
      <PageHeader title="Settings" desc="How your anchor is identified. The logo can be changed at any time; the name and asset were fixed when the anchor was launched." />
      <div className="space-y-12">
        <Section title="Logo">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
            <div className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-card border border-line bg-surface">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {logo ? <img src={logo} alt="Your logo" className="size-full object-contain" /> : <ImageIcon className="size-7 text-subtle" aria-hidden />}
            </div>
            <div className="min-w-0 flex-1 basis-64">
              <p className="max-w-[56ch] text-sm leading-relaxed text-subtle">Shown in your customer app, in this console and in the browser tab. Use a square SVG or transparent PNG, at least 256 pixels wide and under 2 MB.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input ref={file} type="file" tabIndex={-1} aria-label="Logo file" accept="image/png,image/svg+xml,image/jpeg,image/webp" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) save.mutate(f); e.target.value = ''; }} />
                <Button size="sm" disabled={save.isPending} busy={save.isPending && save.variables !== null} onClick={() => file.current?.click()}>{logo ? 'Replace logo' : 'Upload logo'}</Button>
                {logo && <Button size="sm" variant="outline" disabled={save.isPending} busy={save.isPending && save.variables === null} onClick={() => save.mutate(null)}>Remove</Button>}
                <span role="status" className={`text-sm ${save.isError ? 'text-danger' : 'text-success'}`}>{save.isError ? errorText(save.error, 'The logo was not saved.') : save.isSuccess ? 'Saved. Reload to update the browser tab.' : ''}</span>
              </div>
            </div>
          </div>
        </Section>
        <Section title="Anchor">
          <Rows>
            <Row label="Business name">{name}</Row><Row label="Address name"><Mono>{slug}</Mono></Row><Row label="Asset">{assetCode}</Row><Row label="Network">{words(network)}</Row>
            <Row label="Status">{status ? <Badge tone={status === 'active' ? 'success' : 'warning'}>{words(status)}</Badge> : '—'}</Row><Row label="Your role">{role ? words(role) : '—'}</Row>
          </Rows>
        </Section>
      </div>
    </>
  );
}
