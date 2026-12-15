import { RateProvider, RateQuote, RateUnavailableError } from './RateProvider.js';

// A DELIBERATELY configured fixed price: the custom self-issued token's price set by its founder, or an
// explicit test fixture. It has NO default: with RATE_INR_USD unset or invalid it reports the rate as
// unavailable rather than inventing one.
export class MockRateProvider implements RateProvider {
  async quote(): Promise<RateQuote> {
    const rate = process.env.RATE_INR_USD ?? '';
    if (!/^\d+(\.\d+)?$/.test(rate) || Number(rate) <= 0) throw new RateUnavailableError('fixed price not configured: set RATE_INR_USD to a positive decimal');
    return { inrPerUsdc: rate, source: 'mock', asOf: new Date().toISOString() };
  }
}
