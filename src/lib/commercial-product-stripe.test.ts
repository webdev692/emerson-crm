import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  createProductStripeTestAdapter,
  verifyProductStripeEvent,
  type ProductStripeEvent,
} from '../../netlify/functions/lib/commercial-product-stripe.mts'

// Deliberately synthetic credentials and provider objects. All requests are intercepted
// in process; these assertions are not Stripe sandbox transactions or delivery evidence.
const secret = 'whsec_' + 's'.repeat(32)
const key = 'sk_test_' + 'k'.repeat(32)
const accountId = 'acct_SyntheticOnly123'
const orderId = '4d7af1c5-c7bc-4d0a-b30d-2046527d9810'
const customerHash = 'a'.repeat(64)
const now = 1800000000000
const metadata = {
  order_id: orderId,
  product_id: 'F-H-99',
  product_version: '1.0.0',
  customer_hash: customerHash,
}
const order = {
  id: orderId,
  productId: metadata.product_id,
  version: metadata.product_version,
  title: 'Synthetic parent package',
  amountMinor: 1900,
  currency: 'USD',
  customerHash,
}
const sessionId = 'cs_test_SyntheticSession123'
const intentId = 'pi_SyntheticIntent123'
const chargeId = 'ch_SyntheticCharge123'
const eventId = 'evt_SyntheticEvent123'
const priceId = 'price_SyntheticExisting123'
function signed(
  type = 'checkout.session.completed',
  changed: Record<string, unknown> = {},
  timestamp = now / 1000,
) {
  const objectId =
    type === 'charge.refunded'
      ? chargeId
      : type === 'payment_intent.succeeded'
        ? intentId
        : sessionId
  const raw = JSON.stringify({
    id: eventId,
    object: 'event',
    type,
    livemode: false,
    data: { object: { id: objectId } },
    ...changed,
  })
  const signature = `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`
  return { raw, signature }
}
function event(type = 'checkout.session.completed') {
  const input = signed(type)
  return verifyProductStripeEvent(input.raw, input.signature, secret, now)
}
function fixture(type = 'checkout.session.completed') {
  const proof = event(type)
  const values: Record<string, Record<string, unknown>> = {
    '/v1/account': { id: accountId, object: 'account' },
    [`/v1/events/${eventId}`]: {
      id: eventId,
      object: 'event',
      type,
      livemode: false,
      data: { object: { id: proof.objectId, livemode: false } },
    },
    [`/v1/prices/${priceId}`]: {
      id: priceId,
      object: 'price',
      livemode: false,
      active: true,
      type: 'one_time',
      recurring: null,
      unit_amount: 1900,
      currency: 'usd',
    },
    [`/v1/checkout/sessions/${sessionId}`]: {
      id: sessionId,
      object: 'checkout.session',
      livemode: false,
      mode: 'payment',
      client_reference_id: orderId,
      amount_total: 1900,
      currency: 'usd',
      metadata: { ...metadata },
      payment_status: 'paid',
      status: 'complete',
      payment_intent: intentId,
    },
    [`/v1/payment_intents/${intentId}`]: {
      id: intentId,
      object: 'payment_intent',
      livemode: false,
      status: 'succeeded',
      metadata: { ...metadata },
      amount: 1900,
      amount_received: 1900,
      currency: 'usd',
      latest_charge: chargeId,
    },
    [`/v1/charges/${chargeId}`]: {
      id: chargeId,
      object: 'charge',
      livemode: false,
      payment_intent: intentId,
      amount: 1900,
      amount_refunded: 0,
      currency: 'usd',
      paid: true,
    },
  }
  values['/v1/checkout/sessions'] = {
    ...values[`/v1/checkout/sessions/${sessionId}`],
    url: `https://checkout.stripe.com/c/pay/${sessionId}#synthetic`,
  }
  const calls: {
    path: string
    method: string
    body: URLSearchParams | null
    idempotency: string | null
  }[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    expect(url.origin).toBe('https://api.stripe.com')
    expect(url.search).toBe('')
    expect(init?.redirect).toBe('error')
    const headers = new Headers(init?.headers)
    expect(headers.get('Authorization')).toBe(`Bearer ${key}`)
    calls.push({
      path: url.pathname,
      method: init?.method || 'GET',
      body: init?.body instanceof URLSearchParams ? init.body : null,
      idempotency: headers.get('Idempotency-Key'),
    })
    const value = values[url.pathname]
    if (!value) throw new Error('Unconfigured synthetic API response')
    return Response.json(value)
  }
  const options = {
    secretKey: key,
    accountId,
    providerCallsApproved: true,
    fetch: fetcher,
    priceForProductVersion: (productId: string, version: string) =>
      productId === order.productId && version === order.version
        ? priceId
        : undefined,
    lookupSessionForOrder: async (id: string) => {
      expect(id).toBe(orderId)
      return sessionId
    },
  }
  return {
    adapter: createProductStripeTestAdapter(options),
    options,
    values,
    calls,
    proof,
  }
}

describe('local-only Stripe test protocol adapter', () => {
  it('verifies exact raw bytes, rotation signatures and strict timestamp/mode boundaries', () => {
    const input = signed()
    expect(
      verifyProductStripeEvent(input.raw, input.signature, secret, now),
    ).toMatchObject({ id: eventId, livemode: false, objectId: sessionId })
    expect(
      verifyProductStripeEvent(
        input.raw,
        input.signature + ',v1=' + '0'.repeat(64),
        secret,
        now,
      ).rawHash,
    ).toMatch(/^[a-f0-9]{64}$/)
    expect(() =>
      verifyProductStripeEvent(input.raw + ' ', input.signature, secret, now),
    ).toThrow('signature')
    for (const timestamp of [now / 1000 - 301, now / 1000 + 301]) {
      const stale = signed('checkout.session.completed', {}, timestamp)
      expect(() =>
        verifyProductStripeEvent(stale.raw, stale.signature, secret, now),
      ).toThrow('Expired')
    }
    expect(() =>
      verifyProductStripeEvent(
        input.raw,
        input.signature + ',t=1800000000',
        secret,
        now,
      ),
    ).toThrow('signature')
    const live = signed('checkout.session.completed', { livemode: true })
    expect(() =>
      verifyProductStripeEvent(live.raw, live.signature, secret, now),
    ).toThrow('Only test')
    expect(() =>
      verifyProductStripeEvent(input.raw, input.signature, undefined, now),
    ).toThrow('unavailable')
    const other = signed('customer.created')
    expect(() =>
      verifyProductStripeEvent(other.raw, other.signature, secret, now),
    ).toThrow('Unsupported')
  })
  it('owner block, missing mapping and live keys fail closed without initiating checkout', async () => {
    const f = fixture()
    for (const change of [
      { providerCallsApproved: false },
      { secretKey: 'sk_live_' + 'l'.repeat(32) },
      { accountId: undefined },
    ]) {
      await expect(
        createProductStripeTestAdapter({
          ...f.options,
          ...change,
        }).retrieveEvent(f.proof),
      ).rejects.toThrow()
    }
    expect(f.calls).toHaveLength(0)
    await expect(
      createProductStripeTestAdapter({
        ...f.options,
        priceForProductVersion: undefined,
      }).createCheckout(
        order,
        orderId,
        'https://review--theemerson.netlify.app/resource-marketplace',
      ),
    ).rejects.toThrow('mapping')
    expect(f.calls.every((call) => call.method === 'GET')).toBe(true)
  })
  it('reuses one verified existing test Price and one parent quantity with immutable metadata', async () => {
    const f = fixture()
    expect(
      await f.adapter.createCheckout(
        order,
        orderId,
        'https://review--theemerson.netlify.app/resource-marketplace',
      ),
    ).toMatchObject({ id: sessionId, accountId })
    const writes = f.calls.filter((call) => call.method === 'POST')
    expect(writes).toHaveLength(1)
    expect(writes[0].path).toBe('/v1/checkout/sessions')
    expect(writes[0].body?.get('line_items[0][price]')).toBe(priceId)
    expect(writes[0].body?.get('line_items[0][quantity]')).toBe('1')
    expect(writes[0].body?.get('payment_intent_data[metadata][order_id]')).toBe(
      orderId,
    )
    expect(writes[0].idempotency).toBe(
      `emerson-product-test:${orderId}:${orderId}`,
    )
    expect(writes[0].body?.toString()).not.toMatch(
      /price_data|customer_email|line_items%5B1%5D/,
    )
  })
  it('rejects free orders, altered prices, unsafe return URLs and foreign checkout URLs', async () => {
    const f = fixture()
    await expect(
      f.adapter.createCheckout(
        { ...order, amountMinor: 0 },
        orderId,
        'https://review--theemerson.netlify.app/resource-marketplace',
      ),
    ).rejects.toThrow('Paid')
    for (const url of [
      'https://theemerson.netlify.app/resource-marketplace',
      'https://evil.invalid/resource-marketplace',
      'https://review--theemerson.netlify.app/resource-marketplace?email=test@example.invalid',
    ])
      await expect(
        f.adapter.createCheckout(order, orderId, url),
      ).rejects.toThrow('preview')
    expect(f.calls).toHaveLength(0)
    f.values[`/v1/prices/${priceId}`].unit_amount = 1800
    await expect(
      f.adapter.createCheckout(
        order,
        orderId,
        'https://review--theemerson.netlify.app/resource-marketplace',
      ),
    ).rejects.toThrow('Price')
    expect(f.calls.every((call) => call.method === 'GET')).toBe(true)
    f.values[`/v1/prices/${priceId}`].unit_amount = 1900
    f.values['/v1/checkout/sessions'].url = 'https://evil.invalid/pay'
    await expect(
      f.adapter.createCheckout(
        order,
        orderId,
        'https://review--theemerson.netlify.app/resource-marketplace',
      ),
    ).rejects.toThrow('URL')
  })
  it('requires server-retrieved account, event, session, payment and charge confirmation', async () => {
    const f = fixture()
    const receipt = await f.adapter.retrieveEvent(f.proof)
    expect(receipt).toMatchObject({
      kind: 'paid',
      amountMinor: 1900,
      orderId,
      productId: order.productId,
      version: order.version,
      customerHash,
      accountId,
      paymentIntentId: intentId,
      sessionId,
      livemode: false,
    })
    expect(receipt.economicKey).toBe(
      `stripe-test:${accountId}:${intentId}:paid`,
    )
    expect(f.calls.map((call) => call.path)).toEqual([
      '/v1/account',
      `/v1/events/${eventId}`,
      `/v1/checkout/sessions/${sessionId}`,
      `/v1/payment_intents/${intentId}`,
      `/v1/charges/${chargeId}`,
    ])
    const second = fixture('payment_intent.succeeded')
    expect((await second.adapter.retrieveEvent(second.proof)).economicKey).toBe(
      receipt.economicKey,
    )
    const asynchronous = fixture('checkout.session.async_payment_succeeded')
    expect(
      (await asynchronous.adapter.retrieveEvent(asynchronous.proof))
        .economicKey,
    ).toBe(receipt.economicKey)
    asynchronous.values[`/v1/checkout/sessions/${sessionId}`].payment_status =
      'unpaid'
    await expect(
      asynchronous.adapter.retrieveEvent(asynchronous.proof),
    ).rejects.toThrow()
  })
  it('detects cumulative refunds even when an older paid event arrives afterward', async () => {
    for (const type of [
      'charge.refunded',
      'checkout.session.completed',
      'payment_intent.succeeded',
    ]) {
      const f = fixture(type)
      f.values[`/v1/charges/${chargeId}`].amount_refunded = 700
      const receipt = await f.adapter.retrieveEvent(f.proof)
      expect(receipt).toMatchObject({
        kind: 'refund',
        amountMinor: 700,
        grossPaidMinor: 1900,
        currency: 'USD',
        orderId,
      })
      expect(receipt.economicKey).toBe(
        `stripe-test:${accountId}:${intentId}:refund:700`,
      )
      f.values[`/v1/charges/${chargeId}`].amount_refunded = 1900
      const fullyRefunded = await f.adapter.retrieveEvent(f.proof)
      expect(fullyRefunded).toMatchObject({
        kind: 'refund',
        amountMinor: 1900,
        grossPaidMinor: 1900,
      })
      expect(fullyRefunded.economicKey).toBe(
        `stripe-test:${accountId}:${intentId}:refund:1900`,
      )
    }
  })
  it('never interprets an expired or failed unpaid checkout as payment', async () => {
    for (const type of [
      'checkout.session.expired',
      'checkout.session.async_payment_failed',
    ]) {
      const f = fixture(type)
      f.values[`/v1/checkout/sessions/${sessionId}`].payment_status = 'unpaid'
      f.values[`/v1/checkout/sessions/${sessionId}`].status = 'expired'
      f.values[`/v1/checkout/sessions/${sessionId}`].payment_intent = null
      expect(await f.adapter.retrieveEvent(f.proof)).toMatchObject({
        kind: 'cancel',
        amountMinor: 0,
        paymentIntentId: '',
      })
      f.values[`/v1/checkout/sessions/${sessionId}`].payment_status = 'paid'
      await expect(f.adapter.retrieveEvent(f.proof)).rejects.toThrow(
        'conflicts',
      )
    }
  })
  it('rejects mismatched account, event, metadata, amount, mode and unpaid states', async () => {
    const mutations: [string, string, unknown][] = [
      ['/v1/account', 'id', 'acct_WrongFixture123'],
      [`/v1/events/${eventId}`, 'type', 'charge.refunded'],
      [`/v1/events/${eventId}`, 'account', 'acct_WrongFixture123'],
      [`/v1/checkout/sessions/${sessionId}`, 'livemode', true],
      [`/v1/checkout/sessions/${sessionId}`, 'client_reference_id', 'wrong'],
      [`/v1/checkout/sessions/${sessionId}`, 'payment_status', 'unpaid'],
      [`/v1/payment_intents/${intentId}`, 'amount', 2000],
      [`/v1/payment_intents/${intentId}`, 'amount_received', 0],
      [
        `/v1/payment_intents/${intentId}`,
        'metadata',
        { ...metadata, customer_hash: 'b'.repeat(64) },
      ],
      [`/v1/charges/${chargeId}`, 'payment_intent', 'pi_WrongFixture123'],
      [`/v1/charges/${chargeId}`, 'amount_refunded', 2000],
    ]
    for (const [path, field, value] of mutations) {
      const f = fixture()
      f.values[path][field] = value
      await expect(f.adapter.retrieveEvent(f.proof)).rejects.toThrow()
    }
  })
  it('rejects malformed/oversized provider bodies and redacts network errors', async () => {
    const f = fixture()
    for (const response of [
      new Response('not json', {
        headers: { 'Content-Type': 'application/json' },
      }),
      new Response('x'.repeat(262145), {
        headers: { 'Content-Type': 'application/json' },
      }),
      Response.json({ error: 'private provider details' }, { status: 400 }),
    ]) {
      await expect(
        createProductStripeTestAdapter({
          ...f.options,
          fetch: async () => response,
        }).retrieveEvent(f.proof),
      ).rejects.toThrow(/provider/)
    }
    await expect(
      createProductStripeTestAdapter({
        ...f.options,
        fetch: async () => {
          throw new Error('private network diagnostics')
        },
      }).retrieveEvent(f.proof),
    ).rejects.toThrow('Test provider request failed.')
    await expect(
      f.adapter.retrieveEvent({
        ...f.proof,
        objectId: 'cs_test_WrongFixture123',
      } as ProductStripeEvent),
    ).rejects.toThrow('mismatch')
  })
})
