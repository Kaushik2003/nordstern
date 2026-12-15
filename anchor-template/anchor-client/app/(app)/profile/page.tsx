'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { customer as api, ApiError, type Wallet as W } from '@/lib/customer';
import { connect } from '@/lib/wallet';
import { ensureWalletLinked } from '@/lib/link-wallet';
import { useCustomer } from '@/components/customer-context';
import { useBrand } from '@/components/brand-context';
import { Badge, Button, EmptyState, Field, Input, Notice, Skeleton, buttonClass } from '@/components/ui';
import { CopyButton } from '@/components/receipt';
import { Avatar, AvatarPicker, avatarKey, type AvatarKey } from '@/components/avatar';

const mask = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// A compact, common-country list for the picker; the KYC-filled value is always included even
// if it's not here. Not exhaustive — enough to cover the pilot's users without a huge bundle.
const COUNTRIES = [
  'India', 'United States', 'United Kingdom', 'Canada', 'Australia', 'Singapore', 'United Arab Emirates',
  'Germany', 'France', 'Netherlands', 'Nigeria', 'Kenya', 'South Africa', 'Brazil', 'Mexico',
  'Japan', 'Philippines', 'Indonesia', 'Bangladesh', 'Pakistan', 'Sri Lanka', 'Nepal',
];

export default function ProfilePage() {
  const { customer, refresh, signOut } = useCustomer();
  const brand = useBrand();
  const router = useRouter();

  const [section, setSection] = useState(0);
  useEffect(() => {
    const select = () => setSection(location.hash.endsWith('#wallets') ? 2 : location.hash.endsWith('#identity') ? 1 : location.hash.endsWith('#security') ? 3 : 0);
    select();
    window.addEventListener('hashchange',select);
    return () => window.removeEventListener('hashchange',select);
  }, []);
  const [wallets, setWallets] = useState<W[] | null>(null);
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [removing, setRemoving] = useState<string | null>(null);
  const [name, setName] = useState(customer?.fullName ?? '');
  const [pickingAvatar, setPickingAvatar] = useState(false);
  const [linking, setLinking] = useState(false);
  const [err, setErr] = useState('');

  const country = (customer?.preferences?.country as string | undefined) ?? '';

  const [walletError, setWalletError] = useState(false);
  async function loadWallets() {
    setWalletError(false);
    try { setWallets(await api.wallets()); }
    catch { setWalletError(true); }
  }
  useEffect(() => { void loadWallets(); }, []);
  useEffect(() => { setName(customer?.fullName ?? ''); }, [customer?.fullName]);

  async function save(patch: Parameters<typeof api.updateProfile>[0]) {
    setSaved('saving');
    try { await api.updateProfile(patch); await refresh(); setSaved('saved'); }
    catch { setSaved('failed'); }
  }
  async function pickAvatar(key: AvatarKey) { setPickingAvatar(false); await save({ preferences: { avatar: key } }); }

  // Prove-then-link: connect a wallet, sign a server-issued challenge, verify. This is the
  // only way to attach a wallet — you can link only a wallet you can actually sign with.
  async function linkWallet() {
    setLinking(true); setErr('');
    try {
      const address = await connect();
      await ensureWalletLinked(address);
      setWallets(await api.wallets());
    } catch (e) {
      const msg = e instanceof ApiError ? e.message
        : e instanceof Error && /cancel|denied|reject/i.test(e.message) ? 'You cancelled the request in your wallet. Nothing was linked.'
        : 'We could not confirm that you own this wallet. Nothing was linked.';
      setErr(msg);
    } finally { setLinking(false); }
  }
  async function removeWallet(id: string) {
    setErr(''); setRemoving(null);
    try { await api.removeWallet(id); await loadWallets(); }
    catch { setErr('We could not unlink this wallet. Try again.'); }
  }
  async function doSignOut() { await signOut(); router.replace('/login'); }

  const kyc = customer?.kycStatus ?? 'unverified';

  const go = (i: number) => { setSection(i); history.replaceState(null, '', `#${['details', 'identity', 'wallets', 'security'][i]}`); };

  return (
    <div>
      <div className="page-head"><h1>Profile</h1></div>
      <div className="settings-grid">
        <nav aria-label="Profile sections">
          {['Your details', 'Identity', 'Linked wallets', 'Security'].map((label, i) =>
            <button key={label} aria-current={section === i ? 'true' : undefined} onClick={() => go(i)}>{label}</button>)}
        </nav>

        {section === 0 && <section>
          <h2>Your details</h2>
          <div className="mt-5 flex items-center gap-4">
            {customer && <Avatar customer={customer} size="lg" />}
            <div className="min-w-0">
              <p className="truncate font-semibold">{customer?.fullName || 'Your account'}</p>
              <p className="truncate text-[15px] text-muted">{customer?.email}</p>
            </div>
            <Button variant="outline" size="sm" className="ml-auto" aria-expanded={pickingAvatar} onClick={() => setPickingAvatar(v => !v)}>Change picture</Button>
          </div>
          {pickingAvatar && customer && <div className="mt-4"><AvatarPicker value={avatarKey(customer)} onPick={pickAvatar} /></div>}

          <form className="mt-8 space-y-5" onSubmit={(e) => { e.preventDefault(); void save({ fullName: name.trim() }); }}>
            <Field label="Full name"><Input name="name" autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); setSaved('idle'); }} /></Field>
            <Field label="Country">
              <select className="field" value={country} onChange={(e) => save({ preferences: { country: e.target.value } })}>
                <option value="">Select your country</option>
                {country && !COUNTRIES.includes(country) && <option value={country}>{country}</option>}
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <div className="flex items-center gap-4">
              <Button type="submit" busy={saved === 'saving'} disabled={!name.trim() || name.trim() === (customer?.fullName ?? '')}>Save name</Button>
              <p role="status" className={`text-sm ${saved === 'failed' ? 'text-danger' : 'text-muted'}`}>{saved === 'saved' ? 'Saved' : saved === 'failed' ? 'We could not save that. Try again.' : ''}</p>
            </div>
          </form>
        </section>}

        {section === 1 && <IdentitySection status={kyc} name={brand.name} />}

        {section === 2 && <section>
          <h2>Linked wallets</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">Your account is your email address. Linking a wallet shows its balance and transfers here. You prove it is yours by signing a request, which moves no money.</p>
          <div className="mt-5">
            {walletError ? <Notice tone="danger">We could not load your wallets. <button className="link !text-danger" onClick={loadWallets}>Try again</button></Notice>
              : wallets === null ? <Skeleton className="h-16 w-full" />
              : !wallets.length ? <EmptyState className="!py-5" title="No wallets linked" desc="Link one to see your balance on Home." />
              : <ul className="rows border-y border-line">
                {wallets.map((w) => (
                  <li key={w.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-4">
                    <div>
                      <p className="flex items-center gap-2 font-semibold">{w.label || 'Wallet'} <Badge tone="success">Verified</Badge></p>
                      <p className="mt-1 font-mono text-sm text-muted">{mask(w.address)}<CopyButton value={w.address} label="Copy address" /></p>
                    </div>
                    {removing === w.id
                      ? <div className="flex gap-2"><Button size="sm" variant="danger" onClick={() => removeWallet(w.id)}>Unlink wallet</Button><Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>Keep it</Button></div>
                      : <Button size="sm" variant="outline" onClick={() => setRemoving(w.id)}>Unlink</Button>}
                  </li>
                ))}
              </ul>}
          </div>
          {err && <Notice tone="danger" className="mt-4">{err}</Notice>}
          <Button className="mt-5" busy={linking} onClick={linkWallet}>{linking ? 'Waiting for your wallet' : 'Link a wallet'}</Button>
        </section>}

        {section === 3 && <section>
          <h2>Security</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-muted">You sign in with a code sent to <b className="font-semibold text-ink">{customer?.email}</b>. Sign out on shared devices, and never share a sign-in code, secret key or recovery phrase.</p>
          <Button variant="outline" className="mt-6" onClick={doSignOut}>Sign out</Button>
        </section>}
      </div>
    </div>
  );
}

const IDENTITY: Record<string, { label: string; tone: 'success' | 'warning' | 'danger'; body: string; cta?: string }> = {
  approved: { label: 'Verified', tone: 'success', body: 'You can buy and sell here while your verification is valid.' },
  pending: { label: 'In review', tone: 'warning', body: 'Your check is being reviewed. You do not need to do anything.', cta: 'Check status' },
  declined: { label: 'Needs attention', tone: 'danger', body: 'Your last check did not pass. You can try again with a valid, readable ID.', cta: 'Try again' },
  unverified: { label: 'Not verified', tone: 'warning', body: 'Complete an identity check to buy and sell.', cta: 'Start the check' },
};

function IdentitySection({ status, name }: { status: string; name: string }) {
  const s = IDENTITY[status] ?? IDENTITY.unverified;
  return (
    <section>
      <div className="flex flex-wrap items-center gap-3"><h2>Identity</h2><Badge tone={s.tone}>{s.label}</Badge></div>
      <p className="mt-3 text-[15px] leading-relaxed">{s.body}</p>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">{name} uses DIDIT to check your ID. The result is shown here.</p>
      {s.cta && <Link href="/verify" className={buttonClass('primary', 'md', 'mt-6')}>{s.cta}</Link>}
    </section>
  );
}
