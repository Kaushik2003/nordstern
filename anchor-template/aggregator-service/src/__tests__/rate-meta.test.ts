import { describe, expect, it } from 'vitest';
import { extractRateMeta, validateGuard, validateReference } from '../rateMeta.js';

const ref = { source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet', inrPerUsdc: '92.727511', asOf: '2026-12-11T10:00:00Z', ageSeconds: 120, note: 'free text we must not forward', inrUsd: '1' };
const guard = { status: 'warn', mode: 'advisory', blocked: false, deviationBps: 104.93, depegBps: 3.2, reasons: [{ code: 'deviation_warn', message: 'free text' }] };

describe('validateReference', () => {
  it('re-builds a minimal object (no free text, no extra fields)', () => {
    expect(validateReference(ref)).toEqual({ source: 'reflector', role: 'reference_only', referenceNetwork: 'mainnet', anchorNetwork: 'testnet', inrPerUsdc: '92.727511', asOf: '2026-12-11T10:00:00.000Z', ageSeconds: 120 });
  });
  it.each([
    ['wrong source', { source: 'chainlink' }], ['wrong role', { role: 'executable' }], ['bad network', { referenceNetwork: 'moon' }], ['non-decimal rate', { inrPerUsdc: '1e9' }],
    ['zero rate', { inrPerUsdc: '0' }], ['bad date', { asOf: 'soon' }], ['negative age', { ageSeconds: -1 }], ['fractional age', { ageSeconds: 1.5 }], ['string age', { ageSeconds: '5' }],
  ])('drops a reference with %s', (_n, o) => { expect(validateReference({ ...ref, ...o })).toBeUndefined(); });
  it('drops non-objects', () => { for (const x of [null, 'x', 5, [], undefined]) expect(validateReference(x)).toBeUndefined(); });
});

describe('validateGuard', () => {
  it('keeps fixed vocabulary only: reason CODES, never messages', () => {
    expect(validateGuard(guard)).toEqual({ status: 'warn', mode: 'advisory', blocked: false, deviationBps: 104.9, depegBps: 3.2, reasons: ['deviation_warn'] });
  });
  it('accepts null bps', () => { expect(validateGuard({ ...guard, deviationBps: null, depegBps: null })).toMatchObject({ deviationBps: null, depegBps: null }); });
  it.each([
    ['bad status', { status: 'great' }], ['bad mode', { mode: 'yolo' }], ['non-boolean blocked', { blocked: 'yes' }], ['NaN bps', { deviationBps: NaN }], ['negative bps', { depegBps: -1 }],
    ['too many reasons', { reasons: Array.from({ length: 11 }, () => ({ code: 'x' })) }], ['bad reason code', { reasons: [{ code: 'DROP TABLE' }] }], ['reasons not array', { reasons: 'a' }],
  ])('drops a guard with %s', (_n, o) => { expect(validateGuard({ ...guard, ...o })).toBeUndefined(); });
  it('a `blocked` claim must be consistent (enforce + block) or the whole guard is dropped', () => {
    expect(validateGuard({ ...guard, blocked: true })).toBeUndefined();
    expect(validateGuard({ ...guard, status: 'block', mode: 'advisory', blocked: true })).toBeUndefined();
    expect(validateGuard({ ...guard, status: 'block', mode: 'enforce', blocked: true })).toMatchObject({ blocked: true });
  });
});

describe('extractRateMeta', () => {
  it('drops each malformed part independently', () => {
    expect(extractRateMeta({ reference: { ...ref, source: 'x' }, guard })).toEqual({ guard: validateGuard(guard) });
    expect(extractRateMeta({ reference: ref, guard: 5 })).toEqual({ reference: validateReference(ref) });
    expect(extractRateMeta(null)).toEqual({}); expect(extractRateMeta({})).toEqual({});
  });
});
