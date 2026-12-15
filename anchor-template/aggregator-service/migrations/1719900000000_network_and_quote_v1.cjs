/* eslint-disable */
// M0 (SDK groundwork) — additive only; safe on existing aggregator databases.
//   anchors.network          : which Stellar network the anchor serves. Defaults to THIS
//                              aggregator's network (STELLAR_NETWORK) so rows registered
//                              before this migration stay routable, then the aggregator
//                              refuses to route across networks.
//   quotes.side / asset_*    : /v1 quotes are two-directional and issuer-qualified.
//                              Legacy rows keep working (side defaults to 'buy').

exports.shorthands = undefined;

const net = /^(public|mainnet)$/i.test(process.env.STELLAR_NETWORK || '') ? 'mainnet' : 'testnet';

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE aggregator.anchors ADD COLUMN IF NOT EXISTS network VARCHAR(10) NOT NULL DEFAULT '${net}';
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS side VARCHAR(4) NOT NULL DEFAULT 'buy';
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS dest_asset_issuer VARCHAR(56);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS asset_amount NUMERIC(24, 7);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS fee_asset NUMERIC(24, 7);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS rate_source VARCHAR(60);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS limit_min NUMERIC(24, 7);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS limit_max NUMERIC(24, 7);
    ALTER TABLE aggregator.quotes  ADD COLUMN IF NOT EXISTS limit_source VARCHAR(10);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS limit_source;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS limit_max;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS limit_min;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS rate_source;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS fee_asset;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS asset_amount;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS dest_asset_issuer;
    ALTER TABLE aggregator.quotes  DROP COLUMN IF EXISTS side;
    ALTER TABLE aggregator.anchors DROP COLUMN IF EXISTS network;
  `);
};
