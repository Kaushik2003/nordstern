import { describe, expect, it } from 'vitest';
import {
  AmountOutOfLimitsError, ApiError, errorFromResponse, InvalidParameterError, isNordsternError, NoEligibleAnchorError, NordsternError,
  NotFoundError, RateLimitedError, ServiceUnavailableError,
} from '../src/index.js';

const ctx = { method: 'POST', path: '/v1/quotes' };

describe('error mapping (server → typed)', () => {
  it('maps the aggregator codes and statuses', () => {
    expect(errorFromResponse(422, { error: { code: 'amount_out_of_limits', message: 'm', details: [{ anchorId: 'a' }] } }, ctx)).toBeInstanceOf(AmountOutOfLimitsError);
    expect(errorFromResponse(404, { error: { code: 'no_eligible_anchor', message: 'm' } }, ctx)).toBeInstanceOf(NoEligibleAnchorError);
    expect(errorFromResponse(400, { error: { code: 'invalid_request', message: 'm' } }, ctx)).toBeInstanceOf(InvalidParameterError);
    expect(errorFromResponse(404, { error: { code: 'quote_not_found', message: 'm' } }, ctx)).toBeInstanceOf(NotFoundError);
    expect(errorFromResponse(429, {}, ctx, 2000)).toMatchObject({ code: 'rate_limited', retryAfterMs: 2000 });
    expect(errorFromResponse(503, {}, ctx)).toBeInstanceOf(ServiceUnavailableError);
    expect(errorFromResponse(500, 'junk', ctx)).toBeInstanceOf(ApiError);
  });
  it('keeps server code + details for programmatic use', () => {
    const e = errorFromResponse(422, { error: { code: 'amount_out_of_limits', message: 'x', details: [1] } }, ctx);
    expect(e.context).toMatchObject({ status: 422, apiCode: 'amount_out_of_limits', details: [1], method: 'POST', path: '/v1/quotes' });
  });
  it('tolerates garbage bodies without throwing', () => {
    for (const body of [null, undefined, 42, 'x', [], { error: 'str' }, { error: { code: 5, message: {} } }]) {
      expect(() => errorFromResponse(500, body, ctx)).not.toThrow();
    }
  });
  it('is a NordsternError with a stable name and a sanitized toJSON (no cause)', () => {
    const cause = new Error('socket leaked https://secret@host/?token=abc');
    const e = new NordsternError('network_error', 'Could not reach the Nordstern API', { cause, context: ctx });
    expect(isNordsternError(e)).toBe(true);
    expect(e.cause).toBe(cause);
    expect(JSON.stringify(e)).not.toMatch(/secret|token/);
    expect(new NotFoundError('x').name).toBe('NotFoundError');
  });
});
