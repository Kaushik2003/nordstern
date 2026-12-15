/* eslint-disable */
// QR payments hardening: multi-instance reconcile leases, conclusive-recovery bookkeeping, and the display facts the customer must see
// (beneficiary, masked account, fees, exchange rate) so the app never has to guess.
exports.shorthands = undefined;
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE nordstern.qr_payments
      ADD COLUMN IF NOT EXISTS lease_until   TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS recovery_scans INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_scan_at  TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS account_masked TEXT,
      ADD COLUMN IF NOT EXISTS bank_name     TEXT,
      ADD COLUMN IF NOT EXISTS exchange_rate TEXT,
      ADD COLUMN IF NOT EXISTS quote_fees    TEXT;           -- JSON: protocolFeeUsd / minimumFeeUsd / tenantFeeUsd as quoted
    CREATE INDEX IF NOT EXISTS qr_payments_lease_idx ON nordstern.qr_payments (lease_until) WHERE state NOT IN ('completed','failed_unpaid','expired_unpaid','rejected','resolved','needs_review');
  `);
};
exports.down = (pgm) => { pgm.sql(`ALTER TABLE nordstern.qr_payments DROP COLUMN IF EXISTS lease_until, DROP COLUMN IF EXISTS recovery_scans, DROP COLUMN IF EXISTS last_scan_at, DROP COLUMN IF EXISTS account_masked, DROP COLUMN IF EXISTS bank_name, DROP COLUMN IF EXISTS exchange_rate, DROP COLUMN IF EXISTS quote_fees;`); };
