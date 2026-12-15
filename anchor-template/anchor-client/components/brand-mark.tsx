'use client';

import { useEffect } from 'react';
import { useBrand } from '@/components/brand-context';
import { InitialMark } from '@/components/mark';

// The anchor's logo, or its initial when no logo is set. Never blank,
// never NordStern — always the customer's own brand.
export function BrandMark({ size = 40 }: { size?: number }) {
  const { name, logoUrl } = useBrand();
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={logoUrl} alt={name} width={size} height={size} className="rounded-lg object-contain" style={{ width: size, height: size }} />;
  }
  return <InitialMark name={name} size={size} />;
}

/** The browser-tab icon for an anchor without a logo: the same initial as BrandMark. */
export function InitialIcon() {
  const { name } = useBrand();
  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#000000';
    ctx.beginPath(); ctx.arc(32, 32, 32, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 36px Archivo, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(Array.from(name.trim())[0]?.toUpperCase() ?? '', 32, 35);
    document.querySelector('link[rel="icon"]')?.setAttribute('href', canvas.toDataURL());
  }, [name]);
  return null;
}
