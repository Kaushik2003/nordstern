/* eslint-disable */
// R4 safety follow-up. Additive/upgrade-safe over 1720200000000 (which may already be applied):
//  - treasury_inbound: EVERY inbound USDC payment to the treasury, one row per Stellar payment OPERATION (not tx hash;
//    one transaction can carry several payments). Filled from a durable Horizon cursor, independent of any quote.
//  - treasury_scan_state: the durable cursor (so downtime / volume can never skip a payment).
//  - withdrawal_receipts: re-keyed by operation id; the tx hash stays as a plain column.
//  - withdrawal_excess: excess/duplicate funds tracked SEPARATELY from the agreed payout.
//  - withdrawal_quotes.memo unique: two withdrawals can never share a memo (a collision is refused, not mis-matched).
//  - withdrawal_payouts: allow the 'unknown' outcome state + provider idempotency key.

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS nordstern.treasury_inbound (
      operation_id TEXT PRIMARY KEY,
      tx_hash      TEXT NOT NULL,
      memo         TEXT,
      amount_usdc  TEXT NOT NULL,
      paid_at      TIMESTAMPTZ NOT NULL,
      paging_token TEXT NOT NULL,
      source       TEXT,
      ingested_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS treasury_inbound_memo ON nordstern.treasury_inbound (memo);
    CREATE INDEX IF NOT EXISTS treasury_inbound_tx ON nordstern.treasury_inbound (tx_hash);

    CREATE TABLE IF NOT EXISTS nordstern.treasury_scan_state (
      key        TEXT PRIMARY KEY,
      cursor     TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    -- Re-key receipts by payment operation. Existing rows (if any) used the tx hash as the identity: keep it as the op id.
    ALTER TABLE nordstern.withdrawal_receipts ADD COLUMN IF NOT EXISTS operation_id TEXT;
    UPDATE nordstern.withdrawal_receipts SET operation_id = stellar_tx_hash WHERE operation_id IS NULL;
    ALTER TABLE nordstern.withdrawal_receipts ALTER COLUMN operation_id SET NOT NULL;
    ALTER TABLE nordstern.withdrawal_receipts DROP CONSTRAINT IF EXISTS withdrawal_receipts_pkey;
    ALTER TABLE nordstern.withdrawal_receipts ADD PRIMARY KEY (operation_id);
    ALTER TABLE nordstern.withdrawal_receipts ADD COLUMN IF NOT EXISTS resolution_reason TEXT;
    CREATE INDEX IF NOT EXISTS withdrawal_receipts_hash ON nordstern.withdrawal_receipts (stellar_tx_hash);

    CREATE UNIQUE INDEX IF NOT EXISTS withdrawal_quotes_memo_unique ON nordstern.withdrawal_quotes (memo);

    CREATE TABLE IF NOT EXISTS nordstern.withdrawal_excess (
      id             BIGSERIAL PRIMARY KEY,
      operation_id   TEXT NOT NULL UNIQUE REFERENCES nordstern.withdrawal_receipts(operation_id),
      transaction_id TEXT NOT NULL,
      kind           TEXT NOT NULL CHECK (kind IN ('overpaid','duplicate')),
      excess_usdc    TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','refunded','retained')),
      refund_tx_hash TEXT,
      reason         TEXT,
      note           TEXT,
      resolved_by    TEXT,
      resolved_at    TIMESTAMPTZ,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    ALTER TABLE nordstern.withdrawal_payouts ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
    ALTER TABLE nordstern.withdrawal_payouts ADD COLUMN IF NOT EXISTS provider_checked_at TIMESTAMPTZ;
  `);
};

// NOTE: `down` deliberately KEEPS withdrawal_payouts.idempotency_key / provider_checked_at. They are additive, nullable, ignored by older code, and
// dropping them on a rollback would destroy the idempotency keys of in-flight payouts (a re-sent payout could then move money twice).
exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS nordstern.withdrawal_excess;
    DROP TABLE IF EXISTS nordstern.treasury_scan_state;
    DROP TABLE IF EXISTS nordstern.treasury_inbound;
    DROP INDEX IF EXISTS nordstern.withdrawal_quotes_memo_unique;
  `);
};
