import { pool } from './db.js';
import { rankRoutes } from './routing.js';
import { QUOTE_TTL_SECONDS } from './config.js';
import { anchorRate } from './quoteV1.js';

/** The anchor's pricing is unavailable. There is no aggregator default rate. */
export class RateUnavailableError extends Error {}

export interface Quote {
  id: string;
  fiatAmount: number;
  fiatCurrency: string;
  destAsset: string;
  paymentRail: string;
  fxRate: number;
  estimatedFees: number;
  settlementEstMins: number;
  anchorId: string;
  expiresAt: Date;
  reasoning: string;
}

export async function createQuote(
  fiatAmount: number,
  fiatCurrency: string,
  destAsset: string,
  paymentRail: string,
  userRegion?: string
): Promise<Quote> {
  // 1. Calculate optimal route using Routing Engine
  // The INR→token conversion needs a rate, and the only legitimate source is an anchor's OWN rate endpoint (no constant).
  const [first] = await rankRoutes(1e-7, fiatCurrency, destAsset, paymentRail, userRegion);
  const firstRate = await anchorRate(first);
  if (!firstRate.ok) throw new RateUnavailableError(`rate unavailable from anchor ${first.anchorId}`);
  const tokenAmt = fiatAmount / Number(firstRate.rate.toString());

  const [best] = await rankRoutes(tokenAmt, fiatCurrency, destAsset, paymentRail, userRegion);
  const routeRate = best.anchorId === first.anchorId ? firstRate : await anchorRate(best);
  // Legacy response shape: drop the internal fee-schedule fields.
  const { feeFixed: _f, feePercent: _p, registryLimits: _l, ...route } = best;
  if (!routeRate.ok) throw new RateUnavailableError(`rate unavailable from anchor ${route.anchorId}`);
  const anchorFxRate = Number(routeRate.rate.toString());   // the chosen anchor's own rate

  // 2. Compute quote parameters
  const expiresAt = new Date(Date.now() + QUOTE_TTL_SECONDS * 1000);
  
  // Calculate total fees in fiat (INR)
  const estimatedFeesInFiat = route.fees * anchorFxRate;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Insert Quote
    const quoteRes = await client.query(
      `INSERT INTO aggregator.quotes (fiat_amount, fiat_currency, dest_asset, payment_rail, fx_rate, estimated_fees, settlement_est_mins, anchor_id, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [fiatAmount, fiatCurrency, destAsset, paymentRail, anchorFxRate, estimatedFeesInFiat, route.settlementMins, route.anchorId, expiresAt]
    );

    const quoteId = quoteRes.rows[0].id;

    // Log Routing Decision for observability
    const scores = {
      score: route.score,
      breakdown: route.breakdown
    };
    await client.query(
      `INSERT INTO aggregator.routing_decisions (quote_id, preferred_anchor_id, scores, reason)
       VALUES ($1, $2, $3, $4)`,
      [quoteId, route.anchorId, scores, route.reasoning]
    );

    await client.query('COMMIT');

    return {
      id: quoteId,
      fiatAmount,
      fiatCurrency,
      destAsset,
      paymentRail,
      fxRate: anchorFxRate,
      estimatedFees: estimatedFeesInFiat,
      settlementEstMins: route.settlementMins,
      anchorId: route.anchorId,
      expiresAt,
      reasoning: route.reasoning
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getQuote(quoteId: string): Promise<any> {
  const { rows } = await pool.query(
    `SELECT q.*, r.reason 
     FROM aggregator.quotes q
     LEFT JOIN aggregator.routing_decisions r ON r.quote_id = q.id
     WHERE q.id = $1`,
    [quoteId]
  );
  if (rows.length === 0) return null;
  return rows[0];
}
