import { sql } from 'drizzle-orm'
import type { RecordData, JsonObject } from '../src/lib/crm-types'
import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  boolean,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'
export const members = pgTable('crm_members', {
  id: uuid().primaryKey(),
  email: text().notNull(),
  name: text().notNull(),
  role: text().notNull(),
  active: boolean().notNull().default(true),
  commercial: boolean().notNull().default(false),
  hr: boolean().notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})
// Typed record kinds share a revisioned envelope; relationships are real foreign keys.
export const records = pgTable(
  'crm_records',
  {
    id: uuid().defaultRandom().primaryKey(),
    kind: text().notNull(),
    title: text().notNull(),
    access: text().notNull().default('record'),
    ownerId: uuid('owner_id').references(() => members.id),
    parentId: uuid('parent_id').references((): AnyPgColumn => records.id),
    organizationId: uuid('organization_id').references(
      (): AnyPgColumn => records.id,
    ),
    sourceKey: text('source_key'),
    data: jsonb().$type<RecordData>().notNull().default({}),
    revision: integer().notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex('crm_source_key_unique').on(t.kind, t.sourceKey)],
)
export const audit = pgTable('crm_audit', {
  id: uuid().defaultRandom().primaryKey(),
  recordId: uuid('record_id'),
  actorId: uuid('actor_id').notNull(),
  action: text().notNull(),
  before: jsonb(),
  after: jsonb(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
})
export const settings = pgTable('crm_settings', {
  key: text().primaryKey(),
  data: jsonb().$type<JsonObject>().notNull(),
})

// Local synthetic education review stream. No account, enrollment or permission
// grant is represented by these append-only decisions.
export type EducationClearance = {
  identity_verified: boolean
  onboarding_complete: boolean
  agreements_complete: boolean
  hr_approved: boolean
}
export type EducationEvidence = Record<keyof EducationClearance, string>
export type EducationCriterionReviews = Record<
  keyof EducationClearance,
  {
    value: boolean
    reviewerId: string
    reviewedAt: string
    evidence: string
  }
>
export const educationDecisions = pgTable(
  'crm_education_decisions',
  {
    id: uuid().defaultRandom().primaryKey(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => records.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => records.id),
    programId: uuid('program_id')
      .notNull()
      .references(() => records.id),
    applicationRevision: integer('application_revision').notNull(),
    personRevision: integer('person_revision').notNull(),
    sourceKey: text('source_key').notNull(),
    sourceFingerprint: text('source_fingerprint').notNull(),
    sourceVersion: text('source_version').notNull(),
    decisionVersion: integer('decision_version').notNull(),
    decision: text().notNull(),
    withdrawn: boolean().notNull(),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => members.id),
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull(),
    reason: text().notNull(),
    clearance: jsonb().$type<EducationClearance>().notNull(),
    evidence: jsonb().$type<EducationEvidence>().notNull(),
    criterionReviews: jsonb('criterion_reviews')
      .$type<EducationCriterionReviews>()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_education_decision_version_unique').on(
      t.applicationId,
      t.decisionVersion,
    ),
  ],
)
export const educationOutbox = pgTable(
  'crm_education_outbox',
  {
    id: uuid().defaultRandom().primaryKey(),
    eventId: uuid('event_id').notNull(),
    decisionId: uuid('decision_id')
      .notNull()
      .references(() => educationDecisions.id),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => records.id),
    decisionVersion: integer('decision_version').notNull(),
    decision: text().notNull(),
    rawBody: text('raw_body').notNull(),
    bodyHash: text('body_hash').notNull(),
    status: text().notNull().default('pending'),
    attempts: integer().notNull().default(0),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastError: text('last_error'),
    receipt: jsonb().$type<JsonObject>(),
  },
  (t) => [
    uniqueIndex('crm_education_event_unique').on(t.eventId),
    uniqueIndex('crm_education_outbox_decision_unique').on(t.decisionId),
  ],
)

// Operator-seeded resume metadata is private to the synthetic HR workflow. It is
// not historical CRM decision evidence and has no browser/API writer.
export const educationReceiverCheckpoints = pgTable(
  'crm_education_receiver_checkpoints',
  {
    applicationId: uuid('application_id')
      .primaryKey()
      .references(() => records.id),
    receiverVersion: integer('receiver_version').notNull(),
    target: text().notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    stateHash: text('state_hash').notNull(),
    source: text().notNull(),
  },
)

// Operator migration metadata only. No browser/API writer exists; this is not a
// staff grant or an applicant record. It pins the hosted bridge's fictional scope.
export const educationHostedIdentity = pgTable(
  'crm_education_hosted_identity',
  {
    id: uuid().primaryKey(),
    siteId: uuid('site_id').notNull(),
    databaseName: text('database_name').notNull(),
    crmOrigin: text('crm_origin').notNull(),
    backendOrigin: text('backend_origin').notNull(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => records.id),
    personId: uuid('person_id')
      .notNull()
      .references(() => records.id),
    programId: uuid('program_id')
      .notNull()
      .references(() => records.id),
    sourceKey: text('source_key').notNull(),
    reviewerIds: jsonb('reviewer_ids').$type<string[]>().notNull(),
    syntheticOnly: boolean('synthetic_only').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
)

// Append-only operator observations permit a delayed first hosted review to use
// freshly verified receiver state. There is no application/API writer.
export const educationHostedObservations = pgTable(
  'crm_education_hosted_observations',
  {
    id: uuid().defaultRandom().primaryKey(),
    identityId: uuid('identity_id')
      .notNull()
      .references(() => educationHostedIdentity.id),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => records.id),
    receiverVersion: integer('receiver_version').notNull(),
    target: text().notNull(),
    observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
    stateHash: text('state_hash').notNull(),
    source: text().notNull(),
    evidenceSource: text('evidence_source').notNull(),
  },
)

// Commercial capture is isolated from shared person, applicant and student records.
// No implicit contact merge, education enrollment, marketing permission or payment.
export const commercialLeads = pgTable('crm_commercial_leads', {
  id: uuid().defaultRandom().primaryKey(),
  idempotencyKey: uuid('idempotency_key').notNull().unique(),
  payloadHash: text('payload_hash').notNull(),
  kind: text().notNull(),
  brand: text().notNull(),
  service: text().notNull(),
  name: text().notNull(),
  email: text().notNull(),
  organization: text().notNull().default(''),
  message: text().notNull().default(''),
  stage: text().notNull().default('New Prospect'),
  newsletterStatus: text('newsletter_status')
    .notNull()
    .default('not-requested'),
  contactPermission: text('contact_permission').notNull(),
  privacyVersion: text('privacy_version').notNull(),
  consentAt: timestamp('consent_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  attribution: jsonb().$type<Record<string, string>>().notNull().default({}),
  paymentStatus: text('payment_status').notNull().default('unverified'),
  offerId: text('offer_id').notNull().default(''),
  offerSnapshot: jsonb('offer_snapshot')
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  consultation: jsonb().$type<Record<string, string>>().notNull().default({}),
  assignedOwnerId: uuid('assigned_owner_id').references(() => members.id),
  opportunityId: uuid('opportunity_id').references(() => records.id),
  revision: integer().notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialEvents = pgTable('crm_commercial_events', {
  id: uuid().defaultRandom().primaryKey(),
  leadId: uuid('lead_id')
    .notNull()
    .references(() => commercialLeads.id),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => members.id),
  fromStage: text('from_stage').notNull(),
  toStage: text('to_stage').notNull(),
  evidence: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialRateLimits = pgTable('crm_commercial_rate_limits', {
  key: text().primaryKey(),
  windowStarted: timestamp('window_started', { withTimezone: true }).notNull(),
  count: integer().notNull(),
}).enableRLS()

// Phase II lifecycle data remains separate from applicant/student/person records.
export const commercialSubscriptions = pgTable('crm_commercial_subscriptions', {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull().unique(),
  status: text().notNull().default('pending-confirmation'),
  preferences: jsonb()
    .$type<{ brands: string[]; topics: string[] }>()
    .notNull(),
  privacyVersion: text('privacy_version').notNull(),
  revision: integer().notNull().default(1),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialTokens = pgTable('crm_commercial_tokens', {
  hash: text().primaryKey(),
  subscriptionId: uuid('subscription_id')
    .notNull()
    .references(() => commercialSubscriptions.id),
  purpose: text().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
}).enableRLS()
export const commercialLifecycleEvents = pgTable(
  'crm_commercial_lifecycle_events',
  {
    id: uuid().defaultRandom().primaryKey(),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    leadId: uuid('lead_id').references(() => commercialLeads.id),
    actorId: uuid('actor_id').references(() => members.id),
    kind: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
).enableRLS()
export const commercialFollowups = pgTable('crm_commercial_followups', {
  id: uuid().defaultRandom().primaryKey(),
  leadId: uuid('lead_id')
    .notNull()
    .references(() => commercialLeads.id),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => members.id),
  title: text().notNull(),
  dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
  status: text().notNull().default('open'),
  revision: integer().notNull().default(1),
}).enableRLS()
export const commercialOrders = pgTable(
  'crm_commercial_orders',
  {
    id: uuid().defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => commercialLeads.id),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => records.id),
    proposalRevision: integer('proposal_revision').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    mode: text().notNull().default('synthetic-sandbox'),
    amountMinor: integer('amount_minor').notNull(),
    currency: text().notNull(),
    invoiceReference: text('invoice_reference').notNull().unique(),
    contractingEntityKey: text('contracting_entity_key').notNull(),
    parentOfferId: text('parent_offer_id').notNull().default(''),
    components: jsonb()
      .$type<
        Array<{
          offerId: string
          quantity: number | null
          deliveryBrand: string
        }>
      >()
      .notNull()
      .default([]),
    allocations: jsonb()
      .$type<
        Array<{
          offerId: string
          brand: string
          amountMinor: number
          responsibility: string
        }>
      >()
      .notNull()
      .default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_commercial_order_proposal_unique').on(
      t.leadId,
      t.proposalId,
      t.proposalRevision,
    ),
    uniqueIndex('crm_commercial_order_approved_revision_unique').on(
      t.proposalId,
      t.proposalRevision,
    ),
    check(
      'crm_commercial_order_synthetic_only',
      sql`${t.mode} = 'synthetic-sandbox'`,
    ),
    check('crm_commercial_order_positive', sql`${t.amountMinor} > 0`),
  ],
).enableRLS()
export const commercialLedger = pgTable('crm_commercial_ledger', {
  id: uuid().defaultRandom().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => commercialOrders.id),
  providerEventId: text('provider_event_id').notNull().unique(),
  transactionId: text('transaction_id').notNull().unique(),
  kind: text().notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text().notNull(),
  payloadHash: text('payload_hash').notNull(),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()

// Private digital delivery: immutable versions and evidence; no student/HR joins.
export type ProductReleaseReview = {
  productId: string
  version: string
  sha256: string
  sourceRegistrySha256: string
  ownerApproved: boolean
  rightsApproved: boolean
  accessibilityApproved: boolean
  qualityApproved: boolean
  identityApproved: boolean
  evidence: string
  darinApproved: boolean
  darinEvidence: string | null
}
export type ProductAssetMetadata = {
  sourceRegistrySha256: string
  sourceStatus: 'owner_review_draft' | 'approved'
  publicApproved: boolean
  downloadApproved: boolean
  liveCheckoutEnabled: false
  internalOnly: boolean
  filename: string
  sha256: string
  bytes: number
  mimeType: string
  includedAssetOfferIds: string[]
  standaloneComponentLicenseGranted: false
  review?: ProductReleaseReview
}
export const commercialProductVersions = pgTable(
  'crm_product_versions',
  {
    id: uuid().defaultRandom().primaryKey(),
    productId: text('product_id').notNull(),
    version: text().notNull(),
    title: text().notNull(),
    ownerBrand: text('owner_brand').notNull(),
    metadata: jsonb().$type<ProductAssetMetadata>().notNull(),
    storageScope: text('storage_scope').notNull(),
    registeredBy: uuid('registered_by')
      .notNull()
      .references(() => members.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex('crm_product_version_unique').on(t.productId, t.version)],
).enableRLS()
export const commercialProductReleases = pgTable(
  'crm_product_releases',
  {
    id: uuid().defaultRandom().primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => commercialProductVersions.id),
    revision: integer().notNull(),
    decision: text().notNull(),
    evidence: text().notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => members.id),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_product_release_revision_unique').on(
      t.versionId,
      t.revision,
    ),
  ],
).enableRLS()
export const commercialProductOrders = pgTable(
  'crm_product_orders',
  {
    id: uuid().defaultRandom().primaryKey(),
    versionId: uuid('version_id')
      .notNull()
      .references(() => commercialProductVersions.id),
    customerHash: text('customer_hash').notNull(),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    mode: text().notNull().default('stripe-test'),
    amountMinor: integer('amount_minor').notNull(),
    currency: text().notNull(),
    offerSnapshot: jsonb('offer_snapshot')
      .$type<Record<string, unknown>>()
      .notNull(),
    claimHash: text('claim_hash').notNull().unique(),
    claimExpiresAt: timestamp('claim_expires_at', {
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check('crm_product_order_test_only', sql`${t.mode} = 'stripe-test'`),
    check('crm_product_order_positive', sql`${t.amountMinor} > 0`),
  ],
).enableRLS()
export const commercialProductSessions = pgTable('crm_product_sessions', {
  id: text().primaryKey(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => commercialProductOrders.id),
  accountId: text('account_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialProductEvents = pgTable('crm_product_events', {
  id: uuid().defaultRandom().primaryKey(),
  orderId: uuid('order_id').references(() => commercialProductOrders.id),
  versionId: uuid('version_id').references(() => commercialProductVersions.id),
  providerEventId: text('provider_event_id').unique(),
  economicKey: text('economic_key').unique(),
  payloadHash: text('payload_hash').notNull(),
  kind: text().notNull(),
  amountMinor: integer('amount_minor').notNull().default(0),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialProductEntitlements = pgTable(
  'crm_product_entitlements',
  {
    id: uuid().defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => commercialProductOrders.id),
    versionId: uuid('version_id')
      .notNull()
      .references(() => commercialProductVersions.id),
    customerHash: text('customer_hash').notNull(),
    scope: text().notNull().default('parent-package-only'),
    includedAssetOfferIds: jsonb('included_asset_offer_ids')
      .$type<string[]>()
      .notNull()
      .default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_product_entitlement_unique').on(t.orderId, t.versionId),
    check(
      'crm_product_entitlement_parent_scope',
      sql`${t.scope} = 'parent-package-only'`,
    ),
  ],
).enableRLS()
export const commercialProductDownloadTokens = pgTable(
  'crm_product_download_tokens',
  {
    hash: text().primaryKey(),
    entitlementId: uuid('entitlement_id')
      .notNull()
      .unique()
      .references(() => commercialProductEntitlements.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    used: integer().notNull().default(0),
    maximum: integer().notNull().default(3),
  },
  (t) => [
    check(
      'crm_product_download_bounds',
      sql`${t.used} >= 0 AND ${t.used} <= ${t.maximum} AND ${t.maximum} BETWEEN 1 AND 3`,
    ),
  ],
).enableRLS()

// Batch G: external reconciliation, sponsor evidence and explicit finite licenses.
export const commercialThirdPartyEntries = pgTable('crm_third_party_entries', {
  id: uuid().defaultRandom().primaryKey(),
  economicKey: text('economic_key').notNull().unique(),
  semanticHash: text('semantic_hash').notNull(),
  idempotencyKey: uuid('idempotency_key').notNull().unique(),
  payloadHash: text('payload_hash').notNull(),
  payload: jsonb().$type<Record<string, unknown>>().notNull(),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => members.id),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()
export const commercialSponsorEvents = pgTable(
  'crm_sponsor_fulfillment_events',
  {
    id: uuid().defaultRandom().primaryKey(),
    taskId: uuid('task_id').notNull(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => commercialLeads.id),
    canonicalOfferId: text('canonical_offer_id').notNull(),
    opportunityId: uuid('opportunity_id')
      .notNull()
      .references(() => records.id),
    revision: integer().notNull(),
    state: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => members.id),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_sponsor_task_revision_unique').on(t.taskId, t.revision),
  ],
).enableRLS()
export const commercialProductLicenseEvents = pgTable(
  'crm_product_license_events',
  {
    id: uuid().defaultRandom().primaryKey(),
    entitlementId: uuid('entitlement_id')
      .notNull()
      .references(() => commercialProductEntitlements.id),
    versionId: uuid('version_id')
      .notNull()
      .references(() => commercialProductVersions.id),
    previousLicenseId: uuid('previous_license_id').references(
      (): AnyPgColumn => commercialProductLicenseEvents.id,
    ),
    decision: text().notNull(),
    termsVersion: text('terms_version').notNull(),
    evidence: text().notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }),
    validUntil: timestamp('valid_until', { withTimezone: true }),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => members.id),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    check(
      'crm_license_finite_approved_term',
      sql`(${t.decision} = 'approved' AND ${t.validFrom} IS NOT NULL AND ${t.validUntil} IS NOT NULL AND ${t.validUntil} > ${t.validFrom}) OR (${t.decision} = 'revoked' AND ${t.validFrom} IS NULL AND ${t.validUntil} IS NULL)`,
    ),
  ],
).enableRLS()
export const commercialLicenseDownloadTokens = pgTable(
  'crm_license_download_tokens',
  {
    hash: text().primaryKey(),
    licenseEventId: uuid('license_event_id')
      .notNull()
      .unique()
      .references(() => commercialProductLicenseEvents.id),
    entitlementId: uuid('entitlement_id')
      .notNull()
      .references(() => commercialProductEntitlements.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    used: integer().notNull().default(0),
    maximum: integer().notNull().default(3),
  },
  (t) => [
    check(
      'crm_license_download_bounds',
      sql`${t.used} >= 0 AND ${t.used} <= ${t.maximum} AND ${t.maximum} BETWEEN 1 AND 3`,
    ),
  ],
).enableRLS()
export const commercialThirdPartyImports = pgTable('crm_third_party_imports', {
  idempotencyKey: uuid('idempotency_key').primaryKey(),
  payloadHash: text('payload_hash').notNull(),
  entryId: uuid('entry_id')
    .notNull()
    .references(() => commercialThirdPartyEntries.id),
  actorId: uuid('actor_id')
    .notNull()
    .references(() => members.id),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
}).enableRLS()

// Batch H: separate synthetic classifications and outgoing movements; never new sales.
export const commercialFinanceEvents = pgTable(
  'crm_finance_events',
  {
    id: uuid().defaultRandom().primaryKey(),
    subjectKey: text('subject_key').notNull(),
    revision: integer().notNull(),
    kind: text().notNull(),
    idempotencyKey: uuid('idempotency_key').notNull().unique(),
    payloadHash: text('payload_hash').notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => members.id),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('crm_finance_subject_revision_unique').on(
      t.subjectKey,
      t.revision,
    ),
    check('crm_finance_revision_nonnegative', sql`${t.revision} >= 0`),
  ],
).enableRLS()
