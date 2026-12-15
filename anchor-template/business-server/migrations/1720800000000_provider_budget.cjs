/* eslint-disable */
// Shared provider-call budget: ONE counter per (credential, minute bucket, class) in Postgres, so every instance that shares an API credential and a
// database draws from the same allowance (the in-memory limiter in the HTTP layer is per process and cannot).
exports.shorthands = undefined;
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS nordstern.provider_budget (
      scope   TEXT   NOT NULL,         -- provider + a short fingerprint of the credential (never the credential)
      class   TEXT   NOT NULL,         -- 'read' | 'write'
      bucket  BIGINT NOT NULL,         -- minute number (epoch seconds / 60)
      n       INTEGER NOT NULL,
      PRIMARY KEY (scope, class, bucket)
    );
  `);
};
exports.down = (pgm) => { pgm.sql(`DROP TABLE IF EXISTS nordstern.provider_budget;`); };
