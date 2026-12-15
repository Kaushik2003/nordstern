/* eslint-disable */
// R5 — financial audit metadata. Additive only: nullable columns recording WHAT the independent price reference said at the
// moment a rate was locked (never used to price). NULL for every pre-existing row and whenever the guard was off/unavailable.
exports.shorthands = undefined;
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE nordstern.razorpay_payments
      ADD COLUMN IF NOT EXISTS reference_inr_per_usdc TEXT,
      ADD COLUMN IF NOT EXISTS reference_as_of        TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS deviation_bps          NUMERIC(10,1),
      ADD COLUMN IF NOT EXISTS guard_status           TEXT,
      ADD COLUMN IF NOT EXISTS guard_mode             TEXT;
    -- withdrawal_quotes already has reference/deviation/status/mode (R4); add the reference timestamp. (ADD COLUMN is not
    -- an UPDATE, so the immutability trigger is unaffected, and existing rows are untouched.)
    ALTER TABLE nordstern.withdrawal_quotes ADD COLUMN IF NOT EXISTS reference_as_of TIMESTAMPTZ;
  `);
};
exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE nordstern.withdrawal_quotes DROP COLUMN IF EXISTS reference_as_of;
    ALTER TABLE nordstern.razorpay_payments
      DROP COLUMN IF EXISTS guard_mode, DROP COLUMN IF EXISTS guard_status, DROP COLUMN IF EXISTS deviation_bps,
      DROP COLUMN IF EXISTS reference_as_of, DROP COLUMN IF EXISTS reference_inr_per_usdc;
  `);
};
