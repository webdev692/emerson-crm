// @vitest-environment node
// Actual HTTP/proxy/CRM/PostgreSQL. Only Identity, private bytes and Stripe HTTPS
// are synthetic injected boundaries. No operational secret or external request.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import * as schema from '../../db/schema'
import { createLocalPostgres } from '../test/local-postgres'
const fixture = vi.hoisted(() => ({
  db: null as NodePgDatabase<typeof schema> | null,
  registry: {
    schemaVersion: 1,
    registryVersion: 'synthetic-product-fixtures',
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
import { createCommercialProductHandler } from '../../netlify/functions/commercial-products.mts'
import {
  createProductCheckout,
  productSessionForOrder,
} from '../../netlify/functions/lib/commercial-product-store.mts'
import { createProductStripeTestAdapter } from '../../netlify/functions/lib/commercial-product-stripe.mts'
import {
  productHash,
  productKey,
} from '../../netlify/functions/lib/commercial-product-protocol.mts'
import type { ProductStorage } from '../../netlify/functions/lib/commercial-product-storage.mts'
const enabled = process.env.CRM_PRODUCTS_POSTGRES_TEST === '1'
const ownerId = '10000000-0000-4000-8000-000000000001',
  otherId = '10000000-0000-4000-8000-000000000002'
const token = randomBytes(32).toString('base64url'),
  capabilitySecret = randomBytes(32).toString('base64url'),
  webhookSecret = 'whsec_' + randomBytes(24).toString('hex')
const testKey = 'sk_test_' + randomBytes(24).toString('hex'),
  accountId = 'acct_SyntheticProduct123',
  priceId = 'price_SyntheticProduct123'
const crmOrigin = 'https://synthetic--emerson-crm.netlify.app',
  webOrigin = 'https://synthetic--theemerson.netlify.app'
const rootPath = '/api/commercial/products',
  publicPath = '/.netlify/functions/commercial-products'
const deployment = {
  context: 'deploy-preview',
  published: false,
  id: 'synthetic-private-products',
}
let local: Awaited<ReturnType<typeof createLocalPostgres>>,
  crmBase = '',
  webBase = '',
  clock = Date.now(),
  user: { id: string } | null = { id: ownerId }
const env: Record<string, string> = {
  COMMERCIAL_PRODUCTS_MODE: 'sandbox',
  CRM_PREVIEW_DATABASE_APPROVED: 'true',
  COMMERCIAL_INTAKE_TOKEN: token,
  COMMERCIAL_PRODUCTS_CAPABILITY_SECRET: capabilitySecret,
  COMMERCIAL_PRODUCTS_STRIPE_WEBHOOK_SECRET: webhookSecret,
}
const bytes = new Uint8Array(
  Buffer.from('%PDF-1.7\nSynthetic approved fixture only.\n%%EOF\n'),
)
const blobs = new Map<string, Uint8Array>(),
  provider = new Map<string, Record<string, unknown>>()
const storage: ProductStorage = {
  scope: deployment.id,
  get: async (key) => blobs.get(key) || null,
  put: async (key, value) => {
    if (!blobs.has(key)) blobs.set(key, Uint8Array.from(value))
  },
}
let observedAccount = accountId,
  stripeKey = testKey
let providerCalls = 0,
  forwarded = 0,
  amount = 1900
const fakeFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  expect(url.origin).toBe('https://api.stripe.com')
  expect(init?.redirect).toBe('error')
  providerCalls++
  if (url.pathname === '/v1/account')
    return Response.json({ id: observedAccount, object: 'account' })
  if (url.pathname === '/v1/prices/' + priceId)
    return Response.json({
      id: priceId,
      object: 'price',
      livemode: false,
      active: true,
      type: 'one_time',
      recurring: null,
      unit_amount: amount,
      currency: 'usd',
    })
  if (url.pathname === '/v1/checkout/sessions' && init?.method === 'POST') {
    const body = init.body as URLSearchParams
    const orderId = body.get('client_reference_id')!,
      suffix = orderId.replaceAll('-', ''),
      id = 'cs_test_' + suffix,
      pi = 'pi_' + suffix,
      ch = 'ch_' + suffix
    const metadata = {
      order_id: orderId,
      product_id: body.get('metadata[product_id]'),
      product_version: body.get('metadata[product_version]'),
      customer_hash: body.get('metadata[customer_hash]'),
    }
    const session = {
      id,
      object: 'checkout.session',
      livemode: false,
      mode: 'payment',
      client_reference_id: orderId,
      amount_total: amount,
      currency: 'usd',
      metadata,
      payment_status: 'unpaid',
      status: 'open',
      payment_intent: pi,
      url: 'https://checkout.stripe.com/c/pay/' + id,
    }
    provider.set('/v1/checkout/sessions/' + id, session)
    provider.set('/v1/payment_intents/' + pi, {
      id: pi,
      object: 'payment_intent',
      livemode: false,
      status: 'succeeded',
      metadata,
      amount,
      amount_received: amount,
      currency: 'usd',
      latest_charge: ch,
    })
    provider.set('/v1/charges/' + ch, {
      id: ch,
      object: 'charge',
      livemode: false,
      payment_intent: pi,
      amount,
      amount_refunded: 0,
      currency: 'usd',
      paid: true,
    })
    return Response.json(session)
  }
  const value = provider.get(url.pathname)
  if (!value) throw Error('No synthetic provider response')
  return Response.json(value)
}
const stripe = () =>
  createProductStripeTestAdapter({
    secretKey: stripeKey,
    accountId,
    providerCallsApproved: true,
    fetch: fakeFetch,
    priceForProductVersion: () => priceId,
    lookupSessionForOrder: productSessionForOrder,
  })
const crm = createCommercialProductHandler({
  env: (key) => env[key],
  user: async () => user,
  storage: () => storage,
  stripe,
  now: () => clock,
})
let web: (request: Request, context: unknown) => Promise<Response>
const servers: ReturnType<typeof createServer>[] = []
async function bridge(
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
  handler: (request: Request) => Promise<Response>,
) {
  try {
    const chunks: Buffer[] = []
    for await (const part of req) chunks.push(Buffer.from(part))
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers))
      if (value !== undefined)
        headers.set(key, Array.isArray(value) ? value.join(',') : value)
    const request = new Request(origin + (req.url || '/'), {
      method: req.method,
      headers,
      ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
    })
    const response = await handler(request)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch {
    res.writeHead(503)
    res.end('Synthetic bridge unavailable')
  }
}
async function server(
  origin: string,
  handler: (request: Request) => Promise<Response>,
) {
  const value = createServer(
    (req, res) => void bridge(req, res, origin, handler),
  )
  servers.push(value)
  await new Promise<void>((resolveListen) =>
    value.listen(0, '127.0.0.1', resolveListen),
  )
  const address = value.address()
  if (!address || typeof address === 'string')
    throw Error('Loopback server unavailable')
  return 'http://127.0.0.1:' + address.port
}
const nativeFetch = globalThis.fetch.bind(globalThis)
const staff = async (
  path: string,
  body: unknown,
  method = 'POST',
  extra: Record<string, string> = {},
) =>
  nativeFetch(crmBase + rootPath + '/' + path, {
    method,
    headers: {
      Origin: crmOrigin,
      'Content-Type': 'application/json',
      ...extra,
    },
    body:
      body instanceof Uint8Array
        ? Uint8Array.from(body).buffer
        : JSON.stringify(body),
  })
const publicCall = (body: unknown, extra: Record<string, string> = {}) =>
  nativeFetch(webBase + publicPath, {
    method: 'POST',
    headers: {
      Origin: webOrigin,
      'Content-Type': 'application/json',
      ...extra,
    },
    body: JSON.stringify(body),
  })
function offer(productId = 'T-PAID-01', free = false) {
  return {
    id: productId,
    ownerBrand: 'TEE',
    serviceId: 'digital-resources',
    title: 'Synthetic approved resource',
    summary: 'Fictional test fixture only.',
    scope: ['Synthetic scope'],
    exclusions: ['No live delivery'],
    turnaround: null,
    price: {
      currency: 'USD',
      kind: free ? 'free' : 'fixed',
      amountMinor: free ? 0 : 1900,
      interval: null,
      sourceText: 'Synthetic test price',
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
      fileName: 'synthetic-only.json',
      sha256: 'a'.repeat(64),
      recordId: productId,
    },
    flagship: false,
  }
}
function metadata(
  approved = true,
  productId = 'T-PAID-01',
  included: string[] = [],
) {
  return {
    sourceRegistrySha256: 'b'.repeat(64),
    sourceStatus: approved ? 'approved' : 'owner_review_draft',
    publicApproved: approved,
    downloadApproved: approved,
    liveCheckoutEnabled: false,
    internalOnly: false,
    filename: 'Synthetic_Resource.pdf',
    sha256: productHash(bytes),
    bytes: bytes.length,
    mimeType: 'application/pdf',
    includedAssetOfferIds: [],
    standaloneComponentLicenseGranted: false,
    review: {
      productId,
      version: '1.0.0',
      sha256: productHash(bytes),
      sourceRegistrySha256: 'b'.repeat(64),
      ownerApproved: approved,
      rightsApproved: approved,
      accessibilityApproved: approved,
      qualityApproved: approved,
      identityApproved: approved,
      evidence: 'https://review.example.invalid/synthetic-exact-version',
      darinApproved: included.includes('F-D-01') || productId === 'E-LIC-01',
      darinEvidence:
        included.includes('F-D-01') || productId === 'E-LIC-01'
          ? 'https://review.example.invalid/synthetic-darin'
          : null,
    },
  }
}
async function version(
  productId = 'T-PAID-01',
  options: { approved?: boolean; free?: boolean; included?: string[] } = {},
) {
  fixture.registry.offers.push(offer(productId, options.free))
  const request = {
    productId,
    version: '1.0.0',
    title: 'Synthetic approved resource',
    ownerBrand: 'TEE',
    metadata: {
      ...metadata(options.approved !== false, productId, options.included),
      includedAssetOfferIds: options.included || [],
    },
  }
  const registered = await staff('versions', request)
  expect(registered.status).toBe(200)
  const value = await registered.json()
  expect(
    (
      await staff('private-upload', bytes, 'PUT', {
        'Content-Type': 'application/octet-stream',
        'x-emerson-product-version': value.id,
      })
    ).status,
  ).toBe(200)
  if (options.approved !== false)
    expect(
      (
        await staff('release', {
          versionId: value.id,
          decision: 'approved',
          evidence: 'https://review.example.invalid/synthetic',
          idempotencyKey: randomUUID(),
        })
      ).status,
    ).toBe(200)
  return { ...value, request }
}
async function checkout(productId = 'T-PAID-01') {
  return createProductCheckout(
    ownerId,
    {
      productId,
      version: '1.0.0',
      idempotencyKey: randomUUID(),
      email: 'buyer@example.invalid',
    },
    storage,
    capabilitySecret,
    (order, key) =>
      stripe().createCheckout(order, key, webOrigin + '/resource-marketplace'),
    clock,
  )
}
async function webhook(
  orderId: string,
  kind = 'checkout.session.completed',
  eventId = 'evt_' + randomUUID().replaceAll('-', ''),
  refunded = 0,
) {
  const sessionId = await productSessionForOrder(orderId),
    session = provider.get('/v1/checkout/sessions/' + sessionId)!,
    pi = String(session.payment_intent),
    intent = provider.get('/v1/payment_intents/' + pi)!,
    charge = provider.get('/v1/charges/' + intent.latest_charge)!
  if (kind !== 'checkout.session.expired') {
    session.payment_status = 'paid'
    session.status = 'complete'
  } else {
    session.payment_status = 'unpaid'
    session.status = 'expired'
  }
  charge.amount_refunded = refunded
  const objectId =
    kind === 'charge.refunded'
      ? String(charge.id)
      : kind === 'payment_intent.succeeded'
        ? pi
        : sessionId
  const event = {
    id: eventId,
    object: 'event',
    type: kind,
    livemode: false,
    data: { object: { id: objectId, livemode: false } },
  }
  provider.set('/v1/events/' + eventId, event)
  const raw = JSON.stringify(event),
    timestamp = Math.floor(clock / 1000)
  const signature =
    't=' +
    timestamp +
    ',v1=' +
    createHmac('sha256', webhookSecret)
      .update(timestamp + '.' + raw)
      .digest('hex')
  const send = (body = raw, sig = signature) =>
    nativeFetch(crmBase + rootPath + '/stripe-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': sig },
      body,
    })
  return {
    response: await send(),
    raw,
    signature,
    eventId,
    send,
    session,
    charge,
  }
}
async function paid() {
  await version()
  const order = await checkout()
  expect((await webhook(order.orderReference)).response.status).toBe(200)
  const claim = await publicCall({ action: 'claim', token: order.token })
  expect(claim.status).toBe(200)
  return { order, download: (await claim.json()).downloads[0] }
}

describe.skipIf(!enabled)(
  'private products actual HTTP and isolated SQL',
  () => {
    beforeAll(async () => {
      local = await createLocalPostgres('products')
      fixture.db = local.db
      const module = await import(
        pathToFileURL(
          resolve('../frontend/shared/commercial-products-server.mjs'),
        ).href
      )
      web = module.createProductDownloadHandler({
        env: (key: string) =>
          key === 'COMMERCIAL_CRM_PRODUCTS_URL'
            ? crmOrigin + rootPath
            : env[key],
        now: () => clock,
        fetch: async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(String(input))
          if (
            url.origin !== crmOrigin ||
            !url.pathname.startsWith(rootPath + '/')
          )
            throw Error('Unexpected proxy destination')
          forwarded++
          return nativeFetch(crmBase + url.pathname, init)
        },
      })
      crmBase = await server(crmOrigin, (request) =>
        crm(request, { deploy: deployment }),
      )
      webBase = await server(webOrigin, (request) =>
        web(request, { deploy: deployment, ip: '192.0.2.1' }),
      )
    }, 60000)
    afterAll(async () => {
      for (const value of servers)
        await new Promise<void>((done) => value.close(() => done()))
      await local?.stop()
      fixture.db = null
    }, 60000)
    beforeEach(async () => {
      await local.pool.query(
        'TRUNCATE crm_product_download_tokens,crm_product_entitlements,crm_product_events,crm_product_sessions,crm_product_orders,crm_product_releases,crm_product_versions,crm_members CASCADE',
      )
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
      provider.clear()
      clock = Date.now()
      user = { id: ownerId }
      env.COMMERCIAL_PRODUCTS_MODE = 'sandbox'
      env.CRM_PREVIEW_DATABASE_APPROVED = 'true'
      providerCalls = 0
      forwarded = 0
      amount = 1900
      observedAccount = accountId
      stripeKey = testKey
    })
    it('keeps draft and internal assets private and requires current owner release authority', async () => {
      const draft = await version('T-DRAFT-01', { approved: false })
      expect(
        (
          await staff('release', {
            versionId: draft.id,
            decision: 'approved',
            evidence: 'https://review.example.invalid/test',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(404)
      expect(
        (
          await publicCall({
            action: 'free-download',
            productId: 'T-DRAFT-01',
            version: '1.0.0',
          })
        ).status,
      ).toBe(404)
      user = { id: otherId }
      expect(
        (await staff('versions', { ...draft.request, title: 'Other draft' }))
          .status,
      ).toBe(403)
      user = null
      expect((await staff('versions', draft.request)).status).toBe(401)
      expect(
        await local.db.select().from(schema.commercialProductOrders),
      ).toHaveLength(0)
      expect(providerCalls).toBe(0)
    })
    it('requires quality review for legacy drafts and blocks copied approval on a revised version', async () => {
      fixture.registry.offers.push(offer('T-PAID-01'))
      const request = {
        productId: 'T-PAID-01',
        version: '1.0.0',
        ownerBrand: 'TEE',
        title: 'Synthetic missing review',
        metadata: metadata(),
      }
      delete (request.metadata as schema.ProductAssetMetadata).review
      const registered = await staff('versions', request)
      expect(registered.status).toBe(200)
      const { id } = await registered.json()
      expect(
        (
          await staff('release', {
            versionId: id,
            decision: 'approved',
            evidence: 'https://review.example.invalid/synthetic',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(404)
      expect(
        (
          await staff('versions', {
            ...request,
            version: '1.0.1',
            metadata: metadata(),
          })
        ).status,
      ).toBe(409)
      expect(
        await local.db.select().from(schema.commercialProductReleases),
      ).toHaveLength(0)
      expect(providerCalls).toBe(0)
    })
    it('keeps a bundled Darin asset unavailable until his separate version-bound approval is recorded', async () => {
      fixture.registry.offers.push(offer('E-LIC-01'))
      const data = metadata(true, 'E-LIC-01')
      data.review.darinApproved = false
      data.review.darinEvidence = null
      const registered = await staff('versions', {
        productId: 'E-LIC-01',
        version: '1.0.0',
        ownerBrand: 'TEE',
        title: 'Synthetic organizational kit',
        metadata: { ...data, includedAssetOfferIds: [] },
      })
      expect(registered.status).toBe(200)
      const { id } = await registered.json()
      expect(
        (
          await staff('release', {
            versionId: id,
            decision: 'approved',
            evidence: 'https://review.example.invalid/synthetic',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(404)
      expect(
        await local.db.select().from(schema.commercialProductOrders),
      ).toHaveLength(0)
    })
    it('rejects unsupported product reporting periods instead of returning unlabeled all-time totals', async () => {
      for (const period of ['2027-13', '2027-01'])
        expect((await staff('report', { period })).status).toBe(400)
      expect((await staff('report?period=2027-01', {})).status).toBe(400)
      expect((await staff('report', {})).status).toBe(200)
    })
    it('serves an approved free resource through the actual proxy without email, purchase or newsletter', async () => {
      await version('T-FREE-01', { free: true })
      const response = await publicCall({
        action: 'free-download',
        productId: 'T-FREE-01',
        version: '1.0.0',
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('content-disposition')).toBe(
        'attachment; filename="Synthetic_Resource.pdf"',
      )
      expect(Buffer.from(await response.arrayBuffer())).toEqual(
        Buffer.from(bytes),
      )
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(
        await local.db.select().from(schema.commercialProductOrders),
      ).toHaveLength(0)
      expect(
        await local.db.select().from(schema.commercialSubscriptions),
      ).toHaveLength(0)
      expect(forwarded).toBe(1)
      expect(
        (
          await publicCall({
            action: 'free-download',
            productId: 'T-FREE-01',
            version: '1.0.0',
            email: 'buyer@example.invalid',
          })
        ).status,
      ).toBe(400)
    })
    it('requires verified provider retrieval before grants and binds opaque capabilities to order/product/version', async () => {
      await version()
      const order = await checkout()
      expect(
        (await publicCall({ action: 'claim', token: order.token })).status,
      ).toBe(409)
      const payment = await webhook(order.orderReference)
      expect(payment.response.status).toBe(200)
      const response = await publicCall({ action: 'claim', token: order.token })
      expect(response.status).toBe(200)
      const download = (await response.json()).downloads[0]
      const persisted = await local.db
        .select()
        .from(schema.commercialProductDownloadTokens)
      expect(persisted[0].hash).toBe(productHash(download.token))
      expect(persisted[0].hash).not.toBe(download.token)
      expect(
        (
          await publicCall({
            action: 'download',
            ...download,
            title: undefined,
            expiresAt: undefined,
            productId: 'T-OTHER-01',
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await publicCall({
            action: 'download',
            token: download.token,
            productId: download.productId,
            version: '2.0.0',
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await publicCall({
            action: 'download',
            token: download.token,
            productId: download.productId,
            version: download.version,
          })
        ).status,
      ).toBe(200)
      expect(providerCalls).toBeGreaterThan(4)
    })
    it('serializes concurrent redemption, caps use at three and does not reset on claim replay', async () => {
      const { order, download } = await paid()
      const input = {
        action: 'download',
        token: download.token,
        productId: download.productId,
        version: download.version,
      }
      const responses = await Promise.all(
        Array.from({ length: 6 }, () => publicCall(input)),
      )
      expect(
        responses.filter((response) => response.status === 200),
      ).toHaveLength(3)
      expect(
        responses.filter((response) => response.status === 403),
      ).toHaveLength(3)
      expect(
        (
          await local.db.select().from(schema.commercialProductDownloadTokens)
        )[0].used,
      ).toBe(3)
      expect(
        (await publicCall({ action: 'claim', token: order.token })).status,
      ).toBe(403)
    })
    it('does not consume a capability when bytes are unavailable, wrong size or wrong hash', async () => {
      const { download } = await paid()
      const [v] = await local.db
          .select()
          .from(schema.commercialProductVersions),
        key = productKey(v.id, v.metadata.sha256)
      for (const bad of [
        null,
        new Uint8Array([1]),
        Uint8Array.from(bytes, (byte) => (byte === 37 ? 38 : byte)),
      ]) {
        if (bad) blobs.set(key, bad)
        else blobs.delete(key)
        expect(
          (
            await publicCall({
              action: 'download',
              token: download.token,
              productId: download.productId,
              version: download.version,
            })
          ).status,
        ).toBe(503)
        expect(
          (
            await local.db.select().from(schema.commercialProductDownloadTokens)
          )[0].used,
        ).toBe(0)
      }
      blobs.set(key, bytes)
      expect(
        (
          await publicCall({
            action: 'download',
            token: download.token,
            productId: download.productId,
            version: download.version,
          })
        ).status,
      ).toBe(200)
    })
    it('rechecks source hold, current release revocation and capability expiry on redemption', async () => {
      const { order, download } = await paid()
      fixture.registry.offers[0].status = 'hold'
      const call = () =>
        publicCall({
          action: 'download',
          token: download.token,
          productId: download.productId,
          version: download.version,
        })
      expect((await call()).status).toBe(404)
      fixture.registry.offers[0].status = 'approved'
      const [v] = await local.db.select().from(schema.commercialProductVersions)
      expect(
        (
          await staff('release', {
            versionId: v.id,
            decision: 'revoked',
            evidence: 'https://review.example.invalid/withdrawn',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(200)
      expect((await call()).status).toBe(404)
      expect(
        (
          await local.db.select().from(schema.commercialProductDownloadTokens)
        )[0].used,
      ).toBe(0)
      clock += 61 * 60 * 1000
      expect(
        (await publicCall({ action: 'claim', token: order.token })).status,
      ).toBe(403)
    })
    it('deduplicates signed events and rejects a changed body under the same provider event ID', async () => {
      await version()
      const order = await checkout()
      const event = await webhook(order.orderReference)
      expect(event.response.status).toBe(200)
      expect((await event.send()).status).toBe(200)
      const changed = JSON.parse(event.raw)
      changed.created = 42
      const raw = JSON.stringify(changed),
        t = Math.floor(clock / 1000),
        sig =
          't=' +
          t +
          ',v1=' +
          createHmac('sha256', webhookSecret)
            .update(t + '.' + raw)
            .digest('hex')
      expect((await event.send(raw, sig)).status).toBe(409)
      expect(
        await local.db.select().from(schema.commercialProductEntitlements),
      ).toHaveLength(1)
      expect(
        (await staff('report', {}).then((response) => response.json()))
          .currencies[0].externalParentPaymentCount,
      ).toBe(1)
    })
    it('observes later refund state on the same signed event replay and revokes existing downloads', async () => {
      await version()
      const order = await checkout()
      const event = await webhook(order.orderReference)
      expect(event.response.status).toBe(200)
      const claim = await publicCall({ action: 'claim', token: order.token })
      const download = (await claim.json()).downloads[0]
      event.charge.amount_refunded = 700
      expect((await event.send()).status).toBe(200)
      expect(
        (
          await publicCall({
            action: 'download',
            token: download.token,
            productId: download.productId,
            version: download.version,
          })
        ).status,
      ).toBe(403)
      const rows = await local.db.select().from(schema.commercialProductEvents),
        refund = rows.find((row) => row.kind === 'refund')!
      expect(refund.providerEventId).toBeNull()
      expect(refund.details.sourceProviderEventId).toBe(event.eventId)
      const report = await staff('report', {}).then((response) =>
        response.json(),
      )
      expect(report.currencies[0].grossTestReceiptsMinor).toBe(1900)
      expect(report.currencies[0].cumulativeTestRefundsMinor).toBe(700)
    })
    it('records cumulative refund-first gross evidence without late fulfillment or double revenue', async () => {
      await version()
      const order = await checkout()
      expect(
        (await webhook(order.orderReference, 'charge.refunded', undefined, 700))
          .response.status,
      ).toBe(200)
      expect(
        (
          await webhook(
            order.orderReference,
            'charge.refunded',
            undefined,
            1900,
          )
        ).response.status,
      ).toBe(200)
      expect(
        (
          await webhook(
            order.orderReference,
            'checkout.session.completed',
            undefined,
            1900,
          )
        ).response.status,
      ).toBe(200)
      expect(
        await local.db.select().from(schema.commercialProductEntitlements),
      ).toHaveLength(0)
      expect(
        (await publicCall({ action: 'claim', token: order.token })).status,
      ).toBe(403)
      const report = await staff('report', {}).then((response) =>
        response.json(),
      )
      expect(report.currencies[0]).toMatchObject({
        grossTestReceiptsMinor: 1900,
        cumulativeTestRefundsMinor: 1900,
        externalParentPaymentCount: 1,
      })
      expect(report.liveFinancialTotalsIncluded).toBe(false)
    })
    it('retains paid evidence when release is withdrawn but never grants on later replay/reapproval', async () => {
      const v = await version()
      const order = await checkout()
      await staff('release', {
        versionId: v.id,
        decision: 'revoked',
        evidence: 'https://review.example.invalid/withdrawn',
        idempotencyKey: randomUUID(),
      })
      const event = await webhook(order.orderReference)
      expect(event.response.status).toBe(200)
      expect(
        await local.db.select().from(schema.commercialProductEntitlements),
      ).toHaveLength(0)
      const [receipt] = await local.db
        .select()
        .from(schema.commercialProductEvents)
      expect(receipt.kind).toBe('paid')
      expect(receipt.details.withholdingReason).toBe('release-unavailable')
      await staff('release', {
        versionId: v.id,
        decision: 'approved',
        evidence: 'https://review.example.invalid/reapproved',
        idempotencyKey: randomUUID(),
      })
      expect((await event.send()).status).toBe(200)
      expect(
        await local.db.select().from(schema.commercialProductEntitlements),
      ).toHaveLength(0)
    })
    it('grants one parent package with included asset references and no standalone component license', async () => {
      await version('T-BUNDLE-01', { included: ['T-PART-01', 'T-PART-02'] })
      const order = await checkout('T-BUNDLE-01')
      expect((await webhook(order.orderReference)).response.status).toBe(200)
      const [grant] = await local.db
        .select()
        .from(schema.commercialProductEntitlements)
      expect(grant.scope).toBe('parent-package-only')
      expect(grant.includedAssetOfferIds).toEqual(['T-PART-01', 'T-PART-02'])
      const response = await publicCall({ action: 'claim', token: order.token })
      const downloads = (await response.json()).downloads
      expect(downloads).toHaveLength(1)
      expect(downloads[0].productId).toBe('T-BUNDLE-01')
      const report = await staff('report', {}).then((response) =>
        response.json(),
      )
      expect(report.componentExternalRevenueMinor).toBe(0)
    })
    it('keeps mode, preview approval, server bearer and same-origin boundaries closed', async () => {
      env.COMMERCIAL_PRODUCTS_MODE = 'off'
      expect(
        (
          await publicCall({
            action: 'free-download',
            productId: 'T-FREE-01',
            version: '1.0.0',
          })
        ).status,
      ).toBe(503)
      env.COMMERCIAL_PRODUCTS_MODE = 'sandbox'
      delete env.CRM_PREVIEW_DATABASE_APPROVED
      expect((await staff('report', {})).status).toBe(503)
      env.CRM_PREVIEW_DATABASE_APPROVED = 'true'
      expect(
        (
          await nativeFetch(crmBase + rootPath + '/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: 'a'.repeat(43) }),
          })
        ).status,
      ).toBe(401)
      expect(
        (
          await publicCall(
            { action: 'claim', token: 'a'.repeat(43) },
            { Origin: 'https://attacker.invalid' },
          )
        ).status,
      ).toBe(403)
      const response = await crm(
        new Request(crmOrigin + rootPath + '/report', {
          method: 'POST',
          headers: { Origin: crmOrigin, 'Content-Type': 'application/json' },
          body: '{}',
        }),
        {
          deploy: { context: 'production', published: true, id: 'production' },
        },
      )
      expect(response.status).toBe(503)
    })
    it('expires download capabilities without extending them through claim replay', async () => {
      const { order, download } = await paid()
      const forged =
        (download.token[0] === 'a' ? 'b' : 'a') + download.token.slice(1)
      expect(
        (
          await publicCall({
            action: 'download',
            token: forged,
            productId: download.productId,
            version: download.version,
          })
        ).status,
      ).toBe(403)
      clock += 16 * 60 * 1000
      expect(
        (
          await publicCall({
            action: 'download',
            token: download.token,
            productId: download.productId,
            version: download.version,
          })
        ).status,
      ).toBe(403)
      expect(
        (await publicCall({ action: 'claim', token: order.token })).status,
      ).toBe(403)
      expect(
        (
          await local.db.select().from(schema.commercialProductDownloadTokens)
        )[0].used,
      ).toBe(0)
    })
    it('never charges approved free resources, original class references or canonical aliases', async () => {
      await version('T-FREE-01', { free: true })
      await expect(checkout('T-FREE-01')).rejects.toMatchObject({ status: 409 })
      await version('T-PAID-01')
      const source = fixture.registry.offers.find(
        (item) => item.id === 'T-PAID-01',
      )!
      source.existingPublicCatalog = true
      source.revenueType = 'existing_registration'
      await expect(checkout('T-PAID-01')).rejects.toMatchObject({ status: 404 })
      delete source.existingPublicCatalog
      delete source.revenueType
      await version('T-ALIAS-01')
      fixture.registry.offers.find(
        (item) => item.id === 'T-ALIAS-01',
      )!.canonicalOfferId = 'T-PAID-01'
      await expect(checkout('T-ALIAS-01')).rejects.toMatchObject({
        status: 404,
      })
      expect(providerCalls).toBe(0)
      expect(
        await local.db.select().from(schema.commercialProductOrders),
      ).toHaveLength(0)
    })
    it('rejects live-key, account and provider amount/currency mismatches before recording payment', async () => {
      await version()
      const order = await checkout(),
        sessionId = await productSessionForOrder(order.orderReference)
      const session = provider.get('/v1/checkout/sessions/' + sessionId)!,
        intent = provider.get('/v1/payment_intents/' + session.payment_intent)!
      observedAccount = 'acct_WrongAccount123'
      expect((await webhook(order.orderReference)).response.status).toBe(403)
      observedAccount = accountId
      stripeKey = 'sk_live_' + 'x'.repeat(32)
      expect((await webhook(order.orderReference)).response.status).toBe(503)
      stripeKey = testKey
      intent.amount = 2000
      expect((await webhook(order.orderReference)).response.status).toBe(403)
      intent.amount = 1900
      intent.currency = 'eur'
      expect((await webhook(order.orderReference)).response.status).toBe(403)
      intent.currency = 'usd'
      expect(
        await local.db.select().from(schema.commercialProductEntitlements),
      ).toHaveLength(0)
      expect(
        await local.db.select().from(schema.commercialProductEvents),
      ).toHaveLength(0)
      const valid = await webhook(order.orderReference)
      expect(valid.response.status).toBe(200)
      const blocked = createCommercialProductHandler({
        env: (key) => env[key],
        user: async () => user,
        storage: () => storage,
        now: () => clock,
      })
      const response = await blocked(
        new Request(crmOrigin + rootPath + '/stripe-webhook', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'stripe-signature': valid.signature,
          },
          body: valid.raw,
        }),
        { deploy: deployment },
      )
      expect(response.status).toBe(503)
    })
    it('validates metadata, repeats identical version registration and keeps reviewed versions immutable', async () => {
      const value = await version()
      expect((await staff('versions', value.request)).status).toBe(200)
      expect(
        (await staff('versions', { ...value.request, title: 'Changed title' }))
          .status,
      ).toBe(409)
      expect(
        (
          await staff('versions', {
            ...value.request,
            productId: 'T-WRONG-01',
            metadata: { ...value.request.metadata, filename: 'wrong.exe' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await staff('versions', {
            ...value.request,
            productId: 'T-WRONG-01',
            metadata: { ...value.request.metadata, filename: '../private.pdf' },
          })
        ).status,
      ).toBe(400)
      expect(
        (
          await staff('versions', {
            ...value.request,
            productId: 'T-WRONG-01',
            metadata: { ...value.request.metadata, liveCheckoutEnabled: true },
          })
        ).status,
      ).toBe(400)
      await local.pool.query(
        'UPDATE crm_members SET active=false WHERE id=$1',
        [ownerId],
      )
      expect(
        (
          await staff('release', {
            versionId: value.id,
            decision: 'revoked',
            evidence: 'https://review.example.invalid/no-authority',
            idempotencyKey: randomUUID(),
          })
        ).status,
      ).toBe(403)
    })
    it('replays additive migration safely and keeps evidence append-only with no PUBLIC table grants', async () => {
      const v = await version()
      const sql = await readFile(
        resolve(
          'netlify/database/migrations/20261212211706_private_product_entitlements/migration.sql',
        ),
        'utf8',
      )
      await local.pool.query(sql)
      await local.pool.query(sql)
      await expect(
        local.pool.query(
          'UPDATE crm_product_versions SET title=$1 WHERE id=$2',
          ['tampered', v.id],
        ),
      ).rejects.toThrow(/append-only/)
      const grants = await local.pool.query(
        "SELECT * FROM information_schema.role_table_grants WHERE grantee='PUBLIC' AND table_name LIKE 'crm_product_%'",
      )
      expect(grants.rows).toHaveLength(0)
      const rls = await local.pool.query<{ relrowsecurity: boolean }>(
        "SELECT relrowsecurity FROM pg_class WHERE relname LIKE 'crm_product_%' AND relkind='r'",
      )
      expect(rls.rows).toHaveLength(8) // Includes the additive Batch G license event table.
      expect(rls.rows.every((row) => row.relrowsecurity)).toBe(true)
    })
  },
)
