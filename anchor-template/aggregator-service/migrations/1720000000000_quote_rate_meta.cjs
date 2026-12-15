/* eslint-disable */
// R6 — additive: advisory price-oracle metadata (reference + guard, as VALIDATED by the aggregator) stored with the
// quote so GET /v1/quotes/:id returns what the original response did. NULL for every pre-existing row.
exports.shorthands = undefined;
exports.up = (pgm) => { pgm.sql(`ALTER TABLE aggregator.quotes ADD COLUMN IF NOT EXISTS rate_meta JSONB;`); };
exports.down = (pgm) => { pgm.sql(`ALTER TABLE aggregator.quotes DROP COLUMN IF EXISTS rate_meta;`); };
