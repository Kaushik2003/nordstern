/* eslint-disable */
// Withdrawal rate lock (R4). Additive only.
//  - withdrawal_quotes: IMMUTABLE record of what the customer agreed to (one per SEP-24 transaction).
//  - withdrawal_receipts: every on-chain payment seen for a withdrawal, classified against its quote and keyed by the
//    Stellar tx hash (so duplicate callbacks / re-scans are idempotent). Anything not 'accepted' awaits operator review.

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS nordstern.withdrawal_quotes (
      id                     BIGSERIAL PRIMARY KEY,
      transaction_id         TEXT NOT NULL UNIQUE,
      amount_usdc            TEXT NOT NULL,
      inr_per_usdc           TEXT NOT NULL,
      gross_inr              TEXT NOT NULL,
      fee_inr                TEXT NOT NULL,
      amount_inr             TEXT NOT NULL,
      rate_source            TEXT NOT NULL,
      memo                   TEXT NOT NULL,
      locked_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at             TIMESTAMPTZ NOT NULL,
      -- audit: independent reference at lock time (never used to price)
      reference_inr_per_usdc TEXT,
      deviation_bps          NUMERIC(10,1),
      guard_status           TEXT,
      guard_mode             TEXT
    );

    CREATE OR REPLACE FUNCTION nordstern.withdrawal_quotes_immutable() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'withdrawal_quotes rows are immutable (agreed customer terms)';
    END; $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS withdrawal_quotes_immutable ON nordstern.withdrawal_quotes;
    CREATE TRIGGER withdrawal_quotes_immutable BEFORE UPDATE OR DELETE ON nordstern.withdrawal_quotes
      FOR EACH ROW EXECUTE FUNCTION nordstern.withdrawal_quotes_immutable();

    CREATE TABLE IF NOT EXISTS nordstern.withdrawal_receipts (
      stellar_tx_hash  TEXT PRIMARY KEY,
      transaction_id   TEXT NOT NULL,
      quote_id         BIGINT REFERENCES nordstern.withdrawal_quotes(id),
      amount_usdc      TEXT NOT NULL,
      paid_at          TIMESTAMPTZ NOT NULL,
      classification   TEXT NOT NULL CHECK (classification IN
                         ('accepted','late','partial','overpaid','before_quote','no_quote','duplicate')),
      detail           JSONB NOT NULL DEFAULT '{}'::jsonb,
      review_status    TEXT NOT NULL DEFAULT 'none' CHECK (review_status IN ('none','open','approved','rejected')),
      approved_inr     TEXT,
      resolved_by      TEXT,
      resolution_note  TEXT,
      resolved_at      TIMESTAMPTZ,
      detected_at      TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    -- At most ONE payment can be the accepted funding of a withdrawal (backstop to the advisory lock).
    CREATE UNIQUE INDEX IF NOT EXISTS withdrawal_one_accepted
      ON nordstern.withdrawal_receipts (transaction_id) WHERE classification = 'accepted';
    CREATE INDEX IF NOT EXISTS withdrawal_receipts_tx ON nordstern.withdrawal_receipts (transaction_id);
    CREATE INDEX IF NOT EXISTS withdrawal_receipts_open ON nordstern.withdrawal_receipts (review_status) WHERE review_status IN ('open','approved');
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS nordstern.withdrawal_receipts;
    DROP TRIGGER IF EXISTS withdrawal_quotes_immutable ON nordstern.withdrawal_quotes;
    DROP TABLE IF EXISTS nordstern.withdrawal_quotes;
    DROP FUNCTION IF EXISTS nordstern.withdrawal_quotes_immutable();
  `);
};
