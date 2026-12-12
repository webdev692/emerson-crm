// @vitest-environment node
// Opt-in real HTTP → production website proxy → production CRM handler → real
// PostgreSQL. Identity, server catalog fixtures and the database factory are injected. Synthetic
// .invalid records and ephemeral secrets only; no external request is allowed.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { eq } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from '../../db/schema'
import { createLocalPostgres } from '../test/local-postgres'
import type { LocalPgPool } from '../test/local-postgres'
import type { RecordData } from './crm-types'

const fixture = vi.hoisted(() => ({
  db: null as NodePgDatabase<typeof schema> | null,
  user: null as { id: string } | null,
  unavailable: false,
  env: {} as Record<string, string>,
  registry: {
    schemaVersion: 1,
    registryVersion: 'synthetic-batch-i',
    offers: [] as Record<string, unknown>[],
  },
}))
vi.mock('../../db/index', () => ({
  database: () => {
    if (fixture.unavailable || !fixture.db)
      throw new Error('Synthetic database unavailable')
    return fixture.db
  },
}))
vi.mock('../../netlify/functions/lib/commercial-offer-registry.json', () => ({
  default: fixture.registry,
}))
vi.mock('@netlify/identity', () => ({ getUser: async () => fixture.user }))
import crmHandler from '../../netlify/functions/commercial.mts'
import lifecycleHandler from '../../netlify/functions/commercial-lifecycle.mts'

type Brand = 'TEE' | 'TEA' | 'EPDG'
type WebHandler = (
  request: Request,
  context?: { ip: string; deploy: { context: string; published: boolean } },
) => Promise<Response>
type WebFactory = (
  brand: Brand,
  dependencies: {
    env: (key: string) => string | undefined
    fetch: typeof fetch
    now: () => number
  },
) => WebHandler
const enabled = process.env.CRM_COMMERCIAL_POSTGRES_TEST === '1'
const crmOrigin = 'https://synthetic--emerson-crm.netlify.app'
const intakePath = '/api/commercial/intake'
const origins: Record<Brand, string> = {
  TEE: 'https://synthetic--theemerson.netlify.app',
  TEA: 'https://synthetic--emersonagency.netlify.app',
  EPDG: 'https://synthetic--emersonprofessionaldevelopment.netlify.app',
}
const ids = {
  owner: '10000000-0000-4000-8000-000000000001',
  manager: '10000000-0000-4000-8000-000000000002',
  viewer: '10000000-0000-4000-8000-000000000003',
  hr: '10000000-0000-4000-8000-000000000004',
}
const token = randomBytes(32).toString('base64url')
const formSecret = randomBytes(32).toString('base64url')
const webhookSecret = randomBytes(32).toString('base64url')
const nativeFetch = globalThis.fetch.bind(globalThis)
let local: Awaited<ReturnType<typeof createLocalPostgres>>
let clock = Date.now()
let lostReceipt = false
let crmBase = ''
let webBase = ''
let forwarded = 0
const handlers = {} as Record<Brand, WebHandler>
let newsletterHandler: WebHandler
const servers: ReturnType<typeof createServer>[] = []

async function webRequest(req: IncomingMessage, logicalUrl: string) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined)
      headers.set(key, Array.isArray(value) ? value.join(',') : value)
  return new Request(logicalUrl, {
    method: req.method,
    headers,
    ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
  })
}
async function send(res: ServerResponse, response: Response) {
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
}
async function serve(handler: (req: IncomingMessage) => Promise<Response>) {
  const server = createServer((req, res) => {
    void handler(req)
      .then((response) => send(res, response))
      .catch(() => {
        res.writeHead(503, { 'content-type': 'application/json' })
        res.end('{"error":"Synthetic HTTP boundary unavailable"}')
      })
  })
  servers.push(server)
  await new Promise<void>((done, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => done())
  })
  const address = server.address()
  if (
    !address ||
    typeof address === 'string' ||
    address.address !== '127.0.0.1'
  )
    throw new Error('Synthetic HTTP server must bind to loopback')
  return `http://127.0.0.1:${address.port}`
}
const sample = (changes: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(),
  kind: 'inquiry',
  service: 'research-communication',
  name: 'SYNTHETIC Commercial Test',
  email: 'customer@example.invalid',
  organization: 'Synthetic Organization',
  message: 'Please review this synthetic commercial inquiry.',
  contactConsent: true,
  newsletterConsent: false,
  privacyVersion: '2026-12-commercial-v1',
  attribution: {
    utm_source: 'synthetic',
    utm_medium: 'integration',
    utm_campaign: 'phase-ii',
    landing_path: '/professional-services',
  },
  ...changes,
})
async function challenge(brand: Brand = 'TEE') {
  const response = await nativeFetch(`${webBase}/${brand}/intake`)
  expect(response.status).toBe(200)
  const config = await response.json()
  expect(config.available).toBe(true)
  clock += 2500
  return config.challenge as string
}
async function submit(
  payload: Record<string, unknown>,
  brand: Brand = 'TEE',
  proof?: string,
) {
  const value = proof || (await challenge(brand))
  return nativeFetch(`${webBase}/${brand}/intake`, {
    method: 'POST',
    headers: { origin: origins[brand], 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, challenge: value }),
  })
}
async function api(path: string, payload?: Record<string, unknown>) {
  return nativeFetch(
    `${crmBase}/api/commercial/${path}`,
    payload
      ? {
          method: 'POST',
          headers: { origin: crmOrigin, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }
      : undefined,
  )
}
async function leadRows() {
  return local.db.select().from(schema.commercialLeads)
}
async function serverAction(path: string, payload: Record<string, unknown>) {
  return nativeFetch(`${crmBase}/api/commercial/${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
  })
}
async function newsletterAction(payload: Record<string, unknown>) {
  return nativeFetch(`${webBase}/TEE/newsletter`, {
    method: 'POST',
    headers: { origin: origins.TEE, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}
async function lifecycle(action: string, values: Record<string, unknown> = {}) {
  const [lead] = await leadRows()
  return api('lifecycle', {
    action,
    leadId: lead.id,
    revision: lead.revision,
    idempotencyKey: randomUUID(),
    ...values,
  })
}
function syntheticOffer(id: string, ownerBrand: string, amountMinor: number) {
  return {
    id,
    ownerBrand,
    serviceId: 'research-communication',
    title: 'Synthetic service',
    summary: 'Isolated fixture only',
    scope: ['Synthetic scope'],
    exclusions: ['No real delivery'],
    turnaround: null,
    price: {
      kind: 'fixed',
      currency: 'USD',
      amountMinor,
      interval: null,
      sourceText: 'Synthetic amount',
    },
    status: 'approved',
    publication: {
      previewApproved: true,
      publicApproved: false,
      checkoutApproved: false,
    },
    contractingEntityKey: null,
    bundleComponents: [] as Array<{
      offerId: string
      quantity: number
      deliveryBrand: string
    }>,
    source: {
      fileName: 'synthetic-only.json',
      sha256: 'a'.repeat(64),
      recordId: id,
    },
    flagship: false,
  }
}
async function seedApprovedProposal() {
  const parentOffer = syntheticOffer('T-PARENT-01', 'TEE', 39900)
  parentOffer.bundleComponents = [
    { offerId: 'T-RESEARCH-01', quantity: 1, deliveryBrand: 'HELENA' },
    { offerId: 'T-TEAM-01', quantity: 1, deliveryBrand: 'DARIN' },
  ]
  fixture.registry.offers = [
    parentOffer,
    syntheticOffer('T-RESEARCH-01', 'HELENA', 15000),
    syntheticOffer('T-TEAM-01', 'DARIN', 15000),
  ]
  const [lead] = await leadRows()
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
    title: 'SYNTHETIC reviewed fixture',
    ownerId: ids.owner,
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
        sourceCategory: 'Inbound inquiry',
        sourceEvidence: 'https://evidence.example.invalid/source',
        discoveryAt: new Date(Date.now() - 120000).toISOString(),
        proposalId,
        writtenAcceptance:
          'https://evidence.example.invalid/synthetic-acceptance',
        capacityStatus: 'Confirmed',
      },
      opportunityId,
    ),
  )
  await local.db.insert(schema.records).values(
    row(
      'proposal',
      {
        validUntil: '2099-12-31',
        price: '399.00',
        offerId: 'T-PARENT-01',
      },
      proposalId,
      opportunityId,
    ),
  )
  await local.db.insert(schema.records).values([
    row(
      'approval',
      { targetRevision: 1, decision: 'approved' },
      randomUUID(),
      proposalId,
    ),
    row(
      'activity',
      {
        activityType: 'Proposal sent',
        proposalId,
        contactEvent: true,
        occurredAt: new Date(Date.now() - 120000).toISOString(),
        evidence: 'https://evidence.example.invalid/sent',
      },
      randomUUID(),
      opportunityId,
    ),
    row('workorder', { proposalId }, randomUUID(), opportunityId),
    row(
      'activity',
      {
        activityType: 'Client initiated contact',
        occurredAt: new Date(Date.now() - 60000).toISOString(),
        evidence: 'https://evidence.example.invalid/reply',
        nextStep: 'Confirm remaining approvals',
      },
      randomUUID(),
      opportunityId,
    ),
    row(
      'discovery',
      {
        result: 'S5',
        heldAt: new Date(Date.now() - 180000).toISOString(),
        facts: 'Synthetic need',
        buyerStatements: 'Synthetic buyer',
        criteria: ['Met', 'Met', 'Met', 'Met', 'Met'],
      },
      randomUUID(),
      opportunityId,
    ),
  ])
  // Explicit local fixture only: no original commercial offer approval is claimed.
  await local.db
    .update(schema.commercialLeads)
    .set({
      offerId: 'T-PARENT-01',
      offerSnapshot: {
        registryVersion: fixture.registry.registryVersion,
        ...parentOffer,
      },
    })
    .where(eq(schema.commercialLeads.id, lead.id))
  await linkAndQualify(lead.id, opportunityId)
  return { opportunityId, proposalId, leadId: lead.id }
}
async function linkAndQualify(leadId: string, opportunityId: string) {
  for (const action of ['link-opportunity', 'qualification-review']) {
    const [lead] = await local.db
      .select()
      .from(schema.commercialLeads)
      .where(eq(schema.commercialLeads.id, leadId))
    const response = await api('lifecycle', {
      leadId,
      revision: lead.revision,
      idempotencyKey: randomUUID(),
      action,
      opportunityId,
      ...(action === 'qualification-review'
        ? {
            confirmedNeed: 'Synthetic confirmed business need',
            buyerRole: 'Synthetic budget role hypothesis',
            evidence: 'https://evidence.example.invalid/qualification',
          }
        : {}),
    })
    expect(response.status, JSON.stringify(await response.json())).toBe(200)
  }
}
async function advance(stage: string, opportunityId?: string) {
  const [lead] = await leadRows()
  return api('stage', {
    id: lead.id,
    revision: lead.revision,
    stage,
    evidence: 'Synthetic verified lifecycle evidence',
    ...(opportunityId ? { opportunityId } : {}),
  })
}
async function closedWonOrder() {
  expect((await submit(sample())).status).toBe(200)
  const refs = await seedApprovedProposal()
  expect(
    (await lifecycle('link-proposal', { opportunityId: refs.opportunityId }))
      .status,
  ).toBe(200)
  for (const stage of [
    'Qualified Lead',
    'Contacted',
    'Engaged',
    'Discovery Scheduled',
    'Proposal Submitted',
    'Negotiation',
    'Closed Won',
  ])
    expect((await advance(stage, refs.opportunityId)).status, stage).toBe(200)
  const orderInput = {
    idempotencyKey: randomUUID(),
    ...refs,
    contractingEntityKey: 'synthetic',
    allocations: [
      {
        offerId: 'T-RESEARCH-01',
        brand: 'HELENA',
        amountMinor: 15000,
        responsibility: 'Synthetic research component',
      },
      {
        offerId: 'T-TEAM-01',
        brand: 'DARIN',
        amountMinor: 15000,
        responsibility: 'Synthetic team component',
      },
      {
        offerId: 'T-PARENT-01',
        brand: 'TEE',
        amountMinor: 9900,
        responsibility: 'Synthetic coordination component',
      },
    ],
  }
  const { proposalId: _, ...payload } = orderInput
  void _
  const response = await api('sandbox/order', payload)
  const result = await response.json()
  expect(response.status, JSON.stringify(result)).toBe(201)
  expect(result).toMatchObject({ chargeable: false, invoiceIssued: false })
  expect(result.order.amountMinor).toBe(39900)
  return { ...refs, orderId: result.order.id as string, orderInput: payload }
}
function paymentEvent(orderId: string, changes: Record<string, unknown> = {}) {
  return {
    mode: 'synthetic-sandbox',
    orderId,
    providerEventId: `test_${randomUUID()}`,
    transactionId: `test_${randomUUID()}`,
    kind: 'payment',
    amountMinor: 39900,
    currency: 'USD',
    reference: 'SYNTHETIC local receipt',
    ...changes,
  }
}
async function webhook(
  event: Record<string, unknown>,
  options: { badSignature?: boolean; stale?: boolean } = {},
) {
  const raw = JSON.stringify(event),
    timestamp = Math.floor(Date.now() / 1000) - (options.stale ? 600 : 0)
  const signature = createHmac(
    'sha256',
    options.badSignature ? randomBytes(32) : webhookSecret,
  )
    .update(`${timestamp}.${raw}`)
    .digest('hex')
  return nativeFetch(`${crmBase}/api/commercial/sandbox/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-emerson-sandbox-signature': `t=${timestamp},v1=${signature}`,
    },
    body: raw,
  })
}

describe.skipIf(!enabled)(
  'commercial website HTTP to CRM and PostgreSQL',
  () => {
    beforeAll(async () => {
      local = await createLocalPostgres('commercial')
      fixture.db = local.db
      vi.stubGlobal('Netlify', {
        env: { get: (key: string) => fixture.env[key] },
      })
      crmBase = await serve(async (req) => {
        const request = await webRequest(req, `${crmOrigin}${req.url}`)
        return [
          '/api/commercial/intake',
          '/api/commercial/pipeline',
          '/api/commercial/eligibility',
          '/api/commercial/stage',
        ].includes(new URL(request.url).pathname)
          ? crmHandler(request)
          : lifecycleHandler(request)
      })
      const frontend = resolve(
        dirname(fileURLToPath(import.meta.url)),
        '../../../frontend/shared/commercial-server.mjs',
      )
      const { createCommercialHandler } = (await import(
        pathToFileURL(frontend).href
      )) as { createCommercialHandler: WebFactory }
      const config: Record<string, string> = {
        COMMERCIAL_INTAKE_MODE: 'sandbox',
        COMMERCIAL_CRM_INTAKE_URL: `${crmOrigin}${intakePath}`,
        COMMERCIAL_INTAKE_TOKEN: token,
        COMMERCIAL_FORM_SECRET: formSecret,
        COMMERCIAL_PRIVACY_APPROVED: 'true',
        COMMERCIAL_NEWSLETTER_ACTIONS_MODE: 'sandbox',
        COMMERCIAL_CRM_NEWSLETTER_ACTION_URL: `${crmOrigin}/api/commercial/newsletter-action`,
      }
      const transport: typeof fetch = async (input, init) => {
        const target = input instanceof Request ? input.url : String(input)
        expect([
          `${crmOrigin}${intakePath}`,
          `${crmOrigin}/api/commercial/newsletter-action`,
        ]).toContain(target)
        expect(init?.redirect).toBe('error')
        forwarded++
        const response = await nativeFetch(
          `${crmBase}${new URL(target).pathname}`,
          init,
        )
        if (lostReceipt) {
          lostReceipt = false
          throw new Error('Synthetic lost HTTP response after commit')
        }
        return response
      }
      for (const brand of Object.keys(origins) as Brand[])
        handlers[brand] = createCommercialHandler(brand, {
          env: (key) => config[key],
          fetch: transport,
          now: () => clock,
        })
      const newsletterModule = (await import(
        pathToFileURL(
          resolve(dirname(frontend), 'commercial-newsletter-server.mjs'),
        ).href
      )) as {
        createNewsletterActionHandler: (
          dependencies: Pick<Parameters<WebFactory>[1], 'env' | 'fetch'>,
        ) => WebHandler
      }
      newsletterHandler = newsletterModule.createNewsletterActionHandler({
        env: (key) => config[key],
        fetch: transport,
      })
      webBase = await serve(async (req) => {
        const brand = req.url?.split('/')[1] as Brand
        if (!handlers[brand]) return new Response('Not found', { status: 404 })
        const newsletter = req.url?.endsWith('/newsletter')
        return (newsletter ? newsletterHandler : handlers[brand])(
          await webRequest(
            req,
            `${origins[brand]}/.netlify/functions/${newsletter ? 'commercial-newsletter' : 'commercial-intake'}`,
          ),
          {
            ip: '127.0.0.1',
            deploy: { context: 'dev', published: false },
          },
        )
      })
      await writeFile(
        join(local.evidence, 'http-boundaries.json'),
        JSON.stringify(
          {
            loopbackServers: 2,
            externalRequests: false,
            identity: 'injected synthetic staff',
            database: 'real PostgreSQL with reviewed migrations',
            frontendModuleSha256: (await import('node:crypto'))
              .createHash('sha256')
              .update(await readFile(frontend))
              .digest('hex'),
            transport:
              'Production destination allowlist retained; test-only transport rewrites exact synthetic URL to loopback HTTP.',
          },
          null,
          2,
        ),
      )
    }, 120000)
    beforeEach(async () => {
      fixture.unavailable = false
      lostReceipt = false
      forwarded = 0
      fixture.env = {
        COMMERCIAL_MODE: 'sandbox',
        COMMERCIAL_INTAKE_TOKEN: token,
        COMMERCIAL_NEWSLETTER_ACTIONS_MODE: 'sandbox',
        COMMERCIAL_SANDBOX_WEBHOOK_SECRET: webhookSecret,
        COMMERCIAL_SANDBOX_ENTITY_CONFIG: JSON.stringify({
          synthetic: {
            syntheticOnly: true,
            currency: 'USD',
            minorUnitDigits: 2,
          },
        }),
      }
      fixture.user = { id: ids.owner }
      fixture.registry.offers = []
      fixture.registry.registryVersion = 'synthetic-batch-i'
      await local.pool.query(
        'TRUNCATE crm_commercial_events, crm_commercial_rate_limits, crm_commercial_leads, crm_commercial_subscriptions, crm_commercial_lifecycle_events, crm_records, crm_members, crm_audit CASCADE',
      )
      await local.db.insert(schema.members).values([
        {
          id: ids.owner,
          email: 'owner@example.invalid',
          name: 'Synthetic owner',
          role: 'owner',
          active: true,
          commercial: true,
        },
        {
          id: ids.manager,
          email: 'manager@example.invalid',
          name: 'Synthetic manager',
          role: 'manager',
          active: true,
          commercial: true,
        },
        {
          id: ids.viewer,
          email: 'viewer@example.invalid',
          name: 'Synthetic viewer',
          role: 'viewer',
          active: true,
          commercial: true,
        },
        {
          id: ids.hr,
          email: 'hr@example.invalid',
          name: 'Synthetic HR',
          role: 'manager',
          active: true,
          commercial: false,
          hr: true,
        },
      ])
    })
    afterAll(async () => {
      for (const server of servers)
        await new Promise<void>((done) => server.close(() => done()))
      vi.unstubAllGlobals()
      await local?.stop()
    }, 60000)

    it('persists inquiries from each brand and reloads attribution and separate consent from SQL', async () => {
      for (const brand of Object.keys(origins) as Brand[]) {
        const response = await submit(
          sample({ newsletterConsent: brand === 'TEA' }),
          brand,
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ ok: true, sandbox: true })
      }
      const rows = await leadRows()
      expect(rows).toHaveLength(3)
      expect(rows.map((row) => row.brand).sort()).toEqual([
        'EPDG',
        'TEA',
        'TEE',
      ])
      expect(
        rows.every((row) => row.attribution.utm_campaign === 'phase-ii'),
      ).toBe(true)
      expect(rows.find((row) => row.brand === 'TEE')?.newsletterStatus).toBe(
        'not-requested',
      )
      expect(rows.find((row) => row.brand === 'TEA')?.newsletterStatus).toBe(
        'pending-confirmation',
      )
      const reloaded = await api('pipeline')
      expect(reloaded.status).toBe(200)
      expect((await reloaded.json()).leads).toHaveLength(3)
      expect(await local.db.select().from(schema.records)).toHaveLength(0)
    })
    it('deduplicates simultaneous HTTP retries and rejects reuse with changed content', async () => {
      const payload = sample()
      const proof = await challenge()
      const responses = await Promise.all([
        submit(payload, 'TEE', proof),
        submit(payload, 'TEE', proof),
        submit(payload, 'TEE', proof),
      ])
      expect(responses.map((response) => response.status)).toEqual([
        200, 200, 200,
      ])
      const receipts = await Promise.all(
        responses.map((response) => response.json()),
      )
      expect(new Set(receipts.map((receipt) => receipt.reference)).size).toBe(1)
      expect(await leadRows()).toHaveLength(1)
      const changed = await submit(
        {
          ...payload,
          message: 'Different synthetic message using the same reference.',
        },
        'TEE',
        proof,
      )
      expect(changed.status).toBe(502)
      expect(await changed.json()).not.toHaveProperty('ok', true)
      expect(await leadRows()).toHaveLength(1)
    })
    it('does not confirm an unacknowledged write and retries a committed lost response without duplicates', async () => {
      const payload = sample()
      const proof = await challenge()
      lostReceipt = true
      const first = await submit(payload, 'TEE', proof)
      expect(first.status).toBe(502)
      expect(await first.json()).not.toHaveProperty('ok', true)
      expect(await leadRows()).toHaveLength(1)
      const retry = await submit(payload, 'TEE', proof)
      expect(retry.status).toBe(200)
      expect(await leadRows()).toHaveLength(1)
    })
    it('rolls back unavailable service writes and succeeds only after recovery', async () => {
      const payload = sample()
      const proof = await challenge()
      fixture.unavailable = true
      const first = await submit(payload, 'TEE', proof)
      expect(first.status).toBe(502)
      expect(await first.json()).not.toHaveProperty('reference')
      fixture.unavailable = false
      expect(await leadRows()).toHaveLength(0)
      expect((await submit(payload, 'TEE', proof)).status).toBe(200)
      expect(await leadRows()).toHaveLength(1)
    })
    it('rejects invalid consent, malformed email, honeypot and cross-origin submissions before forwarding', async () => {
      const proof = await challenge()
      for (const payload of [
        sample({ contactConsent: false }),
        sample({ email: 'invalid' }),
        sample({ website: 'bot' }),
      ])
        expect((await submit(payload, 'TEE', proof)).status).toBe(400)
      const foreign = await nativeFetch(`${webBase}/TEE/intake`, {
        method: 'POST',
        headers: {
          origin: 'https://foreign.invalid',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ...sample(), challenge: proof }),
      })
      expect(foreign.status).toBe(403)
      expect(forwarded).toBe(0)
      expect(await leadRows()).toHaveLength(0)
    })
    it('rejects oversized data and authenticates the server integration independently', async () => {
      const oversized = await submit(sample({ message: 'x'.repeat(17000) }))
      expect(oversized.status).toBe(400)
      const unauthorized = await nativeFetch(`${crmBase}${intakePath}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(sample()),
      })
      expect(unauthorized.status).toBe(401)
      const browser = await nativeFetch(`${crmBase}${intakePath}`, {
        method: 'POST',
        headers: {
          origin: crmOrigin,
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(sample()),
      })
      expect(browser.status).toBe(403)
      expect(await leadRows()).toHaveLength(0)
    })
    it('requires active commercial membership and keeps HR records out of commercial responses', async () => {
      expect((await submit(sample())).status).toBe(200)
      fixture.user = null
      expect((await api('pipeline')).status).toBe(401)
      fixture.user = { id: ids.hr }
      expect((await api('pipeline')).status).toBe(403)
      fixture.user = { id: ids.viewer }
      expect((await api('pipeline')).status).toBe(200)
      const [lead] = await leadRows()
      expect(
        (
          await api('stage', {
            id: lead.id,
            revision: lead.revision,
            stage: 'Qualified Lead',
            evidence: 'Synthetic qualification review',
          })
        ).status,
      ).toBe(403)
      await local.db
        .update(schema.members)
        .set({ active: false })
        .where(eq(schema.members.id, ids.viewer))
      expect((await api('pipeline')).status).toBe(403)
    })
    it('serializes concurrent stage changes, persists one audit event, and rejects stale reload revisions', async () => {
      await submit(sample())
      await seedApprovedProposal()
      const [lead] = await leadRows()
      fixture.user = { id: ids.manager }
      const update = {
        id: lead.id,
        revision: lead.revision,
        stage: 'Qualified Lead',
        evidence: 'Synthetic scope reviewed with permission',
      }
      const responses = await Promise.all([
        api('stage', update),
        api('stage', update),
      ])
      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 409,
      ])
      expect(
        await local.db.select().from(schema.commercialEvents),
      ).toHaveLength(1)
      const [saved] = await leadRows()
      expect(saved.stage).toBe('Qualified Lead')
      expect(saved.revision).toBe(lead.revision + 1)
      expect((await api('stage', update)).status).toBe(409)
    })
    it('applies the real database rate limit to concurrent unique submissions', async () => {
      const proof = await challenge()
      const responses = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          submit(
            sample({ email: `rate-${index}@example.invalid` }),
            'TEE',
            proof,
          ),
        ),
      )
      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 200, 200, 200, 200, 429,
      ])
      expect(await leadRows()).toHaveLength(5)
      const rates = await local.db.select().from(schema.commercialRateLimits)
      expect(rates[0].count).toBe(5)
    })
    it('assigns a commercial owner and records one follow-up across retries and completion', async () => {
      await submit(sample())
      expect((await lifecycle('assign', { ownerId: ids.hr })).status).toBe(403)
      expect((await lifecycle('assign', { ownerId: ids.manager })).status).toBe(
        200,
      )
      const [lead] = await leadRows()
      expect(lead.assignedOwnerId).toBe(ids.manager)
      const task = {
        action: 'followup-create',
        ownerId: ids.manager,
        leadId: lead.id,
        revision: lead.revision,
        idempotencyKey: randomUUID(),
        title: 'Synthetic follow-up',
        dueAt: new Date(Date.now() + 86400000).toISOString(),
      }
      const retries = await Promise.all([
        api('lifecycle', task),
        api('lifecycle', task),
      ])
      expect(retries.map((r) => r.status)).toEqual([200, 200])
      const tasks = await local.db.select().from(schema.commercialFollowups)
      expect(tasks).toHaveLength(1)
      fixture.user = { id: ids.manager }
      const details = await api(`details?leadId=${lead.id}`)
      expect(details.status).toBe(200)
      expect((await details.json()).followups).toHaveLength(1)
      expect(
        (
          await lifecycle('followup-complete', {
            followupId: tasks[0].id,
            evidence: 'Synthetic contact completed',
          })
        ).status,
      ).toBe(200)
      expect(
        (await local.db.select().from(schema.commercialFollowups))[0].status,
      ).toBe('complete')
    })
    it('rechecks commercial authority after waiting for the shared transaction lock', async () => {
      await submit(sample())
      const [lead] = await leadRows()
      const { Pool } = createRequire(import.meta.url)('pg') as {
        Pool: new (options: unknown) => LocalPgPool
      }
      const blocker = new Pool({
        host: '127.0.0.1',
        port: local.port,
        user: 'crm_education_rehearsal',
        database: 'postgres',
        max: 1,
      })
      fixture.user = { id: ids.manager }
      try {
        await blocker.query('BEGIN')
        await blocker.query('SELECT pg_advisory_xact_lock(7031926)')
        const pending = api('lifecycle', {
          action: 'assign',
          ownerId: ids.owner,
          leadId: lead.id,
          revision: lead.revision,
          idempotencyKey: randomUUID(),
        })
        let waiting = false
        for (let attempt = 0; attempt < 100; attempt++) {
          const state = await blocker.query<{ waiting: boolean }>(
            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event='advisory' AND pid<>pg_backend_pid()) AS waiting",
          )
          if (state.rows[0].waiting) {
            waiting = true
            break
          }
          await new Promise((done) => setTimeout(done, 20))
        }
        expect(waiting).toBe(true)
        await blocker.query(
          'UPDATE crm_members SET commercial=false WHERE id=$1',
          [ids.manager],
        )
        await blocker.query('COMMIT')
        expect((await pending).status).toBe(403)
        expect((await leadRows())[0].assignedOwnerId).toBeNull()
      } finally {
        await blocker.query('ROLLBACK')
        await blocker.end()
      }
    }, 15000)
    it('deduplicates newsletter consent and enforces confirmation, preferences and permanent unsubscribe', async () => {
      const newsletter = () =>
        sample({
          kind: 'newsletter',
          service: 'general',
          contactConsent: false,
          newsletterConsent: true,
        })
      expect((await submit(newsletter())).status).toBe(200)
      expect((await submit(newsletter())).status).toBe(200)
      const subscriptions = await local.db
        .select()
        .from(schema.commercialSubscriptions)
      expect(subscriptions).toHaveLength(1)
      expect(subscriptions[0].status).toBe('pending-confirmation')
      const getToken = async (purpose: string) => {
        const response = await api('newsletter-token', {
          subscriptionId: subscriptions[0].id,
          purpose,
        })
        expect(response.status).toBe(200)
        const result = await response.json()
        expect(result.delivery).toBe('not-sent-synthetic-review-only')
        return result.token as string
      }
      const confirm = await getToken('confirm')
      expect(
        (
          await newsletterAction({
            action: 'unsubscribe',
            token: confirm,
          })
        ).status,
      ).toBe(400)
      const first = await newsletterAction({
        action: 'confirm',
        token: confirm,
      })
      expect(await first.json()).toMatchObject({
        ok: true,
        status: 'confirmed',
      })
      expect(
        (
          await newsletterAction({
            action: 'confirm',
            token: confirm,
          })
        ).status,
      ).toBe(200)
      const preferenceToken = await getToken('preferences')
      const preferences = {
        brands: ['TEE', 'EPDG'],
        topics: ['research-communication', 'institutional-training'],
      }
      expect(
        (
          await newsletterAction({
            action: 'preferences',
            token: preferenceToken,
            preferences,
          })
        ).status,
      ).toBe(200)
      expect(
        (await local.db.select().from(schema.commercialSubscriptions))[0]
          .preferences,
      ).toEqual({
        brands: ['EPDG', 'TEE'],
        topics: ['institutional-training', 'research-communication'],
      })
      const reusedPreference = await newsletterAction({
        action: 'unsubscribe',
        token: preferenceToken,
      })
      expect(reusedPreference.ok).toBe(false)
      expect(
        (await local.db.select().from(schema.commercialSubscriptions))[0]
          .status,
      ).toBe('confirmed')
      const unsubscribe = await getToken('unsubscribe')
      fixture.env.COMMERCIAL_MODE = 'off'
      expect(
        (
          await newsletterAction({
            action: 'unsubscribe',
            token: unsubscribe,
          })
        ).status,
      ).toBe(200)
      fixture.env.COMMERCIAL_MODE = 'sandbox'
      expect((await submit(newsletter())).status).toBe(200)
      expect(
        (await local.db.select().from(schema.commercialSubscriptions))[0]
          .status,
      ).toBe('unsubscribed')
      const freshConfirm = await getToken('confirm')
      expect(
        await (
          await newsletterAction({
            action: 'confirm',
            token: freshConfirm,
          })
        ).json(),
      ).toMatchObject({ status: 'unsubscribed' })
      const tokens = await local.db.select().from(schema.commercialTokens)
      expect(tokens.some((entry) => entry.hash === confirm)).toBe(false)
      expect(tokens.every((entry) => /^[a-f0-9]{64}$/.test(entry.hash))).toBe(
        true,
      )
      expect(await local.db.select().from(schema.records)).toHaveLength(0)
    })
    it('expires capability tokens and honors current suppression when a confirmation is replayed', async () => {
      await submit(sample({ newsletterConsent: true }))
      const [subscription] = await local.db
        .select()
        .from(schema.commercialSubscriptions)
      const issue = async () =>
        (
          await (
            await api('newsletter-token', {
              subscriptionId: subscription.id,
              purpose: 'confirm',
            })
          ).json()
        ).token as string
      const expired = await issue()
      await local.pool.query(
        "UPDATE crm_commercial_tokens SET expires_at=now()-interval '1 minute'",
      )
      expect(
        (await newsletterAction({ action: 'confirm', token: expired })).status,
      ).toBe(400)
      const current = await issue()
      expect(
        (await newsletterAction({ action: 'confirm', token: current })).status,
      ).toBe(200)
      await local.db.insert(schema.records).values({
        kind: 'suppression',
        title: 'SYNTHETIC permanent restriction',
        ownerId: ids.owner,
        access: 'hr',
        data: { identity: subscription.email },
      })
      const replay = await newsletterAction({
        action: 'confirm',
        token: current,
      })
      expect(replay.status).toBe(200)
      expect((await replay.json()).status).toBe('suppressed')
    })
    it('keeps suppressed inquiries and newsletter identities restricted without exposing HR records', async () => {
      await local.db.insert(schema.records).values({
        kind: 'suppression',
        title: 'Synthetic private suppression',
        ownerId: ids.owner,
        access: 'hr',
        data: {
          identity: 'customer@example.invalid',
          privateNote: 'SYNTHETIC HR NEVER EXPOSE',
        },
      })
      expect((await submit(sample({ newsletterConsent: true }))).status).toBe(
        200,
      )
      const [lead] = await leadRows()
      expect(lead.contactPermission).toBe('Do not contact')
      expect(
        (await local.db.select().from(schema.commercialSubscriptions))[0]
          .status,
      ).toBe('suppressed')
      expect((await lifecycle('assign', { ownerId: ids.manager })).status).toBe(
        403,
      )
      const details = await api(`details?leadId=${lead.id}`)
      expect(await details.text()).not.toContain('SYNTHETIC HR NEVER EXPOSE')
    })
    it('rejects unknown offers and keeps manual consultation state separate from confirmed bookings', async () => {
      const payload = {
        ...sample({ kind: 'consultation' }),
        brand: 'TEE',
        rateKey: 'b'.repeat(64),
        consultation: {
          type: 'helena',
          timeZone: 'America/New_York',
          preferredWindow: 'Synthetic weekday afternoon preference',
        },
      }
      const response = await submit(payload)
      expect(response.status).toBe(200)
      expect((await leadRows())[0].consultation.status).toBe(
        'requested-not-booked',
      )
      expect(
        (
          await lifecycle('consultation-update', {
            status: 'reschedule-requested',
            evidence: 'Synthetic requested time changed',
          })
        ).status,
      ).toBe(200)
      expect((await leadRows())[0].consultation.status).toBe(
        'reschedule-requested',
      )
      const events = await local.db
        .select()
        .from(schema.commercialLifecycleEvents)
      expect(events[0].payload.bookingConfirmed).toBe(false)
      expect(
        (
          await serverAction('intake', {
            ...payload,
            idempotencyKey: randomUUID(),
            offerId: 'UNAPPROVED-UNKNOWN',
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await serverAction('intake', {
            ...payload,
            idempotencyKey: randomUUID(),
            consultation: { ...payload.consultation, timeZone: 'Invalid/Zone' },
          })
        ).status,
      ).toBe(400)
      expect(await leadRows()).toHaveLength(1)
    })
    it('keeps institutional scheduling gated in real SQL while manual requests remain available', async () => {
      expect(
        (
          await submit(
            sample({
              kind: 'consultation',
              service: 'institutional-training',
              consultation: {
                type: 'training',
                timeZone: 'America/New_York',
                preferredWindow: 'Synthetic planning preference only',
              },
            }),
            'EPDG',
          )
        ).status,
      ).toBe(200)
      const refs = await seedApprovedProposal()
      for (const stage of ['Qualified Lead', 'Contacted', 'Engaged'])
        expect((await advance(stage)).status).toBe(200)
      const [before] = await leadRows()
      const events = await local.db.select().from(schema.commercialEvents)
      const baselineLifecycleEvents = await local.db
        .select()
        .from(schema.commercialLifecycleEvents)
      const identities: {
        service: string
        consultation: Record<string, string>
        offerSnapshot: Record<string, unknown>
      }[] = [
        {
          service: 'institutional-training',
          consultation: {},
          offerSnapshot: {},
        },
        {
          service: 'general',
          consultation: { type: 'training', status: 'requested-not-booked' },
          offerSnapshot: {},
        },
        {
          service: 'general',
          consultation: {},
          offerSnapshot: { serviceId: 'institutional-training' },
        },
      ]
      for (const values of identities) {
        await local.db
          .update(schema.commercialLeads)
          .set(values)
          .where(eq(schema.commercialLeads.id, before.id))
        expect((await advance('Discovery Scheduled')).status).toBe(409)
        const [after] = await leadRows()
        expect(after.stage).toBe('Engaged')
        expect(after.revision).toBe(before.revision)
        expect(await local.db.select().from(schema.commercialEvents)).toEqual(
          events,
        )
      }
      await local.db
        .update(schema.commercialLeads)
        .set({
          service: 'institutional-training',
          consultation: { type: 'training', status: 'requested-not-booked' },
        })
        .where(eq(schema.commercialLeads.id, before.id))
      for (const status of ['scheduled', 'confirmed']) {
        expect(
          (
            await lifecycle('consultation-update', {
              status,
              evidence: 'Synthetic forbidden booking attempt',
            })
          ).status,
        ).toBe(400)
        expect((await leadRows())[0].revision).toBe(before.revision)
      }
      expect(
        await local.db.select().from(schema.commercialLifecycleEvents),
      ).toEqual(baselineLifecycleEvents)
      expect(
        (
          await lifecycle('consultation-update', {
            status: 'reschedule-requested',
            evidence: 'Synthetic manual planning change',
          })
        ).status,
      ).toBe(200)
      const [after] = await leadRows()
      expect(after.consultation.status).toBe('reschedule-requested')
      expect(after.stage).toBe('Engaged')
      const lifecycleEvents = await local.db
        .select()
        .from(schema.commercialLifecycleEvents)
      const manualEvents = lifecycleEvents.filter(
        (event) => event.kind === 'consultation-request-updated',
      )
      expect(manualEvents).toHaveLength(1)
      expect(manualEvents[0].payload.bookingConfirmed).toBe(false)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(0)
      // Synthetic prior-stage fixture models a legacy Closed Won row. Capacity
      // must still block a NEW order without rewriting the historical lead.
      await local.db
        .update(schema.commercialLeads)
        .set({ stage: 'Closed Won' })
        .where(eq(schema.commercialLeads.id, before.id))
      const [priorOrderAttempt] = await leadRows()
      const response = await api('sandbox/order', {
        idempotencyKey: randomUUID(),
        leadId: refs.leadId,
        opportunityId: refs.opportunityId,
        contractingEntityKey: 'synthetic',
        allocations: [],
      })
      expect(response.status).toBe(409)
      expect(await response.text()).toContain('capacity is pending')
      expect((await leadRows())[0]).toEqual(priorOrderAttempt)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(0)
      expect(
        await local.db.select().from(schema.commercialLifecycleEvents),
      ).toEqual(lifecycleEvents)
    })
    it('rejects new commercial orders for public registrations, free discovery and alias snapshots', async () => {
      expect((await submit(sample())).status).toBe(200)
      const refs = await seedApprovedProposal()
      for (const snapshot of [
        { existingPublicCatalog: true },
        { revenueType: 'existing_registration' },
        { revenueType: 'non_revenue' },
        { revenueType: 'alias' },
        { price: { kind: 'free', amountMinor: 0 } },
      ]) {
        await local.db
          .update(schema.commercialLeads)
          .set({ offerSnapshot: { syntheticFixture: true, ...snapshot } })
          .where(eq(schema.commercialLeads.id, refs.leadId))
        const response = await api('sandbox/order', {
          idempotencyKey: randomUUID(),
          leadId: refs.leadId,
          opportunityId: refs.opportunityId,
          contractingEntityKey: 'synthetic',
          allocations: [],
        })
        expect(response.status).toBe(409)
        expect(await response.text()).toContain(
          'cannot create a commercial order',
        )
        expect(
          await local.db.select().from(schema.commercialOrders),
        ).toHaveLength(0)
      }
    })
    it('tracks approved proposal and Closed Won independently of payment and deduplicates order requests', async () => {
      const refs = await closedWonOrder()
      await local.db
        .update(schema.commercialLeads)
        .set({ contactPermission: 'Do not contact' })
        .where(eq(schema.commercialLeads.id, refs.leadId))
      expect(
        (
          await api('sandbox/order', {
            ...refs.orderInput,
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(403)
      await local.db
        .update(schema.commercialLeads)
        .set({ contactPermission: 'Service follow-up only' })
        .where(eq(schema.commercialLeads.id, refs.leadId))
      expect(
        (
          await lifecycle('link-proposal', {
            opportunityId: refs.opportunityId,
          })
        ).status,
      ).toBe(200)
      expect((await leadRows())[0].paymentStatus).toBe('unverified')
      expect(
        (await advance('Payment Collected', refs.opportunityId)).status,
      ).toBe(409)
      const repeated = await api('sandbox/order', refs.orderInput)
      expect(repeated.status).toBe(201)
      const changed = await api('sandbox/order', {
        ...refs.orderInput,
        allocations: [],
      })
      expect(changed.status).toBe(409)
      const duplicate = await api('sandbox/order', {
        ...refs.orderInput,
        idempotencyKey: randomUUID(),
      })
      expect([200, 201, 409]).toContain(duplicate.status)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(0)
      const report = await (await api('report')).json()
      expect(report.proposalLinks).toBe(1)
      expect(report.orders).toHaveLength(1)
      expect(
        report.orders[0].components.every(
          (component: { externalRevenue: boolean }) =>
            component.externalRevenue === false,
        ),
      ).toBe(true)
      expect(report.totals).toEqual([])
    })
    it('verifies signed sandbox events and records one external payment across concurrent duplicate events', async () => {
      const refs = await closedWonOrder(),
        event = paymentEvent(refs.orderId)
      expect((await webhook(event, { badSignature: true })).status).toBe(401)
      expect((await webhook(event, { stale: true })).status).toBe(401)
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(0)
      const responses = await Promise.all([
        webhook(event),
        webhook(event),
        webhook(event),
      ])
      expect(responses.map((response) => response.status)).toEqual([
        200, 200, 200,
      ])
      expect(
        (await webhook({ ...event, providerEventId: `test_${randomUUID()}` }))
          .status,
      ).toBe(200)
      expect((await webhook({ ...event, amountMinor: 50000 })).status).toBe(409)
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(1)
      const report = await (await api('report')).json()
      expect(report.totals[0]).toMatchObject({
        grossExternalReceiptsMinor: 39900,
        netExternalReceiptsMinor: 39900,
        externalPaymentCount: 1,
        recognizedExternalRevenueMinor: null,
      })
      expect(
        report.orders[0].managementAllocations.reduce(
          (sum: number, allocation: { amountMinor: number }) =>
            sum + allocation.amountMinor,
          0,
        ),
      ).toBe(39900)
      expect(JSON.stringify(report)).not.toContain('customer@example.invalid')
      expect((await leadRows())[0].paymentStatus).toBe('sandbox-confirmed')
    })
    it('prevents duplicate external orders when two inquiries link the same approved proposal revision', async () => {
      const refs = await closedWonOrder()
      expect((await submit(sample())).status).toBe(200)
      const second = (await leadRows()).find((lead) => lead.id !== refs.leadId)!
      await local.db
        .update(schema.commercialLeads)
        .set({
          offerId: 'T-PARENT-01',
          offerSnapshot: {
            registryVersion: fixture.registry.registryVersion,
            ...fixture.registry.offers[0],
          },
        })
        .where(eq(schema.commercialLeads.id, second.id))
      await linkAndQualify(second.id, refs.opportunityId)
      const [linkedSecond] = await local.db
        .select()
        .from(schema.commercialLeads)
        .where(eq(schema.commercialLeads.id, second.id))
      expect(
        (
          await api('lifecycle', {
            action: 'link-proposal',
            leadId: second.id,
            revision: linkedSecond.revision,
            idempotencyKey: randomUUID(),
            opportunityId: refs.opportunityId,
          })
        ).status,
      ).toBe(200)
      for (const stage of [
        'Qualified Lead',
        'Contacted',
        'Engaged',
        'Discovery Scheduled',
        'Proposal Submitted',
        'Negotiation',
        'Closed Won',
      ]) {
        const [current] = await local.db
          .select()
          .from(schema.commercialLeads)
          .where(eq(schema.commercialLeads.id, second.id))
        expect(
          (
            await api('stage', {
              id: second.id,
              revision: current.revision,
              stage,
              opportunityId: refs.opportunityId,
              evidence: 'Synthetic duplicate lead reconciliation',
            })
          ).status,
        ).toBe(200)
      }
      const duplicate = await api('sandbox/order', {
        ...refs.orderInput,
        idempotencyKey: randomUUID(),
        leadId: second.id,
        allocations: [],
      })
      expect(duplicate.status).toBe(409)
      const [order] = await local.db.select().from(schema.commercialOrders)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
      await expect(
        local.db.insert(schema.commercialOrders).values({
          ...order,
          id: randomUUID(),
          leadId: second.id,
          idempotencyKey: randomUUID(),
          invoiceReference: `test_invoice_${randomUUID()}`,
        }),
      ).rejects.toThrow()
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
    })
    it('reconciles partial payments, refunds, fees, costs and internal transfers without inflating external receipts', async () => {
      const refs = await closedWonOrder(),
        firstPayment = paymentEvent(refs.orderId, { amountMinor: 19900 })
      expect((await webhook(firstPayment)).status).toBe(200)
      expect((await leadRows())[0].paymentStatus).toBe('sandbox-partial')
      expect(
        (await webhook(paymentEvent(refs.orderId, { amountMinor: 20000 })))
          .status,
      ).toBe(200)
      expect(
        (await webhook(paymentEvent(refs.orderId, { amountMinor: 1 }))).status,
      ).toBe(409)
      for (const [kind, amountMinor] of [
        ['refund', 5000],
        ['fee', 1200],
        ['direct-cost', 2000],
        ['labor', 8000],
        ['internal-transfer', 10000],
      ] as const)
        expect(
          (
            await webhook(
              paymentEvent(refs.orderId, {
                kind,
                amountMinor,
                ...(kind === 'refund'
                  ? { referenceTransactionId: firstPayment.transactionId }
                  : {}),
              }),
            )
          ).status,
        ).toBe(200)
      const report = await (await api('report')).json()
      expect(report.totals[0]).toMatchObject({
        grossExternalReceiptsMinor: 39900,
        refundsMinor: 5000,
        netExternalReceiptsMinor: 34900,
        processingFeesMinor: 1200,
        directCostsMinor: 2000,
        laborCompensationMinor: 8000,
        internalTransfersMinor: 10000,
      })
      expect(
        (
          await webhook(
            paymentEvent(refs.orderId, {
              kind: 'refund',
              amountMinor: 34901,
              referenceTransactionId: firstPayment.transactionId,
            }),
          )
        ).status,
      ).toBe(409)
      expect(
        (
          await webhook(
            paymentEvent(refs.orderId, { kind: 'cancel', amountMinor: 0 }),
          )
        ).status,
      ).toBe(200)
      expect(
        (await webhook(paymentEvent(refs.orderId, { amountMinor: 5000 })))
          .status,
      ).toBe(409)
      expect((await leadRows())[0].paymentStatus).toBe('sandbox-cancelled')
    })
    it('requires paid current delivery evidence before delivery, renewal and referral stages', async () => {
      const refs = await closedWonOrder()
      const evidence = {
        orderId: refs.orderId,
        opportunityId: refs.opportunityId,
        evidence: 'https://evidence.example.invalid/synthetic-delivery',
        acceptanceEvidence:
          'https://evidence.example.invalid/accepted-completion',
      }
      expect((await lifecycle('delivery', evidence)).status).toBe(409)
      expect((await webhook(paymentEvent(refs.orderId))).status).toBe(200)
      expect(
        (await advance('Payment Collected', refs.opportunityId)).status,
      ).toBe(200)
      expect((await advance('Delivered', refs.opportunityId)).status).toBe(409)
      const [opportunity] = await local.db
        .select()
        .from(schema.records)
        .where(eq(schema.records.id, refs.opportunityId))
      await local.db
        .update(schema.records)
        .set({ data: { ...opportunity.data, stage: 'S9' } })
        .where(eq(schema.records.id, refs.opportunityId))
      await local.db.insert(schema.records).values({
        kind: 'handoff',
        title: 'SYNTHETIC accepted handoff',
        ownerId: ids.owner,
        parentId: refs.opportunityId,
        data: {
          proposalId: refs.proposalId,
          acceptedAt: new Date().toISOString(),
          acceptedBy: ids.owner,
        },
      })
      expect(
        (
          await lifecycle('delivery', {
            ...evidence,
            acceptanceEvidence: undefined,
          })
        ).status,
      ).toBe(409)
      expect((await lifecycle('delivery', evidence)).status).toBe(200)
      expect((await advance('Delivered', refs.opportunityId)).status).toBe(200)
      expect(
        (await advance('Renewal or Referral', refs.opportunityId)).status,
      ).toBe(409)
      expect((await lifecycle('renewal', evidence)).status).toBe(409)
      const consent = {
        ...evidence,
        consentEvidence: 'https://evidence.example.invalid/consent',
        opportunityEvidence: 'https://evidence.example.invalid/renewal',
      }
      expect((await lifecycle('renewal', consent)).status).toBe(200)
      expect((await lifecycle('referral', consent)).status).toBe(200)
      expect(
        (await advance('Renewal or Referral', refs.opportunityId)).status,
      ).toBe(200)
      const report = await (await api('report')).json()
      expect(report.totals[0].grossExternalReceiptsMinor).toBe(39900)
      expect(report.orders).toHaveLength(1)
    })
    it('explains missing evidence without advancing or leaking restricted records', async () => {
      for (const invalid of [
        '',
        '-'.repeat(36),
        'a'.repeat(36),
        'not-a-uuid',
      ]) {
        const denied = await api('eligibility?leadId=' + invalid)
        expect(denied.status).toBe(400)
        expect(await denied.text()).not.toMatch(
          /invalid input syntax|postgres|UUID cast/i,
        )
      }
      await submit(sample())
      const [lead] = await leadRows()
      await local.db.insert(schema.records).values({
        kind: 'opportunity',
        title: 'PRIVATE HR TITLE',
        ownerId: ids.owner,
        access: 'hr',
        data: { email: lead.email, privateNote: 'SECRET HR' },
      })
      const response = await api('eligibility?leadId=' + lead.id)
      expect(response.status).toBe(200)
      const result = await response.json()
      expect(result.canAdvance).toBe(false)
      expect(result.missing.join(' ')).toContain('Link an accessible')
      expect(JSON.stringify(result)).not.toMatch(
        /PRIVATE HR|SECRET HR|@example/,
      )
      expect((await advance('Qualified Lead')).status).toBe(409)
      expect(
        await local.db.select().from(schema.commercialEvents),
      ).toHaveLength(0)
    })
    it('requires actual contact reply and discovery proof, not a booking request or enum arrays', async () => {
      await submit(sample())
      const refs = await seedApprovedProposal()
      expect((await advance('Qualified Lead', refs.opportunityId)).status).toBe(
        200,
      )
      await local.pool.query(
        "DELETE FROM crm_records WHERE kind IN ('activity','discovery')",
      )
      const result = await (
        await api('eligibility?leadId=' + refs.leadId)
      ).json()
      expect(result.canAdvance).toBe(false)
      expect((await advance('Contacted', refs.opportunityId)).status).toBe(409)
      expect(
        (
          await lifecycle(['assign'] as unknown as string, {
            ownerId: ids.owner,
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await lifecycle('qualification-review', {
            opportunityId: refs.opportunityId,
            confirmedNeed: 'Need',
            buyerRole: 'Role',
            evidence: 'https://evidence.example.invalid/proof?token=secret',
          })
        ).status,
      ).toBe(409)
    })
    it('rejects same-email foreign opportunity stage, order and lifecycle chains and blocks relinking', async () => {
      const refs = await closedWonOrder()
      const [opportunity] = await local.db
        .select()
        .from(schema.records)
        .where(eq(schema.records.id, refs.opportunityId))
      const [foreign] = await local.db
        .insert(schema.records)
        .values({
          kind: 'opportunity',
          title: 'Other synthetic same-email opportunity',
          ownerId: ids.owner,
          data: { ...opportunity.data },
        })
        .returning()
      expect(
        (await lifecycle('link-opportunity', { opportunityId: foreign.id }))
          .status,
      ).toBe(409)
      expect(
        (await lifecycle('link-proposal', { opportunityId: foreign.id }))
          .status,
      ).toBe(409)
      expect((await advance('Payment Collected', foreign.id)).status).toBe(409)
      expect(
        (
          await api('sandbox/order', {
            ...refs.orderInput,
            idempotencyKey: randomUUID(),
            opportunityId: foreign.id,
          })
        ).status,
      ).toBe(409)
      expect(
        (
          await lifecycle('delivery', {
            orderId: refs.orderId,
            opportunityId: foreign.id,
            evidence: 'https://evidence.example.invalid/completed',
          })
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
    })
    it('reports current refund and approval holds without rewriting a historical stage', async () => {
      const refs = await closedWonOrder(),
        payment = paymentEvent(refs.orderId)
      expect((await webhook(payment)).status).toBe(200)
      expect(
        (await advance('Payment Collected', refs.opportunityId)).status,
      ).toBe(200)
      const before = (await leadRows())[0]
      expect(
        (
          await webhook(
            paymentEvent(refs.orderId, {
              kind: 'refund',
              amountMinor: 100,
              referenceTransactionId: payment.transactionId,
            }),
          )
        ).status,
      ).toBe(200)
      const result = await (
        await api('eligibility?leadId=' + refs.leadId)
      ).json()
      expect(result.currentEvidenceValid).toBe(false)
      expect(result.holds.join(' ')).toContain('refund')
      const after = (await leadRows())[0]
      expect(after.stage).toBe(before.stage)
      expect(after.revision).toBe(before.revision)
      await local.db
        .update(schema.records)
        .set({ revision: 2 })
        .where(eq(schema.records.id, refs.proposalId))
      const stale = await (
        await api('eligibility?leadId=' + refs.leadId)
      ).json()
      expect(stale.holds.join(' ')).toContain('approval')
      expect((await advance('Delivered', refs.opportunityId)).status).toBe(409)
    })
    it('holds an earlier approved proposal when the latest completed discovery no longer qualifies', async () => {
      const refs = await closedWonOrder(),
        before = (await leadRows())[0]
      await local.db.insert(schema.records).values({
        kind: 'discovery',
        title: 'Synthetic later discovery review',
        ownerId: ids.owner,
        parentId: refs.opportunityId,
        data: {
          heldAt: new Date(Date.now() - 1000).toISOString(),
          result: 'H2',
          criteria: ['Met', 'Met', 'Unclear', 'Met', 'Met'],
          facts: 'Updated synthetic facts',
          buyerStatements: 'Changed synthetic need',
        },
      })
      const report = await (
        await api('eligibility?leadId=' + refs.leadId)
      ).json()
      expect(report.currentEvidenceValid).toBe(false)
      expect(report.holds.join(' ')).toContain('S5')
      expect(
        (
          await api('sandbox/order', {
            ...refs.orderInput,
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      expect(
        (await advance('Payment Collected', refs.opportunityId)).status,
      ).toBe(409)
      const after = (await leadRows())[0]
      expect(after.stage).toBe(before.stage)
      expect(after.revision).toBe(before.revision)
    })
    it('holds new commitments after canonical withdrawal, term or registry revision changes while preserving receipts', async () => {
      const refs = await closedWonOrder(),
        parent = fixture.registry.offers[0],
        before = (await leadRows())[0]
      const publication = parent.publication as { previewApproved: boolean }
      publication.previewApproved = false
      let result = await (await api('eligibility?leadId=' + refs.leadId)).json()
      expect(result.newCommitmentHold).toContain('server-approved')
      let response = await api('sandbox/order', {
        ...refs.orderInput,
        idempotencyKey: randomUUID(),
      })
      expect(response.status).toBe(409)
      expect(await response.text()).toContain('server-approved')
      publication.previewApproved = true
      const price = parent.price as { amountMinor: number }
      price.amountMinor = 49900
      result = await (await api('eligibility?leadId=' + refs.leadId)).json()
      expect(result.newCommitmentHold).toContain('unchanged terms')
      price.amountMinor = 39900
      fixture.registry.registryVersion = 'synthetic-revised'
      response = await api('sandbox/order', {
        ...refs.orderInput,
        idempotencyKey: randomUUID(),
      })
      expect(response.status).toBe(409)
      expect((await webhook(paymentEvent(refs.orderId))).status).toBe(200)
      expect(
        (await advance('Payment Collected', refs.opportunityId)).status,
      ).toBe(200)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
      const report = await (await api('report')).json()
      expect(report.totals[0].grossExternalReceiptsMinor).toBe(39900)
      expect(before.stage).toBe('Closed Won')
      expect((await leadRows())[0].stage).toBe('Payment Collected')
    })
    it('rejects pending, invalid IDs, blank amounts and unsupported periods without reserving payment identities', async () => {
      const refs = await closedWonOrder(),
        payment = paymentEvent(refs.orderId)
      for (const bad of [
        { kind: 'pending' },
        { kind: ['payment'] },
        { orderId: '-'.repeat(36) },
        { transactionId: 'invented' },
        { amountMinor: '' },
        { amountMinor: null },
        { amountMinor: undefined },
        { amountMinor: '100' },
        { amountMinor: 0 },
        { period: '2027-13' },
        { period: '2027-01' },
        { settledAt: '2027-01-01' },
      ])
        expect((await webhook({ ...payment, ...bad })).status).toBe(400)
      expect(
        (await webhook({ ...payment, orderId: randomUUID() })).status,
      ).toBe(404)
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(0)
      expect((await webhook(payment)).status).toBe(200)
      expect(
        (await webhook({ ...payment, providerEventId: 'test_' + randomUUID() }))
          .status,
      ).toBe(200)
      expect(
        (
          await webhook({
            ...payment,
            providerEventId: 'test_' + randomUUID(),
            amountMinor: 100,
          })
        ).status,
      ).toBe(409)
      for (const period of ['2027-13', '2027-01']) {
        expect((await api('report?period=' + period)).status).toBe(400)
        expect(
          (await api('sandbox/order', { ...refs.orderInput, period })).status,
        ).toBe(400)
      }
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(1)
      expect((await (await api('report')).json()).totals[0]).toMatchObject({
        grossExternalReceiptsMinor: 39900,
        externalPaymentCount: 1,
      })
      await local.db
        .update(schema.commercialLeads)
        .set({ offerId: 'T-UNKNOWN-01' })
        .where(eq(schema.commercialLeads.id, refs.leadId))
      expect(
        (
          await api('sandbox/order', {
            ...refs.orderInput,
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialOrders),
      ).toHaveLength(1)
    })
    it('binds refunds to a settled original installment and caps concurrent partial refunds', async () => {
      const refs = await closedWonOrder(),
        first = paymentEvent(refs.orderId, { amountMinor: 19900 }),
        second = paymentEvent(refs.orderId, { amountMinor: 20000 })
      const refund = (
        amountMinor: number,
        referenceTransactionId = first.transactionId,
      ) =>
        paymentEvent(refs.orderId, {
          kind: 'refund',
          amountMinor,
          referenceTransactionId,
        })
      expect((await webhook(refund(100))).status).toBe(409)
      expect((await webhook(first)).status).toBe(200)
      expect((await webhook(second)).status).toBe(200)
      expect(
        (
          await webhook(
            paymentEvent(refs.orderId, { kind: 'refund', amountMinor: 100 }),
          )
        ).status,
      ).toBe(400)
      expect((await webhook(refund(100, 'test_missing'))).status).toBe(409)
      expect((await webhook({ ...refund(100), currency: 'EUR' })).status).toBe(
        409,
      )
      expect(
        (await webhook({ ...refund(100), transactionId: first.transactionId }))
          .status,
      ).toBe(400)
      const [order] = await local.db.select().from(schema.commercialOrders)
      const [foreign] = await local.db
        .insert(schema.commercialOrders)
        .values({
          ...order,
          id: randomUUID(),
          proposalRevision: 2,
          idempotencyKey: randomUUID(),
          invoiceReference: 'test_other_' + randomUUID(),
          contractingEntityKey: 'test_other_seller',
        })
        .returning()
      const foreignPayment = paymentEvent(foreign.id)
      expect((await webhook(foreignPayment)).status).toBe(200)
      expect(
        (await webhook(refund(100, foreignPayment.transactionId))).status,
      ).toBe(409)
      expect((await webhook(refund(5000))).status).toBe(200)
      const concurrent = await Promise.all([
        webhook(refund(10000)),
        webhook(refund(10000)),
      ])
      expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409])
      expect((await webhook(refund(4901))).status).toBe(409)
      expect((await webhook(refund(4900))).status).toBe(200)
      expect((await webhook(refund(1))).status).toBe(409)
      expect((await webhook(refund(20000, second.transactionId))).status).toBe(
        200,
      )
      expect((await webhook(refund(1, second.transactionId))).status).toBe(409)
      const rows = (
        await local.db.select().from(schema.commercialLedger)
      ).filter((r) => r.orderId === refs.orderId)
      expect(
        rows
          .filter((r) => r.kind === 'refund')
          .reduce((n, r) => n + r.amountMinor, 0),
      ).toBe(39900)
      expect(
        rows
          .filter((r) => r.kind === 'refund')
          .every((r) => typeof r.details.referenceTransactionId === 'string'),
      ).toBe(true)
    })
    it('preserves ambiguous legacy refunds and duplicate receipts while holding new refunds for reconciliation', async () => {
      const refs = await closedWonOrder(),
        payment = paymentEvent(refs.orderId)
      expect((await webhook(payment)).status).toBe(200)
      const raw = paymentEvent(refs.orderId, {
        kind: 'refund',
        amountMinor: 100,
      })
      const { mode, reference, ...legacy } = raw
      const value = { ...legacy, details: { reference, mode } }
      const payloadHash = createHash('sha256')
        .update(JSON.stringify({ ...value, providerEventId: undefined }))
        .digest('hex')
      const [before] = await local.db
        .insert(schema.commercialLedger)
        .values({ ...value, payloadHash })
        .returning()
      expect((await webhook(raw)).status).toBe(200)
      const denied = await webhook(
        paymentEvent(refs.orderId, {
          kind: 'refund',
          amountMinor: 100,
          referenceTransactionId: payment.transactionId,
        }),
      )
      expect(denied.status).toBe(409)
      expect(await denied.text()).toContain('Legacy refund allocation')
      expect(
        (await local.db.select().from(schema.commercialLedger)).find(
          (r) => r.id === before.id,
        ),
      ).toEqual(before)
      expect((await (await api('report')).json()).totals[0]).toMatchObject({
        grossExternalReceiptsMinor: 39900,
        refundsMinor: 100,
        netExternalReceiptsMinor: 39800,
      })
    })
    it('reports every confirmed split payment beyond row 204 without claiming monthly or earned cash', async () => {
      const refs = await closedWonOrder()
      for (let index = 0; index < 205; index++)
        expect(
          (await webhook(paymentEvent(refs.orderId, { amountMinor: 100 })))
            .status,
        ).toBe(200)
      expect(
        (await webhook(paymentEvent(refs.orderId, { amountMinor: 19400 })))
          .status,
      ).toBe(200)
      const report = await (await api('report')).json()
      expect(report.totals[0]).toMatchObject({
        grossExternalReceiptsMinor: 39900,
        externalPaymentCount: 206,
        recognizedExternalRevenueMinor: null,
      })
      expect(
        await local.db.select().from(schema.commercialLedger),
      ).toHaveLength(206)
    }, 120000)

    it('replays the additive migration and enforces database immutability and public access denial', async () => {
      const refs = await closedWonOrder()
      expect((await webhook(paymentEvent(refs.orderId))).status).toBe(200)
      const before = await local.db.select().from(schema.commercialLedger)
      const sql = await readFile(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          '../../netlify/database/migrations/20261212201542_commercial_lifecycle_sandbox/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(sql)
      await local.pool.query(sql)
      const revisionSql = await readFile(
        resolve(
          dirname(fileURLToPath(import.meta.url)),
          '../../netlify/database/migrations/20261212203122_commercial_order_revision_integrity/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(revisionSql)
      await local.pool.query(revisionSql)
      expect(await local.db.select().from(schema.commercialLedger)).toEqual(
        before,
      )
      for (const statement of [
        'UPDATE crm_commercial_ledger SET amount_minor=1',
        'DELETE FROM crm_commercial_ledger',
        'UPDATE crm_commercial_orders SET amount_minor=1',
        'DELETE FROM crm_commercial_lifecycle_events',
      ])
        await expect(local.pool.query(statement)).rejects.toThrow(/append-only/)
      await local.pool.query('CREATE ROLE crm_phaseii_anonymous NOLOGIN')
      const privacy = await local.pool.query<{
        table_name: string
        relrowsecurity: boolean
        can_read: boolean
      }>(
        "SELECT c.relname AS table_name,c.relrowsecurity,has_table_privilege('crm_phaseii_anonymous',c.oid,'SELECT') AS can_read FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid WHERE n.nspname='public' AND c.relname IN ('crm_commercial_followups','crm_commercial_ledger','crm_commercial_lifecycle_events','crm_commercial_orders','crm_commercial_subscriptions','crm_commercial_tokens')",
      )
      expect(privacy.rows).toHaveLength(6)
      expect(
        privacy.rows.every((row) => row.relrowsecurity && !row.can_read),
      ).toBe(true)
      const { Pool } = createRequire(import.meta.url)('pg') as {
        Pool: new (options: unknown) => LocalPgPool
      }
      const publicRole = new Pool({
        host: '127.0.0.1',
        port: local.port,
        user: 'crm_education_rehearsal',
        database: 'postgres',
        max: 1,
      })
      try {
        // Even an accidentally added table SELECT grant cannot bypass RLS.
        await local.pool.query(
          'GRANT SELECT ON crm_commercial_ledger TO crm_phaseii_anonymous',
        )
        await publicRole.query('SET ROLE crm_phaseii_anonymous')
        expect(
          (await publicRole.query('SELECT * FROM crm_commercial_ledger')).rows,
        ).toHaveLength(0)
      } finally {
        await publicRole.query('RESET ROLE')
        await publicRole.end()
      }
    })
  },
)
