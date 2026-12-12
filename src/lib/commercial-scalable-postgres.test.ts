// @vitest-environment node
// Actual loopback HTTP and PostgreSQL; fictional Identity/private storage only.
// Paid receipt is a synthetic prerequisite fixture; Batch F separately verifies signed payment ingestion.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { randomUUID, randomBytes } from 'node:crypto'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '../../db/schema'
import { createLocalPostgres, type LocalPgPool } from '../test/local-postgres'
const fixture = vi.hoisted(() => ({
  db: null as NodePgDatabase<typeof schema> | null,
  registry: {
    schemaVersion: 1,
    registryVersion: 'synthetic-g',
    offers: [] as Record<string, unknown>[],
  },
}))
vi.mock('../../db/index', () => ({
  database: () => {
    if (!fixture.db) throw Error('Isolated database unavailable')
    return fixture.db
  },
}))
vi.mock('../../netlify/functions/lib/commercial-offer-registry.json', () => ({
  default: fixture.registry,
}))
import { createCommercialReconciliationHandler } from '../../netlify/functions/commercial-reconciliation.mts'
import { createCommercialProductHandler } from '../../netlify/functions/commercial-products.mts'
import {
  productHash,
  productKey,
} from '../../netlify/functions/lib/commercial-product-protocol.mts'
import type { ProductStorage } from '../../netlify/functions/lib/commercial-product-storage.mts'
import type { RecordData } from '../lib/crm-types'
const ownerId = randomUUID(),
  otherId = randomUUID(),
  capabilitySecret = randomBytes(32).toString('base64url')
const serverToken = randomBytes(32).toString('base64url'),
  crmOrigin = 'https://synthetic--emerson-crm.netlify.app',
  webOrigin = 'https://synthetic--theemerson.netlify.app'
const deploy = {
  context: 'deploy-preview',
  published: false,
  id: 'synthetic-g',
}
const env: Record<string, string> = {
  COMMERCIAL_RECONCILIATION_MODE: 'sandbox',
  COMMERCIAL_PRODUCTS_MODE: 'sandbox',
  CRM_PREVIEW_DATABASE_APPROVED: 'true',
  COMMERCIAL_PRODUCTS_CAPABILITY_SECRET: capabilitySecret,
  COMMERCIAL_INTAKE_TOKEN: serverToken,
}
let user: { id: string } | null = { id: ownerId },
  clock = Date.now(),
  crmBase = '',
  webBase = '',
  local: Awaited<ReturnType<typeof createLocalPostgres>>
const blobs = new Map<string, Uint8Array>(),
  bytes = new Uint8Array(
    Buffer.from('%PDF-1.7\nSynthetic license fixture\n%%EOF\n'),
  )
const storage: ProductStorage = {
  scope: deploy.id,
  get: async (key) => blobs.get(key) || null,
  put: async (key, value) => {
    if (!blobs.has(key)) blobs.set(key, value)
  },
}
const g = createCommercialReconciliationHandler({
  env: (key) => env[key],
  user: async () => user,
  storage: () => storage,
  now: () => clock,
})
const products = createCommercialProductHandler({
  env: (key) => env[key],
  user: async () => user,
  storage: () => storage,
  now: () => clock,
})
const servers: ReturnType<typeof createServer>[] = []
async function bridge(
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
  handler: (req: Request) => Promise<Response>,
) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined)
      headers.set(key, Array.isArray(value) ? value.join(',') : value)
  const result = await handler(
    new Request(origin + req.url, {
      method: req.method,
      headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    }),
  )
  res.writeHead(result.status, Object.fromEntries(result.headers))
  res.end(Buffer.from(await result.arrayBuffer()))
}
async function server(
  origin: string,
  handler: (req: Request) => Promise<Response>,
) {
  const value = createServer(
    (req, res) =>
      void bridge(req, res, origin, handler).catch(() => {
        res.writeHead(503)
        res.end()
      }),
  )
  servers.push(value)
  await new Promise<void>((done) => value.listen(0, '127.0.0.1', done))
  const address = value.address()
  if (!address || typeof address === 'string')
    throw Error('Loopback unavailable')
  return 'http://127.0.0.1:' + address.port
}
const nativeFetch = globalThis.fetch.bind(globalThis)
const staff = (path: string, body: unknown = {}) =>
  nativeFetch(crmBase + '/api/commercial/reconciliation/' + path, {
    method: 'POST',
    headers: { origin: crmOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const publicAction = (body: unknown) =>
  nativeFetch(webBase + '/.netlify/functions/commercial-products', {
    method: 'POST',
    headers: { origin: webOrigin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
function entry(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    mode: 'synthetic-reconciliation',
    provider: 'test-publisher',
    account: 'test_account',
    transactionId: 'test_' + randomUUID().replaceAll('-', ''),
    stream: 'publishing',
    kind: 'payout',
    amountMinor: 1000,
    currency: 'USD',
    brand: 'TEE',
    channel: 'test_publishing',
    referenceTransactionId: null,
    evidenceReference: 'https://evidence.example.invalid/statement',
    sourceStatementHash: 'a'.repeat(64),
    ...overrides,
  }
}
function offer(id = 'T-LICENSE-01', serviceId = 'digital-resources') {
  return {
    id,
    ownerBrand: 'TEE',
    serviceId,
    title: 'Synthetic institutional license',
    summary: 'Local fixture only',
    scope: ['Synthetic scope'],
    exclusions: ['No live delivery'],
    turnaround: null,
    price: {
      currency: 'USD',
      kind: 'fixed',
      amountMinor: 1000,
      interval: null,
      sourceText: 'Synthetic',
    },
    status: 'approved',
    publication: {
      previewApproved: true,
      publicApproved: false,
      checkoutApproved: false,
    },
    contractingEntityKey: null,
    bundleComponents: [],
    source: {
      fileName: 'synthetic.json',
      sha256: 'a'.repeat(64),
      recordId: id,
    },
    flagship: false,
    revenueType: 'license',
  }
}
async function paidLicense() {
  const canonical = offer()
  fixture.registry.offers.push(canonical)
  const [version] = await local.db
    .insert(schema.commercialProductVersions)
    .values({
      productId: canonical.id,
      version: '1.0.0',
      title: canonical.title,
      ownerBrand: 'TEE',
      registeredBy: ownerId,
      storageScope: storage.scope,
      metadata: {
        sourceRegistrySha256: 'b'.repeat(64),
        sourceStatus: 'approved',
        publicApproved: true,
        downloadApproved: true,
        liveCheckoutEnabled: false,
        internalOnly: false,
        filename: 'Synthetic.pdf',
        sha256: productHash(bytes),
        bytes: bytes.length,
        mimeType: 'application/pdf',
        includedAssetOfferIds: [],
        standaloneComponentLicenseGranted: false,
        review: {
          productId: canonical.id,
          version: '1.0.0',
          sha256: productHash(bytes),
          sourceRegistrySha256: 'b'.repeat(64),
          ownerApproved: true,
          rightsApproved: true,
          accessibilityApproved: true,
          qualityApproved: true,
          identityApproved: true,
          evidence: 'https://evidence.example.invalid/synthetic-exact-version',
          darinApproved: false,
          darinEvidence: null,
        },
      },
    })
    .returning()
  blobs.set(productKey(version.id, version.metadata.sha256), bytes)
  await local.db.insert(schema.commercialProductReleases).values({
    versionId: version.id,
    revision: 1,
    decision: 'approved',
    evidence: 'https://evidence.example.invalid/release',
    actorId: ownerId,
    idempotencyKey: randomUUID(),
    payloadHash: 'f'.repeat(64),
  })
  const claim = randomBytes(32).toString('base64url')
  const [order] = await local.db
    .insert(schema.commercialProductOrders)
    .values({
      versionId: version.id,
      customerHash: 'c'.repeat(64),
      idempotencyKey: randomUUID(),
      payloadHash: 'd'.repeat(64),
      amountMinor: 1000,
      currency: 'USD',
      offerSnapshot: canonical,
      claimHash: productHash(claim),
      claimExpiresAt: new Date(clock + 3600000),
    })
    .returning()
  await local.db.insert(schema.commercialProductEvents).values({
    orderId: order.id,
    versionId: version.id,
    payloadHash: 'e'.repeat(64),
    kind: 'paid',
    amountMinor: 1000,
    details: {
      mode: 'stripe-test',
      grossPaidMinor: 1000,
      syntheticFixture: true,
    },
  })
  const [grant] = await local.db
    .insert(schema.commercialProductEntitlements)
    .values({
      orderId: order.id,
      versionId: version.id,
      customerHash: order.customerHash,
    })
    .returning()
  return { canonical, version, order, grant, claim }
}
function terms(entitlementId: string, overrides: Record<string, unknown> = {}) {
  return {
    entitlementId,
    decision: 'approved',
    termsVersion: 'synthetic-terms-v1',
    evidence: 'https://evidence.example.invalid/license',
    validFrom: new Date(clock).toISOString(),
    validUntil: new Date(clock + 300000).toISOString(),
    previousLicenseId: null,
    idempotencyKey: randomUUID(),
    ...overrides,
  }
}
async function licenseReady() {
  const fixtureValue = await paidLicense(),
    approved = await staff('license', terms(fixtureValue.grant.id))
  expect(approved.status).toBe(200)
  const license = await approved.json()
  const issued = await staff('license-capability', { licenseId: license.id })
  expect(issued.status).toBe(200)
  const capability = await issued.json()
  return { ...fixtureValue, license, capability }
}
async function sponsorFixture() {
  const canonical = {
    ...offer('T-SPONSOR-01', 'sponsorship'),
    revenueType: 'sponsorship',
  }
  fixture.registry.offers.push(canonical)
  const [lead] = await local.db
    .insert(schema.commercialLeads)
    .values({
      idempotencyKey: randomUUID(),
      payloadHash: 'a'.repeat(64),
      kind: 'inquiry',
      brand: 'TEE',
      service: 'sponsorship',
      name: 'Synthetic sponsor',
      email: 'sponsor@example.invalid',
      contactPermission: 'Service follow-up only',
      privacyVersion: 'synthetic-v1',
      offerId: canonical.id,
      offerSnapshot: canonical,
    })
    .returning()
  const opportunityId = randomUUID(),
    proposalId = randomUUID()
  const row = (
    kind: string,
    data: RecordData,
    id = randomUUID(),
    parentId: string | null = null,
  ) => ({
    id,
    kind,
    title: 'Synthetic reviewed fixture',
    ownerId,
    access: 'record',
    parentId,
    data,
  })
  await local.db.insert(schema.records).values(
    row(
      'opportunity',
      {
        email: lead.email,
        stage: 'S8',
        proposalId,
        writtenAcceptance: 'https://evidence.example.invalid/accepted',
        capacityStatus: 'Confirmed',
      },
      opportunityId,
    ),
  )
  await local.db
    .insert(schema.records)
    .values(
      row('proposal', { validUntil: '2099-12-31' }, proposalId, opportunityId),
    )
  await local.db
    .insert(schema.records)
    .values([
      row(
        'approval',
        { decision: 'approved', targetRevision: 1 },
        randomUUID(),
        proposalId,
      ),
      row(
        'activity',
        { activityType: 'Proposal sent', proposalId },
        randomUUID(),
        opportunityId,
      ),
      row('workorder', { proposalId }, randomUUID(), opportunityId),
    ])
  await local.db
    .update(schema.commercialLeads)
    .set({ opportunityId })
    .where(eq(schema.commercialLeads.id, lead.id))
  return {
    lead,
    canonical,
    opportunityId,
    proposalId,
    request: {
      taskId: randomUUID(),
      leadId: lead.id,
      opportunityId,
      revision: 0,
      state: 'draft',
      deliverable: 'Synthetic review-only sponsor acknowledgement',
      dueAt: new Date(clock + 3600000).toISOString(),
      evidence: 'https://evidence.example.invalid/brief',
      idempotencyKey: randomUUID(),
    },
  }
}
describe.skipIf(process.env.CRM_SCALABLE_POSTGRES_TEST !== '1')(
  'scalable income actual HTTP and isolated SQL',
  () => {
    beforeAll(async () => {
      local = await createLocalPostgres('scalable')
      fixture.db = local.db
      crmBase = await server(crmOrigin, (request) =>
        request.url.includes('/reconciliation/')
          ? g(request, { deploy })
          : products(request, { deploy }),
      )
      const module = await import(
        pathToFileURL(
          resolve('../frontend/shared/commercial-products-server.mjs'),
        ).href
      )
      const web = module.createProductDownloadHandler({
        env: (key: string) =>
          key === 'COMMERCIAL_CRM_PRODUCTS_URL'
            ? crmOrigin + '/api/commercial/products'
            : env[key],
        now: () => clock,
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(String(input))
          if (
            url.origin !== crmOrigin ||
            !url.pathname.startsWith('/api/commercial/products/')
          )
            throw Error('Unexpected destination')
          return nativeFetch(crmBase + url.pathname, init)
        },
      })
      webBase = await server(webOrigin, (request) =>
        web(request, { deploy, ip: '192.0.2.1' }),
      )
    }, 60000)
    afterAll(async () => {
      for (const value of servers)
        await new Promise<void>((done) => value.close(() => done()))
      await local?.stop()
      fixture.db = null
    }, 60000)
    beforeEach(async () => {
      await local.pool.query('TRUNCATE crm_members CASCADE')
      await local.db.insert(schema.members).values([
        {
          id: ownerId,
          name: 'Synthetic owner',
          email: 'owner@example.invalid',
          role: 'owner',
          active: true,
          commercial: true,
        },
        {
          id: otherId,
          name: 'Synthetic manager',
          email: 'manager@example.invalid',
          role: 'manager',
          active: true,
          commercial: true,
        },
      ])
      fixture.registry.offers.length = 0
      blobs.clear()
      clock = Date.now()
      user = { id: ownerId }
      env.COMMERCIAL_RECONCILIATION_MODE = 'sandbox'
      env.COMMERCIAL_PRODUCTS_MODE = 'sandbox'
      env.CRM_PREVIEW_DATABASE_APPROVED = 'true'
    })
    it('deduplicates cash globally across brand/channel and concurrent imports', async () => {
      const original = entry({ transactionId: 'test_global' })
      const results = await Promise.all([
        staff('entries', original),
        staff('entries', {
          ...original,
          brand: 'HELENA',
          channel: 'test_other',
          idempotencyKey: randomUUID(),
        }),
      ])
      expect(results.map((row) => row.status)).toEqual([200, 200])
      expect(
        await local.db.select().from(schema.commercialThirdPartyEntries),
      ).toHaveLength(1)
      expect(
        (
          await staff('entries', {
            ...original,
            amountMinor: 900,
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      const report = await (await staff('report')).json()
      expect(report.currencies[0]).toMatchObject({
        grossCashReceiptsMinor: 1000,
        payoutCount: 1,
      })
      expect(report.recognizedRevenueMinor).toBeNull()
    })
    it('separates statement and accrual from payouts, preserves currency and bounds partial reversals', async () => {
      for (const value of [
        entry({ kind: 'accrual', amountMinor: 9000 }),
        entry({ kind: 'statement-line', amountMinor: 9000 }),
        entry({ transactionId: 'test_paid' }),
        entry({ currency: 'CAD', amountMinor: 500 }),
      ])
        expect((await staff('entries', value)).status).toBe(200)
      const reversal = entry({
        kind: 'reversal',
        amountMinor: 400,
        referenceTransactionId: 'test_paid',
      })
      expect((await staff('entries', reversal)).status).toBe(200)
      expect(
        (
          await staff(
            'entries',
            entry({
              kind: 'reversal',
              amountMinor: 700,
              referenceTransactionId: 'test_paid',
            }),
          )
        ).status,
      ).toBe(409)
      const report = await (await staff('report')).json()
      expect(report.currencies).toEqual([
        expect.objectContaining({
          currency: 'CAD',
          grossCashReceiptsMinor: 500,
        }),
        expect.objectContaining({
          currency: 'USD',
          accrualMinor: 9000,
          statementLineMinor: 9000,
          grossCashReceiptsMinor: 1000,
          cashReversalsMinor: 400,
          netCashReceiptsMinor: 600,
        }),
      ])
      expect(
        await local.db.select().from(schema.commercialProductEvents),
      ).toHaveLength(0)
    })
    it('rejects changed import evidence, mismatched reversal account and non-synthetic inputs', async () => {
      const value = entry()
      expect((await staff('entries', value)).status).toBe(200)
      expect(
        (
          await staff('entries', {
            ...value,
            sourceStatementHash: 'b'.repeat(64),
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await staff(
            'entries',
            entry({
              kind: 'reversal',
              referenceTransactionId: value.transactionId,
              account: 'test_other',
            }),
          )
        ).status,
      ).toBe(409)
      for (const bad of [
        { account: 'live_account' },
        { kind: ['payout'] },
        { brand: ['TEE'] },
      ])
        expect((await staff('entries', entry(bad))).status).toBe(400)
    })
    it('requires Identity/current owner, same origin and approved isolated default-off context', async () => {
      user = null
      expect((await staff('report')).status).toBe(401)
      user = { id: otherId }
      expect((await staff('report')).status).toBe(403)
      user = { id: ownerId }
      expect(
        (
          await nativeFetch(crmBase + '/api/commercial/reconciliation/report', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
        ).status,
      ).toBe(403)
      env.COMMERCIAL_RECONCILIATION_MODE = 'off'
      expect((await staff('report')).status).toBe(503)
      env.COMMERCIAL_RECONCILIATION_MODE = 'sandbox'
      env.CRM_PREVIEW_DATABASE_APPROVED = 'false'
      expect((await staff('report')).status).toBe(503)
      env.CRM_PREVIEW_DATABASE_APPROVED = 'true'
      expect(
        (
          await g(
            new Request(crmOrigin + '/api/commercial/reconciliation/report', {
              method: 'POST',
            }),
            { deploy: { ...deploy, context: 'production', published: true } },
          )
        ).status,
      ).toBe(503)
    })
    it('requires reviewed canonical Empire sponsor scope and records draft approval completion without external publication', async () => {
      const value = await sponsorFixture()
      expect(
        (await staff('sponsor', { ...value.request, state: 'completed' }))
          .status,
      ).toBe(409)
      expect((await staff('sponsor', value.request)).status).toBe(200)
      expect(
        (
          await staff('sponsor', {
            ...value.request,
            revision: 1,
            state: 'approved',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(200)
      expect(
        (
          await staff('sponsor', {
            ...value.request,
            revision: 2,
            state: 'completed',
            deliverable: 'changed',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await staff('sponsor', {
            ...value.request,
            revision: 2,
            state: 'completed',
            evidence: 'https://evidence.example.invalid/completed',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(200)
      const report = await (await staff('sponsor-report')).json()
      expect(report.publishedOrSent).toBe(false)
      expect(report.tasks).toHaveLength(1)
      expect(report.tasks[0].state).toBe('completed')
    })
    it('rejects sponsor aliases, withdrawn drafts and stale existing proposal authority', async () => {
      const value = await sponsorFixture()
      value.canonical.status = 'draft'
      expect((await staff('sponsor', value.request)).status).toBe(409)
      value.canonical.status = 'approved'
      await local.db
        .update(schema.records)
        .set({ revision: 2 })
        .where(eq(schema.records.id, value.proposalId))
      expect((await staff('sponsor', value.request)).status).toBe(409)
      await local.db
        .update(schema.records)
        .set({ revision: 1 })
        .where(eq(schema.records.id, value.proposalId))
      await local.db
        .update(schema.commercialLeads)
        .set({ offerId: 'T-ALIAS-01' })
        .where(eq(schema.commercialLeads.id, value.lead.id))
      expect((await staff('sponsor', value.request)).status).toBe(409)
    })
    it('never defaults paid institutional license to perpetual; missing/future terms deny access', async () => {
      const value = await paidLicense()
      expect(
        (await publicAction({ action: 'claim', token: value.claim })).status,
      ).toBe(403)
      expect(
        (await staff('license', terms(value.grant.id, { validUntil: null })))
          .status,
      ).toBe(400)
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, {
              validFrom: new Date(clock - 3600000).toISOString(),
            }),
          )
        ).status,
      ).toBe(409)
      const future = await (
        await staff(
          'license',
          terms(value.grant.id, {
            validFrom: new Date(clock + 60000).toISOString(),
          }),
        )
      ).json()
      expect(
        (await staff('license-capability', { licenseId: future.id })).status,
      ).toBe(403)
    })
    it('claims a license capability through actual public proxy and enforces exact product/version and finite term', async () => {
      const value = await licenseReady(),
        claim = await publicAction({
          action: 'claim',
          token: value.capability.token,
        })
      expect(claim.status).toBe(200)
      const body = await claim.json()
      expect(body.downloads[0].token).toBe(value.capability.token)
      expect(
        (
          await publicAction({
            action: 'download',
            token: value.capability.token,
            productId: 'T-OTHER-01',
            version: '1.0.0',
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await publicAction({
            action: 'download',
            token: value.capability.token,
            productId: value.canonical.id,
            version: '2.0.0',
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await publicAction({
            action: 'download',
            token: value.capability.token,
            productId: value.canonical.id,
            version: '1.0.0',
          })
        ).status,
      ).toBe(200)
      clock += 300001
      expect(
        (await publicAction({ action: 'claim', token: value.capability.token }))
          .status,
      ).toBe(403)
    })
    it('renews only the latest nonoverlapping term with fresh bounded capability through public claim/download', async () => {
      const value = await licenseReady()
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, { previousLicenseId: value.license.id }),
          )
        ).status,
      ).toBe(409)
      clock += 300000
      const renewed = await staff(
        'license',
        terms(value.grant.id, {
          previousLicenseId: value.license.id,
          termsVersion: 'synthetic-terms-v2',
        }),
      )
      expect(renewed.status).toBe(200)
      const renewal = await renewed.json(),
        cap = await (
          await staff('license-capability', { licenseId: renewal.id })
        ).json()
      expect(cap.token).not.toBe(value.capability.token)
      expect(
        (await publicAction({ action: 'claim', token: value.capability.token }))
          .status,
      ).toBe(403)
      expect(
        (await publicAction({ action: 'claim', token: cap.token })).status,
      ).toBe(200)
      expect(
        (
          await publicAction({
            action: 'download',
            token: cap.token,
            productId: value.canonical.id,
            version: '1.0.0',
          })
        ).status,
      ).toBe(200)
      clock += 300000
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, { previousLicenseId: value.license.id }),
          )
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialProductOrders),
      ).toHaveLength(1)
    })
    it('denies revoked or refunded licenses and never renews or reactivates them', async () => {
      const value = await licenseReady()
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, {
              decision: 'revoked',
              validFrom: null,
              validUntil: null,
              previousLicenseId: value.license.id,
            }),
          )
        ).status,
      ).toBe(200)
      expect(
        (
          await publicAction({
            action: 'download',
            token: value.capability.token,
            productId: value.canonical.id,
            version: '1.0.0',
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, {
              previousLicenseId: value.license.id,
              validFrom: new Date(clock + 300000).toISOString(),
              validUntil: new Date(clock + 600000).toISOString(),
            }),
          )
        ).status,
      ).toBe(403)
    })
    it('preserves the immutable original license classification after catalog downgrade and enforces refund barriers', async () => {
      const value = await paidLicense()
      value.canonical.revenueType = 'digital_product'
      expect(
        (await publicAction({ action: 'claim', token: value.claim })).status,
      ).toBe(403)
      value.canonical.revenueType = 'license'
      const approved = await (
        await staff('license', terms(value.grant.id))
      ).json()
      const cap = await (
        await staff('license-capability', { licenseId: approved.id })
      ).json()
      await local.db.insert(schema.commercialProductEvents).values({
        orderId: value.order.id,
        versionId: value.version.id,
        payloadHash: 'e'.repeat(64),
        kind: 'refund',
        amountMinor: 1,
        details: { syntheticFixture: true },
      })
      expect(
        (await publicAction({ action: 'claim', token: cap.token })).status,
      ).toBe(403)
      clock += 300000
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, { previousLicenseId: approved.id }),
          )
        ).status,
      ).toBe(403)
    })
    it('serializes concurrent redemptions and verifies bytes before consuming license use', async () => {
      const value = await licenseReady(),
        key = productKey(value.version.id, value.version.metadata.sha256),
        request = {
          action: 'download',
          token: value.capability.token,
          productId: value.canonical.id,
          version: '1.0.0',
        }
      blobs.set(key, new Uint8Array(Buffer.from('corrupt')))
      expect((await publicAction(request)).status).toBe(503)
      expect(
        (
          await local.db.select().from(schema.commercialLicenseDownloadTokens)
        )[0].used,
      ).toBe(0)
      blobs.set(key, bytes)
      const results = await Promise.all(
        Array.from({ length: 6 }, () => publicAction(request)),
      )
      expect(results.filter((row) => row.status === 200)).toHaveLength(3)
      expect(results.filter((row) => row.status === 403)).toHaveLength(3)
      expect(
        (await staff('license-capability', { licenseId: value.license.id }))
          .status,
      ).toBe(403)
    })
    it('does not apply later canonical sponsor scope or price to an earlier approved snapshot', async () => {
      const value = await sponsorFixture()
      expect((await staff('sponsor', value.request)).status).toBe(200)
      value.canonical.price.amountMinor = 2000
      expect(
        (
          await staff('sponsor', {
            ...value.request,
            revision: 1,
            state: 'approved',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      value.canonical.price.amountMinor = 1000
      value.canonical.scope = ['Different synthetic scope']
      expect(
        (
          await staff('sponsor', {
            ...value.request,
            revision: 1,
            state: 'approved',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialSponsorEvents),
      ).toHaveLength(1)
    })
    it('persists duplicate import receipts so a changed alternate idempotency key cannot become new cash', async () => {
      const original = entry({ transactionId: 'test_once' })
      expect((await staff('entries', original)).status).toBe(200)
      const alternate = {
        ...original,
        idempotencyKey: randomUUID(),
        brand: 'HELENA',
        channel: 'test_alias',
      }
      expect((await staff('entries', alternate)).status).toBe(200)
      expect((await staff('entries', alternate)).status).toBe(200)
      expect(
        (
          await staff('entries', {
            ...alternate,
            transactionId: 'test_different',
          })
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialThirdPartyEntries),
      ).toHaveLength(1)
      expect(
        await local.db.select().from(schema.commercialThirdPartyImports),
      ).toHaveLength(2)
    })
    it('rejects missing or foreign opportunity links even for an otherwise valid accepted sponsor opportunity', async () => {
      const value = await sponsorFixture()
      await local.db
        .update(schema.commercialLeads)
        .set({ opportunityId: null })
        .where(eq(schema.commercialLeads.id, value.lead.id))
      expect((await staff('sponsor', value.request)).status).toBe(409)
      const [foreign] = await local.db
        .insert(schema.records)
        .values({
          kind: 'opportunity',
          title: 'Other same-email opportunity',
          ownerId,
          access: 'record',
          data: { email: value.lead.email },
        })
        .returning()
      await local.db
        .update(schema.commercialLeads)
        .set({ opportunityId: foreign.id })
        .where(eq(schema.commercialLeads.id, value.lead.id))
      expect((await staff('sponsor', value.request)).status).toBe(409)
      expect(
        await local.db.select().from(schema.commercialSponsorEvents),
      ).toHaveLength(0)
    })
    it('uses latest term end rather than tied creation timestamps and cannot fork a renewal', async () => {
      const value = await licenseReady(),
        [first] = await local.db
          .select()
          .from(schema.commercialProductLicenseEvents)
      const [second] = await local.db
        .insert(schema.commercialProductLicenseEvents)
        .values({
          entitlementId: value.grant.id,
          versionId: value.version.id,
          previousLicenseId: first.id,
          decision: 'approved',
          termsVersion: 'synthetic-second',
          evidence: 'https://evidence.example.invalid/second',
          validFrom: new Date(clock + 300000),
          validUntil: new Date(clock + 600000),
          actorId: ownerId,
          idempotencyKey: randomUUID(),
          payloadHash: 'f'.repeat(64),
          createdAt: first.createdAt,
        })
        .returning()
      clock += 600000
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, { previousLicenseId: first.id }),
          )
        ).status,
      ).toBe(409)
      expect(
        (
          await staff(
            'license',
            terms(value.grant.id, { previousLicenseId: second.id }),
          )
        ).status,
      ).toBe(200)
    })
    it('rejects array-coerced product approval fields and rechecks owner authority after waiting for the lock', async () => {
      const value = await paidLicense()
      const productRequest = (path: string, body: unknown) =>
        nativeFetch(crmBase + '/api/commercial/products/' + path, {
          method: 'POST',
          headers: { origin: crmOrigin, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      expect(
        (
          await productRequest('release', {
            versionId: value.version.id,
            decision: ['approved'],
            evidence: 'https://evidence.example.invalid/release',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await productRequest('versions', {
            productId: 'T-BAD-01',
            version: '1.0.0',
            title: 'Synthetic',
            ownerBrand: 'TEE',
            metadata: { ...value.version.metadata, sourceStatus: ['approved'] },
          })
        ).status,
      ).toBe(400)
      const { Pool } = createRequire(import.meta.url)('pg') as {
        Pool: new (options: unknown) => LocalPgPool
      }
      const connection = new Pool({
        host: '127.0.0.1',
        port: local.port,
        user: 'crm_education_rehearsal',
        database: 'postgres',
        max: 1,
      })
      try {
        await connection.query('BEGIN')
        await connection.query('SELECT pg_advisory_xact_lock(7031926)')
        const pending = staff('entries', entry())
        let waiting = false
        for (let attempt = 0; attempt < 100; attempt++) {
          const state = await connection.query<{ waiting: boolean }>(
            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND pid<>pg_backend_pid()) AS waiting",
          )
          if (state.rows[0].waiting) {
            waiting = true
            break
          }
          await new Promise((done) => setTimeout(done, 20))
        }
        expect(waiting).toBe(true)
        await connection.query(
          'UPDATE crm_members SET active=false WHERE id=$1',
          [ownerId],
        )
        await connection.query('COMMIT')
        expect((await pending).status).toBe(403)
        expect(
          await local.db.select().from(schema.commercialThirdPartyEntries),
        ).toHaveLength(0)
      } finally {
        await connection.query('ROLLBACK')
        await connection.end()
      }
    })
    it('classifies one parent receipt without creating tax, deposit or component sales', async () => {
      const value = await paidLicense()
      const input = {
        mode: 'synthetic-finance',
        idempotencyKey: randomUUID(),
        kind: 'classification',
        source: 'product',
        sourceId: value.order.id,
        revision: 0,
        sellerKey: 'test_seller',
        taxHeldMinor: 50,
        depositHeldMinor: 300,
        restrictedHeldMinor: 200,
        evidence: 'https://evidence.example.invalid/finance',
        statementHash: 'f'.repeat(64),
      }
      const responses = await Promise.all([
        staff('finance-record', input),
        staff('finance-record', input),
      ])
      expect(responses.map((r) => r.status)).toEqual([200, 200])
      expect(
        await local.db.select().from(schema.commercialFinanceEvents),
      ).toHaveLength(1)
      const report = await (await staff('finance-report')).json()
      expect(report.currencies[0]).toMatchObject({
        grossExternalReceiptsMinor: 1000,
        taxCollectionsHeldMinor: 50,
        customerDepositsHeldMinor: 300,
        restrictedFundsHeldMinor: 200,
        componentRevenueMinor: 0,
        recognizedRevenueMinor: null,
        distributableOwnerCashMinor: null,
      })
      expect(
        (
          await staff('finance-record', {
            ...input,
            idempotencyKey: randomUUID(),
            revision: 1,
            depositHeldMinor: 1000,
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await staff('finance-record', {
            ...input,
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await staff('finance-record', {
            ...input,
            idempotencyKey: randomUUID(),
            revision: 1,
            sellerKey: 'test_other',
          })
        ).status,
      ).toBe(409)
    })
    it('makes classifications stale after partial refunds and requires a bounded new revision', async () => {
      const value = await paidLicense()
      const input = {
        mode: 'synthetic-finance',
        idempotencyKey: randomUUID(),
        kind: 'classification',
        source: 'product',
        sourceId: value.order.id,
        revision: 0,
        sellerKey: 'test_seller',
        taxHeldMinor: 0,
        depositHeldMinor: 1000,
        restrictedHeldMinor: 0,
        evidence: 'https://evidence.example.invalid/finance',
        statementHash: 'f'.repeat(64),
      }
      expect((await staff('finance-record', input)).status).toBe(200)
      await local.db.insert(schema.commercialProductEvents).values({
        orderId: value.order.id,
        kind: 'refund',
        amountMinor: 400,
        payloadHash: 'a'.repeat(64),
        details: { grossPaidMinor: 1000 },
      })
      const report = await (await staff('finance-report')).json()
      expect(report.currencies[0]).toMatchObject({
        grossExternalReceiptsMinor: 1000,
        refundsMinor: 400,
        unclassifiedReceiptsMinor: 600,
        staleClassifications: 1,
        customerDepositsHeldMinor: 0,
      })
      expect(
        (
          await staff('finance-record', {
            ...input,
            revision: 1,
            idempotencyKey: randomUUID(),
            depositHeldMinor: 600,
          })
        ).status,
      ).toBe(200)
      expect(
        (await (await staff('finance-report')).json()).currencies[0]
          .customerDepositsHeldMinor,
      ).toBe(600)
    })
    it('separates outgoing expenses, fees, transfers and compensation from external receipts', async () => {
      const value = {
        mode: 'synthetic-finance',
        idempotencyKey: randomUUID(),
        kind: 'external-expense',
        sellerKey: 'test_seller',
        provider: 'test_bank',
        account: 'test_business',
        transactionId: 'test_expense',
        amountMinor: 8000,
        currency: 'USD',
        evidence: 'https://evidence.example.invalid/expense',
        statementHash: 'a'.repeat(64),
      }
      expect((await staff('finance-record', value)).status).toBe(200)
      expect((await staff('finance-record', value)).status).toBe(200)
      expect(
        (
          await staff('finance-record', {
            ...value,
            idempotencyKey: randomUUID(),
            sellerKey: 'test_other',
            kind: 'owner-compensation',
          })
        ).status,
      ).toBe(409)
      for (const [kind, amountMinor] of [
        ['internal-transfer', 10000],
        ['owner-compensation', 20000],
        ['processor-fee', 300],
      ] as const)
        expect(
          (
            await staff('finance-record', {
              ...value,
              idempotencyKey: randomUUID(),
              transactionId: 'test_' + kind,
              kind,
              amountMinor,
            })
          ).status,
        ).toBe(200)
      const report = await (await staff('finance-report')).json()
      expect(report.currencies[0]).toMatchObject({
        grossExternalReceiptsMinor: 0,
        externalExpensesMinor: 8000,
        internalTransfersMinor: 10000,
        ownerCompensationMinor: 20000,
        processorFeesMinor: 300,
      })
      expect(
        (
          await staff('finance-record', {
            ...value,
            idempotencyKey: randomUUID(),
            transactionId: 'real_txn',
          })
        ).status,
      ).toBe(400)
      user = { id: otherId }
      expect((await staff('finance-report')).status).toBe(403)
      expect((await staff('finance-record', value)).status).toBe(403)
    })
    it('does not classify unconfirmed, missing or invented component revenue', async () => {
      const value = {
        mode: 'synthetic-finance',
        idempotencyKey: randomUUID(),
        kind: 'classification',
        source: 'product',
        sourceId: randomUUID(),
        revision: 0,
        sellerKey: 'test_seller',
        taxHeldMinor: 0,
        depositHeldMinor: 1,
        restrictedHeldMinor: 0,
        evidence: 'https://evidence.example.invalid/finance',
        statementHash: 'a'.repeat(64),
      }
      expect((await staff('finance-record', value)).status).toBe(404)
      expect(
        (await staff('finance-record', { ...value, source: ['product'] }))
          .status,
      ).toBe(400)
      expect(
        (await staff('finance-record', { ...value, kind: ['classification'] }))
          .status,
      ).toBe(400)
      expect(
        (await staff('finance-record', { ...value, amountMinor: 900 })).status,
      ).toBe(400)
      const payout = await (await staff('entries', entry())).json()
      expect(
        (
          await staff('finance-record', {
            ...value,
            source: 'third-party',
            sourceId: payout.id,
          })
        ).status,
      ).toBe(200)
    })
    it('replays additive migration, denies mutation and leaves new tables without PUBLIC grants', async () => {
      const value = entry()
      expect((await staff('entries', value)).status).toBe(200)
      const migration = await readFile(
        resolve(
          'netlify/database/migrations/20261212214259_third_party_sponsor_license_controls/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(migration)
      await local.pool.query(migration)
      const importsMigration = await readFile(
        resolve(
          'netlify/database/migrations/20261212215534_third_party_import_receipts/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(importsMigration)
      await local.pool.query(importsMigration)
      const financeMigration = await readFile(
        resolve(
          'netlify/database/migrations/20261212221628_synthetic_financial_classification/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(financeMigration)
      await local.pool.query(financeMigration)
      const expense = {
        mode: 'synthetic-finance',
        idempotencyKey: randomUUID(),
        kind: 'external-expense',
        sellerKey: 'test_seller',
        provider: 'test_bank',
        account: 'test_business',
        transactionId: 'test_expense',
        amountMinor: 8000,
        currency: 'USD',
        evidence: 'https://evidence.example.invalid/expense',
        statementHash: 'a'.repeat(64),
      }
      expect((await staff('finance-record', expense)).status).toBe(200)
      await expect(
        local.pool.query('DELETE FROM crm_finance_events'),
      ).rejects.toThrow(/append-only/)
      await expect(
        local.pool.query(
          "UPDATE crm_third_party_entries SET semantic_hash='changed'",
        ),
      ).rejects.toThrow(/append-only/)
      const tables = [
        'crm_third_party_entries',
        'crm_sponsor_fulfillment_events',
        'crm_product_license_events',
        'crm_license_download_tokens',
        'crm_third_party_imports',
        'crm_finance_events',
      ]
      const rls = await local.pool.query(
        'SELECT relrowsecurity FROM pg_class WHERE relname=ANY($1)',
        [tables],
      )
      expect(rls.rows).toHaveLength(6)
      expect(rls.rows.every((row) => row.relrowsecurity)).toBe(true)
      const grants = await local.pool.query(
        "SELECT * FROM information_schema.role_table_grants WHERE grantee='PUBLIC' AND table_name=ANY($1)",
        [tables],
      )
      expect(grants.rows).toHaveLength(0)
    })
  },
)
