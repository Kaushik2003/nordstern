import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as sdk from '../src/index.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const REF = here('../../../apps/docs/content/docs/sdk/api-reference.mdx');
const DOCS = here('../../../apps/docs/content/docs/sdk/');

/** Names of every exported TYPE (not visible at runtime): explicit `export type {…}` lists in index.ts plus `export interface|type X` in the modules it re-exports with `export *`. */
function typeExports(): string[] {
  const index = readFileSync(here('../src/index.ts'), 'utf8');
  const names = new Set<string>();
  for (const m of index.matchAll(/export type \{([^}]*)\}/g)) for (const n of m[1]!.split(',')) if (n.trim()) names.add(n.trim());
  for (const m of index.matchAll(/export \* from '\.\/([a-z0-9-]+)\.js'/g)) {
    const src = readFileSync(here(`../src/${m[1]}.ts`), 'utf8');
    for (const t of src.matchAll(/^export (?:interface|type) ([A-Za-z0-9_]+)/gm)) names.add(t[1]!);
  }
  return [...names].sort();
}

describe.skipIf(!existsSync(REF))('SDK documentation stays in step with the code', () => {
  const ref = existsSync(REF) ? readFileSync(REF, 'utf8') : '';
  const mentions = (name: string) => new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(ref);

  it('every runtime export is documented in the API reference', () => {
    const missing = Object.keys(sdk).filter((n) => !mentions(n));
    expect(missing, `undocumented runtime exports: ${missing.join(', ')}`).toEqual([]);
  });

  it('every exported type is documented in the API reference', () => {
    const missing = typeExports().filter((n) => !mentions(n));
    expect(missing, `undocumented type exports: ${missing.join(', ')}`).toEqual([]);
  });

  it('every client resource and every PUBLIC method is documented', () => {
    // Public methods = class-level declarations that are not `private`/`#`/constructor, in each *Resource class (TS `private` is invisible at runtime).
    const files: Record<string, { file: string; cls: string }> = {
      anchors: { file: 'anchors', cls: 'AnchorsResource' }, quotes: { file: 'quotes', cls: 'QuotesResource' }, sessions: { file: 'sessions', cls: 'SessionsResource' },
      deposits: { file: 'flows', cls: 'DepositsResource' }, withdrawals: { file: 'flows', cls: 'WithdrawalsResource' }, transactions: { file: 'transactions', cls: 'TransactionsResource' },
    };
    const missing: string[] = [];
    for (const [r, { file, cls }] of Object.entries(files)) {
      if (!ref.includes(`ns.${r}`)) missing.push(`ns.${r}`);
      const src = readFileSync(here(`../src/${file}.ts`), 'utf8');
      const body = new RegExp(`export class ${cls}[^{]*\\{([\\s\\S]*?)\\n\\}\\n`).exec(src)?.[1] ?? '';
      const methods = [...body.matchAll(/^  (?:async )?\*?([a-zA-Z0-9_]+)\(/gm)].map((m) => m[1]!).filter((m) => m !== 'constructor');
      expect(methods.length, `could not find public methods of ${cls}`).toBeGreaterThan(0);
      for (const m of methods) if (!new RegExp(`\\b${m}\\(`).test(ref)) missing.push(`${r}.${m}`);
    }
    expect(missing).toEqual([]);
  });

  it('the documented error codes are exactly the real ones', () => {
    const errors = readFileSync(here('../src/errors.ts'), 'utf8');
    const union = /export type ErrorCode =([\s\S]*?);/.exec(errors)![1]!;
    const codes = [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    const page = readFileSync(`${DOCS}errors.mdx`, 'utf8');
    expect(codes.filter((c) => !page.includes(`\`${c}\``))).toEqual([]);
  });

  it('every documented page is listed in the section meta', () => {
    const meta = JSON.parse(readFileSync(`${DOCS}meta.json`, 'utf8')) as { pages: string[] };
    const files = ['index', 'installation', 'quickstart', 'concepts', 'authentication', 'deposits-and-withdrawals', 'payments-and-recovery', 'tracking', 'errors', 'security', 'limitations', 'api-reference', 'testing-and-example', 'troubleshooting'];
    expect(meta.pages).toEqual(files);
    for (const f of files) expect(existsSync(`${DOCS}${f}.mdx`), f).toBe(true);
  });

  it('every internal link in the SDK pages resolves: page exists and heading anchor exists (the site serves docs at "/")', () => {
    const slug = (h: string) => h.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');
    const root = `${DOCS}../`;
    const files = ['index', 'installation', 'quickstart', 'concepts', 'authentication', 'deposits-and-withdrawals', 'payments-and-recovery', 'tracking', 'errors', 'security', 'limitations', 'api-reference', 'testing-and-example', 'troubleshooting'];
    const bad: string[] = [];
    for (const f of [...files.map((x) => `sdk/${x}.mdx`), 'engineering/aggregator.mdx']) {
      const text = readFileSync(`${root}${f}`, 'utf8');
      for (const m of text.matchAll(/\]\((\/[a-z][a-z0-9/-]*)(#[a-z0-9-]+)?\)/g)) {
        const [, path, anchor] = m;
        if (path!.startsWith('/docs/')) { bad.push(`${f}: "${path}" has a /docs prefix, but the site root is "/"`); continue; }
        const target = path === '/sdk' ? `${root}sdk/index.mdx` : `${root}${path!.slice(1)}.mdx`;
        const alt = `${root}${path!.slice(1)}/index.mdx`;
        const file = existsSync(target) ? target : existsSync(alt) ? alt : undefined;
        if (!file) { bad.push(`${f}: ${path} -> no such page`); continue; }
        if (anchor) {
          const slugs = [...readFileSync(file, 'utf8').matchAll(/^#{1,6} (.+)$/gm)].map((h) => slug(h[1]!));
          if (!slugs.includes(anchor.slice(1))) bad.push(`${f}: ${path}${anchor} -> no such heading`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('the pages that make safety claims make the right ones (and none of the forbidden ones)', () => {
    const pay = readFileSync(`${DOCS}payments-and-recovery.mdx`, 'utf8');
    expect(pay).toMatch(/does NOT provide cross-instance duplicate-payment protection/);
    expect(pay).toMatch(/onBeforeSubmit/); expect(pay).toMatch(/recover\(/);
    for (const f of ['index', 'security', 'limitations', 'payments-and-recovery', 'quickstart']) {
      expect(readFileSync(`${DOCS}${f}.mdx`, 'utf8'), f).not.toMatch(/production[- ]ready|fully verified|guarantees? (against )?double|cannot double/i);
    }
    expect(readFileSync(`${DOCS}index.mdx`, 'utf8')).toMatch(/B6.*pending|pending.*B6/is);
  });
});
