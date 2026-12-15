/* eslint-disable */
// International QR payments ("pay abroad"): a SEPARATE capability from the INR anchor flow. Durable order state, an append-only
// event log, and the payer (customer -> provider user) mapping. Testnet-only by construction (see src/qrpay/config.ts).
exports.shorthands = undefined;
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS nordstern.qr_payers (
      customer_id      TEXT PRIMARY KEY,
      provider         TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      wallet_address   TEXT,
      kyc_status       TEXT NOT NULL DEFAULT 'unknown',     -- status only: no KYC data is ever stored here
      blocked_until    TIMESTAMPTZ,                          -- provider 429 back-off
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (provider, provider_user_id)
    );

    CREATE TABLE IF NOT EXISTS nordstern.qr_payments (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_id       TEXT NOT NULL,
      provider          TEXT NOT NULL,
      provider_user_id  TEXT NOT NULL,
      payer_address     TEXT NOT NULL,
      state             TEXT NOT NULL,
      country           TEXT NOT NULL,
      qr_hash           TEXT NOT NULL,                       -- sha256 of the QR string (the string itself is not stored)
      beneficiary       TEXT,                                -- display only
      fiat_amount       NUMERIC(20,4) NOT NULL,
      fiat_currency     TEXT NOT NULL,
      quote_id          TEXT NOT NULL,
      quote_expires_at  TIMESTAMPTZ NOT NULL,
      settlement_amount TEXT,                                -- decimal string, 7dp, as the provider quoted it
      provider_order_id TEXT,
      deposit_address   TEXT,
      memo              TEXT,
      order_expires_at  TIMESTAMPTZ,                         -- the PROVIDER's expiresAt, never a constant
      unsigned_xdr      TEXT,
      tx_hash           TEXT,
      signed_xdr        TEXT,
      ledger            BIGINT,
      onchain_at        TIMESTAMPTZ,
      provider_status   INTEGER,
      provider_label    TEXT,
      verify_attempts   INTEGER NOT NULL DEFAULT 0,
      next_action_at    TIMESTAMPTZ,
      review_reason     TEXT,
      review_resolution TEXT,
      resolved_by       TEXT,
      resolved_note     TEXT,
      resolved_at       TIMESTAMPTZ,
      last_error        TEXT,
      claimed_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
      -- a quote is single-use at the provider: ONE claim per (customer, quote), however many times the client retries
      UNIQUE (customer_id, quote_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS qr_payments_order_uq ON nordstern.qr_payments (provider_order_id) WHERE provider_order_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS qr_payments_txhash_uq ON nordstern.qr_payments (tx_hash) WHERE tx_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS qr_payments_open_idx ON nordstern.qr_payments (state) WHERE state NOT IN ('completed','failed_unpaid','expired_unpaid','rejected','resolved');
    CREATE INDEX IF NOT EXISTS qr_payments_customer_idx ON nordstern.qr_payments (customer_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS nordstern.qr_payment_events (
      id         BIGSERIAL PRIMARY KEY,
      payment_id UUID NOT NULL REFERENCES nordstern.qr_payments(id),
      at         TIMESTAMPTZ NOT NULL DEFAULT now(),
      kind       TEXT NOT NULL,
      from_state TEXT,
      to_state   TEXT,
      detail     TEXT                                         -- redacted, short
    );
    CREATE INDEX IF NOT EXISTS qr_payment_events_payment_idx ON nordstern.qr_payment_events (payment_id, id);
  `);
};
exports.down = (pgm) => { pgm.sql(`DROP TABLE IF EXISTS nordstern.qr_payment_events; DROP TABLE IF EXISTS nordstern.qr_payments; DROP TABLE IF EXISTS nordstern.qr_payers;`); };
