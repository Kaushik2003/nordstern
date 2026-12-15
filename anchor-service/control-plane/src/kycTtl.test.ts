import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kycReverifyEnv, MAX_KYC_TTL_SECONDS, MIN_KYC_TTL_SECONDS } from './kycTtl.js';

test('a valid value is forwarded', () => {
  assert.deepEqual(kycReverifyEnv('86400'), ['KYC_REVERIFY_TTL_SECONDS=86400']);
  assert.deepEqual(kycReverifyEnv(' 3600 '), ['KYC_REVERIFY_TTL_SECONDS=3600']);
});

test('unset or empty keeps the business-server default', () => {
  assert.deepEqual(kycReverifyEnv(undefined), []);
  assert.deepEqual(kycReverifyEnv(''), []);
});

test('invalid values are ignored rather than producing a broken anchor', () => {
  for (const bad of ['abc', '-5', '1.5', '1e6', '0', String(MIN_KYC_TTL_SECONDS - 1), String(MAX_KYC_TTL_SECONDS + 1), '9'.repeat(30)])
    assert.deepEqual(kycReverifyEnv(bad), [], `${bad} must be ignored`);
});
