'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ChevronDown, Search } from 'lucide-react';
import { useBrand } from '@/components/brand-context';

const tasks = [
  { name:'Find a missing payment', action:'Open activity', href:'/transactions', keywords:'delayed buy sell transfer pending refund bank',
    body:'Open the transfer and check its status and reference. A wallet receipt does not confirm a bank payout. If the transfer is pending, check the existing record before trying again.' },
  { name:'Check a QR payment', action:'Open Pay abroad', href:'/pay', keywords:'scan merchant recipient expired international',
    body:'Find the merchant under Recent payments. If you already approved a payment, check its status before starting another. Keep the payment reference if funds were sent and delivery failed.' },
  { name:'Fix a missing balance', action:'Manage wallets', href:'/profile#wallets', keywords:'link address wallet trustline',
    body:'Check that the wallet is linked on the correct network and supports the asset. If any linked wallet is unavailable, refresh the balance on Home.' },
  { name:'Check identity verification', action:'Review identity', href:'/profile#identity', keywords:'kyc verify declined pending didit',
    body:'Open Identity to check the result. If a review is pending, wait for the decision. Follow any requested steps if your check expired or was declined.' },
  { name:'Which rate applies?', action:'See the current rate', href:'/home', keywords:'price fee quote expiry indicative',
    body:'The rate on Home is indicative. When you buy, the payment page shows the final total. When you sell, the rate is fixed once you lock it, for the time shown.' },
];

export default function SupportPage() {
  const brand = useBrand();
  const [query,setQuery] = useState('');
  const matches = tasks.filter(t => [t.name,t.body,t.keywords].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="help">
      <div className="page-head"><h1>What do you need help with?</h1></div>
      <div className="two-col">
        <section>
          <label className="search block"><Search size={17} aria-hidden />
            <input type="search" className="field" aria-label="Search help" placeholder="Payment, wallet, identity…" value={query} onChange={e => setQuery(e.target.value)} />
          </label>
          <div className="mt-3">
            {matches.map(task => (
              <details key={task.name}>
                <summary>{task.name}<ChevronDown size={18} aria-hidden /></summary>
                <div><p>{task.body}</p><Link className="arrow-link mt-4" href={task.href}>{task.action} <ArrowRight size={15} /></Link></div>
              </details>
            ))}
          </div>
          {!matches.length && <p className="py-6 text-[15px] text-muted">No topic matches “{query}”. <button className="link" onClick={() => setQuery('')}>Show all topics</button></p>}
        </section>
        <aside>
          <h2>Contact {brand.name}</h2>
          {brand.supportEmail
            ? <a className="link mt-3 inline-block break-all" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>
            : <p className="mt-3 text-[15px] leading-relaxed">{brand.name} has not added a support email yet.{brand.websiteUrl && <> Try <a className="link" href={brand.websiteUrl}>their website</a>.</>}</p>}
          <p className="mt-3 text-[15px] leading-relaxed text-muted">Include the transfer reference and the time of the payment. Never share a private key, recovery phrase or sign-in code with anyone, including us.</p>
        </aside>
      </div>
    </div>
  );
}
