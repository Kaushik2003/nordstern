/* eslint-disable */
// A fiat refund and an on-chain delivery for the same deposit must be MUTUALLY EXCLUSIVE. Refunding writes a tombstone here
// (under the same per-deposit lock the release claim takes), and no release can ever be claimed or re-driven once it exists.
exports.shorthands = undefined;
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS nordstern.deposit_refunds (
      transaction_id TEXT PRIMARY KEY,
      refunded_by    TEXT NOT NULL,
      reason         TEXT NOT NULL,
      note           TEXT NOT NULL,
      release_status TEXT,                 -- what the release looked like when it was refunded (audit)
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
};
exports.down = (pgm) => { pgm.sql(`DROP TABLE IF EXISTS nordstern.deposit_refunds;`); };
