import { relations, sql } from 'drizzle-orm';
import {
  pgTable, pgEnum, uuid, varchar, text, integer, jsonb, timestamp, index, uniqueIndex,
} from 'drizzle-orm/pg-core';

// ════════════════════════════════════════════════════════════════════════════
// NordStern Control Plane — schema (Phase 3, refined)
//
// Tenancy: `organizations` is the tenant. Under an org sit `projects`
// (Stripe-style environment containers: sandbox / production / demo / testing).
// Anchors, api_keys, secrets, and provisioning jobs scope to a project (+ org).
// `users` are global identities (join many orgs via `memberships`).
// Every tenant-owned row carries `organization_id` for the central tenant guard.
// ════════════════════════════════════════════════════════════════════════════

// ── Enums ───────────────────────────────────────────────────────────────────
export const membershipRole     = pgEnum('membership_role', ['owner', 'admin', 'member', 'billing']);
export const invitationStatus   = pgEnum('invitation_status', ['pending', 'accepted', 'revoked', 'expired']);
export const organizationStatus = pgEnum('organization_status', ['active', 'suspended']);
export const userStatus         = pgEnum('user_status', ['active', 'suspended']);
export const apiKeyStatus       = pgEnum('api_key_status', ['active', 'revoked']);
export const anchorStatus       = pgEnum('anchor_status', ['draft', 'provisioning', 'active', 'error', 'suspended', 'removed']);
export const network            = pgEnum('network', ['testnet', 'mainnet']);
export const environment        = pgEnum('environment', ['sandbox', 'production', 'demo', 'testing']);
export const provisioningStatus = pgEnum('provisioning_status', ['pending', 'running', 'failed', 'completed', 'cancelled']);

// Reusable timestamp columns.
const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
};

// ── Identity (global) ────────────────────────────────────────────────────────
// Operators/founders. Auth is email + OTP only — no passwords. Email is inherently
// verified on first OTP login, so there is no separate verification/reset flow.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull(),          // stored lower-cased
  fullName: varchar('full_name', { length: 255 }),             // set at registration; may be blank pre-name
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  status: userStatus('status').default('active').notNull(),
  ...timestamps,
}, (t) => [uniqueIndex('users_email_uq').on(t.email)]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'set null' }), // active org context
  refreshTokenHash: varchar('refresh_token_hash', { length: 255 }).notNull(),
  userAgent: varchar('user_agent', { length: 512 }),
  ip: varchar('ip', { length: 64 }),
  rotatedFrom: uuid('rotated_from'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('sessions_refresh_uq').on(t.refreshTokenHash),
  index('sessions_user_idx').on(t.userId),
]);

// ── Tenancy ──────────────────────────────────────────────────────────────────
export const organizations = pgTable('organizations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull(),           // acme → acme.nordstern.dev
  website: varchar('website', { length: 255 }),
  country: varchar('country', { length: 100 }),
  teamSize: varchar('team_size', { length: 50 }),             // onboarding step 2
  primaryGoal: varchar('primary_goal', { length: 50 }),       // onboarding step 3
  status: organizationStatus('status').default('active').notNull(),
  ...timestamps,
}, (t) => [uniqueIndex('organizations_slug_uq').on(t.slug)]);

// Mutable preferences kept out of `organizations` so it doesn't accrue columns.
export const organizationSettings = pgTable('organization_settings', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id, { onDelete: 'cascade' }),
  timezone: varchar('timezone', { length: 64 }).default('UTC').notNull(),
  locale: varchar('locale', { length: 16 }).default('en').notNull(),
  currency: varchar('currency', { length: 8 }).default('USD').notNull(),
  theme: varchar('theme', { length: 16 }).default('light').notNull(),
  preferences: jsonb('preferences').$type<Record<string, unknown>>().default(sql`'{}'::jsonb`).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
});

export const memberships = pgTable('memberships', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: membershipRole('role').default('member').notNull(),
  ...timestamps,
}, (t) => [
  uniqueIndex('memberships_org_user_uq').on(t.organizationId, t.userId),
  index('memberships_user_idx').on(t.userId),
  index('memberships_org_idx').on(t.organizationId),
]);

export const invitations = pgTable('invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  email: varchar('email', { length: 255 }).notNull(),
  role: membershipRole('role').default('member').notNull(),
  tokenHash: varchar('token_hash', { length: 255 }).notNull(),
  invitedByUserId: uuid('invited_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  status: invitationStatus('status').default('pending').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('invitations_token_uq').on(t.tokenHash),
  index('invitations_org_idx').on(t.organizationId),
  index('invitations_email_idx').on(t.email),
]);

// ── Projects (environment containers) ────────────────────────────────────────
export const projects = pgTable('projects', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull(),
  environment: environment('environment').default('sandbox').notNull(),
  ...timestamps,
}, (t) => [
  uniqueIndex('projects_org_slug_uq').on(t.organizationId, t.slug),
  index('projects_org_idx').on(t.organizationId),
]);

// Anchor stub — belongs to a project; inherits environment from it. Provisioning
// fields land when we wire the Data Plane.
export const anchors = pgTable('anchors', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 255 }).notNull(),
  slug: varchar('slug', { length: 100 }).notNull(),
  status: anchorStatus('status').default('draft').notNull(),
  network: network('network').default('testnet').notNull(),
  // White-label brand identity — an OPEN jsonb so we can add secondary accent, theme,
  // fonts, hero image, marketing copy, or email branding later WITHOUT a schema change.
  // Known keys today: { displayName, accent(hex), logoUrl, supportEmail, websiteUrl,
  // privacyUrl, termsUrl }. Missing keys fall back to sensible defaults at render.
  branding: jsonb('branding').$type<Record<string, string>>().default(sql`'{}'::jsonb`).notNull(),
  ...timestamps,
}, (t) => [
  uniqueIndex('anchors_org_slug_uq').on(t.organizationId, t.slug),
  index('anchors_org_idx').on(t.organizationId),
  index('anchors_project_idx').on(t.projectId),
]);

// ── Secret references (PSP/banking credentials) ──────────────────────────────
// Metadata ONLY — never a credential value. The values live in the SecretStore
// (AWS Secrets Manager / LocalStack). One row per (anchor, provider); all rows for
// an anchor share the per-anchor `secret_path` (`nordstern/{env}/anchor/{slug}`),
// matching the prod Terraform + External Secrets Operator convention. `keyNames`
// is the non-secret list of which env keys are set — it powers the masked operator
// UI without ever reading a value. See decision-log DL-010.
export const secretRefs = pgTable('secret_refs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  anchorId: uuid('anchor_id').references(() => anchors.id, { onDelete: 'cascade' }),
  slug: varchar('slug', { length: 100 }).notNull(),
  provider: varchar('provider', { length: 40 }).notNull(),          // razorpay|cashfree|didit|treasury
  secretProvider: varchar('secret_provider', { length: 20 }).notNull(), // aws|memory
  secretPath: varchar('secret_path', { length: 255 }).notNull(),
  keyNames: jsonb('key_names').$type<string[]>().default(sql`'[]'::jsonb`).notNull(),
  lastRotatedAt: timestamp('last_rotated_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  uniqueIndex('secret_refs_slug_provider_uq').on(t.slug, t.provider),
  index('secret_refs_org_idx').on(t.organizationId),
]);

// ── Credentials & secrets ────────────────────────────────────────────────────
export const apiKeys = pgTable('api_keys', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }), // null = org-level mgmt key
  name: varchar('name', { length: 255 }).notNull(),
  keyPrefix: varchar('key_prefix', { length: 32 }).notNull(),  // shown for identification
  keyHash: varchar('key_hash', { length: 255 }).notNull(),     // hash of the full secret
  last4: varchar('last4', { length: 8 }).notNull(),
  scopes: jsonb('scopes').$type<string[]>().default(sql`'[]'::jsonb`).notNull(), // read|write|admin|anchor|payments
  status: apiKeyStatus('status').default('active').notNull(),
  createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  uniqueIndex('api_keys_hash_uq').on(t.keyHash),
  index('api_keys_org_idx').on(t.organizationId),
  index('api_keys_project_idx').on(t.projectId),
  index('api_keys_prefix_idx').on(t.keyPrefix),
]);

// Encrypted-at-rest secrets (envelope encryption; ciphertext/iv/tag). Never store
// Stellar seeds, webhook secrets, OAuth tokens, or provider creds in plaintext.
export const tenantSecrets = pgTable('tenant_secrets', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 64 }).notNull(),   // stellar_secret_key | webhook_secret | oauth_token | provider_credential | ...
  name: varchar('name', { length: 255 }).notNull(),
  ciphertext: text('ciphertext').notNull(),
  iv: varchar('iv', { length: 64 }).notNull(),
  tag: varchar('tag', { length: 64 }).notNull(),
  metadata: jsonb('metadata'),                        // non-secret context (e.g. provider name)
  createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('tenant_secrets_org_idx').on(t.organizationId),
  index('tenant_secrets_project_idx').on(t.projectId),
  index('tenant_secrets_kind_idx').on(t.kind),
]);

// ── Async provisioning ───────────────────────────────────────────────────────
export const provisioningJobs = pgTable('provisioning_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  anchorId: uuid('anchor_id').references(() => anchors.id, { onDelete: 'set null' }),
  type: varchar('type', { length: 64 }).notNull(),   // anchor.provision | anchor.teardown | ...
  status: provisioningStatus('status').default('pending').notNull(),
  attempts: integer('attempts').default(0).notNull(),
  payload: jsonb('payload'),                          // request spec
  result: jsonb('result'),                            // output
  error: text('error'),
  requestedByUserId: uuid('requested_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [
  index('prov_jobs_org_idx').on(t.organizationId),
  index('prov_jobs_project_idx').on(t.projectId),
  index('prov_jobs_anchor_idx').on(t.anchorId),
  index('prov_jobs_status_idx').on(t.status),
]);

// ── Audit (append-only) ──────────────────────────────────────────────────────
export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').references(() => organizations.id, { onDelete: 'set null' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  actorType: varchar('actor_type', { length: 32 }),  // user | system | api_key
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: varchar('action', { length: 100 }).notNull(),        // e.g. 'user.login', 'org.member.invited'
  resourceType: varchar('resource_type', { length: 100 }),
  resourceId: varchar('resource_id', { length: 255 }),
  metadata: jsonb('metadata'),
  requestId: varchar('request_id', { length: 64 }),
  ip: varchar('ip', { length: 64 }),
  userAgent: varchar('user_agent', { length: 512 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('audit_logs_org_created_idx').on(t.organizationId, t.createdAt),
  index('audit_logs_actor_idx').on(t.actorUserId),
  index('audit_logs_request_idx').on(t.requestId),
]);

// ── Relations ────────────────────────────────────────────────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
  sessions: many(sessions),
}));

export const organizationsRelations = relations(organizations, ({ one, many }) => ({
  settings: one(organizationSettings),
  memberships: many(memberships),
  invitations: many(invitations),
  projects: many(projects),
  anchors: many(anchors),
  apiKeys: many(apiKeys),
  secrets: many(tenantSecrets),
  provisioningJobs: many(provisioningJobs),
}));

export const organizationSettingsRelations = relations(organizationSettings, ({ one }) => ({
  organization: one(organizations, { fields: [organizationSettings.organizationId], references: [organizations.id] }),
}));

export const membershipsRelations = relations(memberships, ({ one }) => ({
  organization: one(organizations, { fields: [memberships.organizationId], references: [organizations.id] }),
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
}));

export const invitationsRelations = relations(invitations, ({ one }) => ({
  organization: one(organizations, { fields: [invitations.organizationId], references: [organizations.id] }),
  invitedBy: one(users, { fields: [invitations.invitedByUserId], references: [users.id] }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
  organization: one(organizations, { fields: [sessions.organizationId], references: [organizations.id] }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  organization: one(organizations, { fields: [projects.organizationId], references: [organizations.id] }),
  anchors: many(anchors),
  apiKeys: many(apiKeys),
  secrets: many(tenantSecrets),
  provisioningJobs: many(provisioningJobs),
}));

export const anchorsRelations = relations(anchors, ({ one, many }) => ({
  organization: one(organizations, { fields: [anchors.organizationId], references: [organizations.id] }),
  project: one(projects, { fields: [anchors.projectId], references: [projects.id] }),
  provisioningJobs: many(provisioningJobs),
}));

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  organization: one(organizations, { fields: [apiKeys.organizationId], references: [organizations.id] }),
  project: one(projects, { fields: [apiKeys.projectId], references: [projects.id] }),
  createdBy: one(users, { fields: [apiKeys.createdByUserId], references: [users.id] }),
}));

export const tenantSecretsRelations = relations(tenantSecrets, ({ one }) => ({
  organization: one(organizations, { fields: [tenantSecrets.organizationId], references: [organizations.id] }),
  project: one(projects, { fields: [tenantSecrets.projectId], references: [projects.id] }),
}));

export const provisioningJobsRelations = relations(provisioningJobs, ({ one }) => ({
  organization: one(organizations, { fields: [provisioningJobs.organizationId], references: [organizations.id] }),
  project: one(projects, { fields: [provisioningJobs.projectId], references: [projects.id] }),
  anchor: one(anchors, { fields: [provisioningJobs.anchorId], references: [anchors.id] }),
}));

// ── Applications (onboarding wizard submission data) ─────────────────────────
// `profile` = business identity (name, contact, email, country, fiat, markets,
// optional registration). `product` = launch mode (test|production), rails, limits,
// fees. No Stellar internals and no BYO-KYC vendor — NordStern owns both. Secret
// payment-provider credentials are captured later, at invitation redemption.
export const applications = pgTable('applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  profile: jsonb('profile').notNull(),
  product: jsonb('product').notNull(),
  status: varchar('status', { length: 30 }).default('applied').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
});

// ── One-Time Cryptographic Invitations ───────────────────────────────────────
export const anchorInvitations = pgTable('anchor_invitations', {
  id: uuid('id').primaryKey().defaultRandom(),
  applicationId: uuid('application_id').references(() => applications.id, { onDelete: 'cascade' }),
  email: varchar('email', { length: 255 }).notNull(),
  tokenHash: varchar('token_hash', { length: 64 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, (t) => [
  uniqueIndex('anchor_invites_email_uq').on(t.email),
  uniqueIndex('anchor_invites_token_uq').on(t.tokenHash),
]);


// ════════════════════════════════════════════════════════════════════════════
// Customer identity (end-users of anchors) — CENTRAL & distinct from operator `users`.
// A customer's primary identity is their EMAIL; auth is email + OTP only (no passwords).
// Wallets are secondary attachments (0..N). KYC (DIDIT) is stored here so it can be
// reused across anchors ("verify once"). The account owns profile/KYC/wallets/prefs —
// never the wallet itself. No custody assumption: the wallet layer is swappable.
// ════════════════════════════════════════════════════════════════════════════
export const customerKycStatus = pgEnum('customer_kyc_status', ['unverified', 'pending', 'approved', 'declined']);

export const customers = pgTable('customers', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull(),            // stored lower-cased
  fullName: varchar('full_name', { length: 255 }),
  kycStatus: customerKycStatus('kyc_status').default('unverified').notNull(),
  diditSessionId: varchar('didit_session_id', { length: 128 }),
  diditVerifiedAt: timestamp('didit_verified_at', { withTimezone: true }),
  preferences: jsonb('preferences').$type<Record<string, unknown>>().default({}).notNull(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex('customers_email_uq').on(t.email)]);

// Shared email-OTP challenge for BOTH audiences. `audience` scopes a code to an identity
// domain so an operator code can never sign a customer in (or vice versa) — authentication
// is unified, authorization stays separate. Only the hash is stored.
export const otpAudience = pgEnum('otp_audience', ['customer', 'operator']);
export const otps = pgTable('otps', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 255 }).notNull(),
  audience: otpAudience('audience').notNull(),
  codeHash: varchar('code_hash', { length: 64 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  attempts: integer('attempts').default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index('otps_email_audience_idx').on(t.email, t.audience)]);

// A Stellar wallet PROVEN to belong to a customer (a "signing capability", 0..N per customer).
// A row only exists after cryptographic ownership proof (Identity Phase 1) — an unproven address
// grants nothing, so it is never stored. `proof_*` records that proof; it is the first concrete
// instance of the future `credentials` proven-capability model (see IDENTITY_ARCHITECTURE.md §12).
// The bond is GLOBALLY unique on `address`: a wallet belongs to at most one identity.
export const walletProofType = pgEnum('wallet_proof_type', ['signed_challenge', 'contract_auth']);
export const customerWallets = pgTable('customer_wallets', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  address: varchar('address', { length: 64 }).notNull(),         // Stellar public key (G...)
  label: varchar('label', { length: 100 }),
  network: network('network').default('testnet').notNull(),
  // Ownership proof (never null in practice — a row is written only on successful verify).
  provenAt: timestamp('proven_at', { withTimezone: true }),
  proofType: walletProofType('proof_type'),                      // how ownership was proven
  proofNonce: varchar('proof_nonce', { length: 64 }),            // the challenge nonce that was signed
  proofSignature: text('proof_signature'),                       // the wallet's signature over the challenge
  ...timestamps,
}, (t) => [uniqueIndex('customer_wallets_address_uq').on(t.address)]);

// Short-lived, single-use ownership challenges. The server issues a nonce bound to
// (customer, address); the wallet signs a SEP-10-style challenge transaction carrying it;
// verify consumes the row. This is the replay/expiry guard for the link path — ephemeral
// state, distinct from the durable proof recorded on customer_wallets.
export const customerWalletChallenges = pgTable('customer_wallet_challenges', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  address: varchar('address', { length: 64 }).notNull(),
  nonce: varchar('nonce', { length: 64 }).notNull(),
  network: network('network').default('testnet').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  // Contract (C...) accounts: the challenge is a Soroban authorization entry; its ledger expiry is recorded here.
  kind: varchar('kind', { length: 16 }).default('classic').notNull(),
  expiryLedger: integer('expiry_ledger'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index('customer_wallet_challenges_lookup_idx').on(t.customerId, t.address),
  uniqueIndex('customer_wallet_challenges_nonce_uq').on(t.nonce),
]);

export const customersRelations = relations(customers, ({ many }) => ({
  wallets: many(customerWallets),
}));
export const customerWalletsRelations = relations(customerWallets, ({ one }) => ({
  customer: one(customers, { fields: [customerWallets.customerId], references: [customers.id] }),
}));
