import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

type Json = Record<string, unknown>
const eventTypes = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'payment_intent.succeeded',
  'charge.refunded',
])
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const offerId = /^[A-Z][A-Z0-9]{0,7}-[A-Z0-9]{1,16}-[0-9]{2,4}$/
const version = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/
const hash = /^[a-f0-9]{64}$/
const object = (value: unknown): value is Json =>
  !!value && typeof value === 'object' && !Array.isArray(value)
function check(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw Object.assign(new Error(message), { status })
}
function id(value: unknown, prefix: string) {
  check(
    typeof value === 'string' &&
      new RegExp(`^${prefix}_[A-Za-z0-9]{3,160}$`).test(value),
    'Invalid test provider reference.',
  )
  return value
}
function integer(value: unknown) {
  check(
    Number.isSafeInteger(value) && Number(value) >= 0,
    'Invalid provider amount.',
  )
  return Number(value)
}
export type ProductStripeEvent = {
  id: string
  type: string
  livemode: false
  objectId: string
  rawHash: string
}
export type VerifiedProductPayment = {
  eventId: string
  eventType: string
  rawHash: string
  orderId: string
  sessionId: string
  accountId: string
  paymentIntentId: string
  economicKey: string
  productId: string
  version: string
  kind: 'paid' | 'refund' | 'cancel'
  amountMinor: number
  grossPaidMinor: number
  currency: string
  customerHash: string
  livemode: false
}
export type ProductCheckoutOrder = {
  id: string
  productId: string
  version: string
  title: string
  amountMinor: number
  currency: string
  customerHash: string
}

/** Signed fixtures exercise the protocol locally. This function alone never proves payment. */
export function verifyProductStripeEvent(
  raw: string,
  signature: string | null,
  secret: string | undefined,
  now = Date.now(),
): ProductStripeEvent {
  check(
    typeof secret === 'string' && /^whsec_[A-Za-z0-9]{24,}$/.test(secret),
    'Test webhook verification is unavailable.',
    503,
  )
  check(
    typeof raw === 'string' &&
      Buffer.byteLength(raw) <= 65536 &&
      typeof signature === 'string' &&
      signature.length <= 2048,
    'Invalid webhook request.',
  )
  const parts = signature.split(',').map((part) => part.trim().split('='))
  const times = parts.filter((part) => part[0] === 't')
  check(
    times.length === 1 &&
      times[0].length === 2 &&
      /^\d{10,12}$/.test(times[0][1]),
    'Invalid webhook signature.',
    403,
  )
  const timestamp = Number(times[0][1])
  check(
    Number.isSafeInteger(timestamp) && Math.abs(now / 1000 - timestamp) <= 300,
    'Expired webhook signature.',
    403,
  )
  const signatures = parts.filter(
    (part) => part[0] === 'v1' && part.length === 2 && hash.test(part[1]),
  )
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${raw}`)
    .digest()
  check(
    signatures.some((part) =>
      timingSafeEqual(expected, Buffer.from(part[1], 'hex')),
    ),
    'Invalid webhook signature.',
    403,
  )
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    check(false, 'Invalid webhook JSON.')
  }
  check(
    object(parsed) && parsed.livemode === false && parsed.object === 'event',
    'Only test events are accepted.',
    403,
  )
  check(
    typeof parsed.type === 'string' && eventTypes.has(parsed.type),
    'Unsupported test event.',
  )
  check(
    object(parsed.data) && object(parsed.data.object),
    'Invalid event object.',
  )
  const objectId = parsed.type.startsWith('checkout.session.')
    ? id(parsed.data.object.id, 'cs_test')
    : parsed.type === 'charge.refunded'
      ? id(parsed.data.object.id, 'ch')
      : id(parsed.data.object.id, 'pi')
  return {
    id: id(parsed.id, 'evt'),
    type: parsed.type,
    livemode: false,
    objectId,
    rawHash: createHash('sha256').update(raw).digest('hex'),
  }
}

export function createProductStripeTestAdapter(options: {
  secretKey: string | undefined
  accountId: string | undefined
  providerCallsApproved: boolean
  fetch?: typeof fetch
  priceForProductVersion?: (
    productId: string,
    version: string,
  ) => string | undefined
  lookupSessionForOrder?: (orderId: string) => Promise<string>
}) {
  const fetcher = options.fetch ?? fetch
  function approved() {
    check(
      options.providerCallsApproved === true,
      'Stripe provider testing is blocked by the owner.',
      503,
    )
    check(
      typeof options.secretKey === 'string' &&
        /^sk_test_[A-Za-z0-9]{16,}$/.test(options.secretKey),
      'Test provider credentials are unavailable.',
      503,
    )
    check(
      typeof options.accountId === 'string' &&
        /^acct_[A-Za-z0-9]{8,}$/.test(options.accountId),
      'Test account configuration is unavailable.',
      503,
    )
  }
  async function request(
    path: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
  ) {
    approved()
    check(
      /^\/v1\/(?:account|events\/evt_[A-Za-z0-9]+|prices\/price_[A-Za-z0-9]+|checkout\/sessions(?:\/cs_test_[A-Za-z0-9]+)?|payment_intents\/pi_[A-Za-z0-9]+|charges\/ch_[A-Za-z0-9]+)$/.test(
        path,
      ),
      'Unsupported test API path.',
    )
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.secretKey}`,
    }
    if (form) headers['Content-Type'] = 'application/x-www-form-urlencoded'
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    let response: Response
    try {
      response = await fetcher('https://api.stripe.com' + path, {
        method: form ? 'POST' : 'GET',
        headers,
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
    } catch {
      throw Object.assign(new Error('Test provider request failed.'), {
        status: 502,
      })
    }
    check(
      response.ok &&
        response.status !== 204 &&
        response.headers.get('content-type')?.split(';')[0] ===
          'application/json',
      'Test provider request failed.',
      502,
    )
    const reader = response.body?.getReader()
    check(reader, 'Invalid test provider response.', 502)
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const next = await reader.read()
        if (next.done) break
        size += next.value.byteLength
        check(size <= 262144, 'Oversized test provider response.', 502)
        chunks.push(next.value)
      }
    } catch {
      await reader.cancel()
      throw Object.assign(new Error('Invalid test provider response.'), {
        status: 502,
      })
    }
    let value: unknown
    try {
      value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      check(false, 'Invalid test provider response.', 502)
    }
    check(object(value), 'Invalid test provider response.', 502)
    return value
  }
  async function account() {
    const value = await request('/v1/account')
    check(
      value.object === 'account' && value.id === options.accountId,
      'Unexpected test provider account.',
      403,
    )
    return String(value.id)
  }
  function metadata(value: unknown) {
    check(
      object(value) &&
        typeof value.order_id === 'string' &&
        uuid.test(value.order_id) &&
        typeof value.product_id === 'string' &&
        offerId.test(value.product_id) &&
        typeof value.product_version === 'string' &&
        version.test(value.product_version) &&
        typeof value.customer_hash === 'string' &&
        hash.test(value.customer_hash),
      'Invalid provider order binding.',
      403,
    )
    return {
      orderId: value.order_id,
      productId: value.product_id,
      version: value.product_version,
      customerHash: value.customer_hash,
    }
  }
  function sameBinding(
    a: ReturnType<typeof metadata>,
    b: ReturnType<typeof metadata>,
  ) {
    check(
      a.orderId === b.orderId &&
        a.productId === b.productId &&
        a.version === b.version &&
        a.customerHash === b.customerHash,
      'Provider order binding mismatch.',
      403,
    )
  }
  async function createCheckout(
    order: ProductCheckoutOrder,
    idempotencyKey: string,
    returnUrl: string,
  ) {
    approved()
    check(
      uuid.test(order.id) &&
        uuid.test(idempotencyKey) &&
        offerId.test(order.productId) &&
        version.test(order.version) &&
        hash.test(order.customerHash),
      'Invalid test order.',
    )
    check(
      Number.isSafeInteger(order.amountMinor) &&
        order.amountMinor > 0 &&
        /^[A-Z]{3}$/.test(order.currency),
      'Paid test order required.',
    )
    let destination: URL
    try {
      destination = new URL(returnUrl)
    } catch {
      check(false, 'Invalid test return URL.')
    }
    check(
      destination.protocol === 'https:' &&
        /^[a-z0-9-]+--(?:theemerson|emersonagency|emersonprofessionaldevelopment)\.netlify\.app$/.test(
          destination.hostname,
        ) &&
        !destination.port &&
        !destination.username &&
        !destination.password &&
        !destination.search &&
        !destination.hash &&
        destination.pathname === '/resource-marketplace',
      'Approved preview return URL required.',
    )
    const accountId = await account()
    const priceId = options.priceForProductVersion?.(
      order.productId,
      order.version,
    )
    check(
      typeof priceId === 'string' && /^price_[A-Za-z0-9]{3,160}$/.test(priceId),
      'An existing reviewed test Price mapping is required.',
      503,
    )
    const price = await request('/v1/prices/' + priceId)
    check(
      price.id === priceId &&
        price.object === 'price' &&
        price.livemode === false &&
        price.active === true &&
        price.type === 'one_time' &&
        price.recurring === null &&
        price.unit_amount === order.amountMinor &&
        price.currency === order.currency.toLowerCase(),
      'Test Price does not match the approved order.',
      403,
    )
    const form = new URLSearchParams({
      mode: 'payment',
      'line_items[0][price]': priceId,
      'line_items[0][quantity]': '1',
      client_reference_id: order.id,
      success_url: destination.href,
      cancel_url: destination.href,
    })
    for (const prefix of ['metadata', 'payment_intent_data[metadata]'])
      for (const [key, value] of Object.entries({
        order_id: order.id,
        product_id: order.productId,
        product_version: order.version,
        customer_hash: order.customerHash,
      }))
        form.set(`${prefix}[${key}]`, value)
    const result = await request(
      '/v1/checkout/sessions',
      form,
      `emerson-product-test:${order.id}:${idempotencyKey}`,
    )
    check(
      result.object === 'checkout.session' &&
        result.livemode === false &&
        result.mode === 'payment' &&
        result.client_reference_id === order.id &&
        result.amount_total === order.amountMinor &&
        result.currency === order.currency.toLowerCase(),
      'Invalid test checkout response.',
      502,
    )
    sameBinding(metadata(result.metadata), {
      orderId: order.id,
      productId: order.productId,
      version: order.version,
      customerHash: order.customerHash,
    })
    const sessionId = id(result.id, 'cs_test')
    let checkoutUrl: URL
    try {
      checkoutUrl = new URL(String(result.url))
    } catch {
      check(false, 'Invalid test checkout URL.', 502)
    }
    check(
      checkoutUrl.protocol === 'https:' &&
        checkoutUrl.hostname === 'checkout.stripe.com' &&
        !checkoutUrl.port &&
        !checkoutUrl.username &&
        !checkoutUrl.password &&
        !checkoutUrl.search &&
        checkoutUrl.pathname === '/c/pay/' + sessionId,
      'Invalid test checkout URL.',
      502,
    )
    return { id: sessionId, accountId, url: checkoutUrl.href }
  }
  async function retrieveEvent(
    event: ProductStripeEvent,
  ): Promise<VerifiedProductPayment> {
    approved()
    check(
      event.livemode === false &&
        eventTypes.has(event.type) &&
        hash.test(event.rawHash),
      'Invalid verified test event.',
      403,
    )
    const accountId = await account()
    const remote = await request('/v1/events/' + id(event.id, 'evt'))
    check(
      remote.id === event.id &&
        remote.object === 'event' &&
        remote.livemode === false &&
        remote.type === event.type &&
        object(remote.data) &&
        object(remote.data.object) &&
        remote.data.object.id === event.objectId &&
        (remote.account === undefined || remote.account === accountId),
      'Test event retrieval mismatch.',
      403,
    )
    let sessionId: string
    let eventIntent: string | undefined
    if (event.type.startsWith('checkout.session.'))
      sessionId = id(event.objectId, 'cs_test')
    else {
      const reference =
        event.type === 'charge.refunded'
          ? await request('/v1/charges/' + id(event.objectId, 'ch'))
          : remote.data.object
      check(
        reference.livemode === false && reference.id === event.objectId,
        'Invalid test payment reference.',
        403,
      )
      eventIntent =
        event.type === 'charge.refunded'
          ? id(reference.payment_intent, 'pi')
          : id(reference.id, 'pi')
      const intent = await request('/v1/payment_intents/' + eventIntent)
      check(
        intent.id === eventIntent &&
          intent.object === 'payment_intent' &&
          intent.livemode === false,
        'Invalid test payment intent.',
        403,
      )
      const binding = metadata(intent.metadata)
      check(
        options.lookupSessionForOrder,
        'Stored test checkout session is unavailable.',
        503,
      )
      sessionId = id(
        await options.lookupSessionForOrder(binding.orderId),
        'cs_test',
      )
    }
    const session = await request('/v1/checkout/sessions/' + sessionId)
    check(
      session.id === sessionId &&
        session.object === 'checkout.session' &&
        session.livemode === false &&
        session.mode === 'payment',
      'Invalid test checkout session.',
      403,
    )
    const binding = metadata(session.metadata)
    check(
      session.client_reference_id === binding.orderId &&
        typeof session.currency === 'string' &&
        /^[a-z]{3}$/.test(session.currency),
      'Invalid test checkout binding.',
      403,
    )
    const total = integer(session.amount_total)
    check(total > 0, 'Paid test checkout required.', 403)
    const base = {
      eventId: event.id,
      eventType: event.type,
      rawHash: event.rawHash,
      ...binding,
      sessionId,
      accountId,
      currency: session.currency.toUpperCase(),
      livemode: false as const,
    }
    // Expired/unpaid sessions cannot grant downloads, even if a browser returned successfully.
    if (
      event.type === 'checkout.session.expired' ||
      event.type === 'checkout.session.async_payment_failed'
    ) {
      check(
        session.payment_status !== 'paid' &&
          (session.status === 'expired' ||
            event.type === 'checkout.session.async_payment_failed'),
        'Cancellation conflicts with paid checkout.',
        403,
      )
      const intentId =
        session.payment_intent === null ? '' : id(session.payment_intent, 'pi')
      return {
        ...base,
        paymentIntentId: intentId,
        economicKey: `stripe-test:${accountId}:${intentId || sessionId}:cancel`,
        kind: 'cancel',
        amountMinor: 0,
        grossPaidMinor: 0,
      }
    }
    const paymentIntentId = id(session.payment_intent, 'pi')
    check(
      !eventIntent || eventIntent === paymentIntentId,
      'Test session/payment mismatch.',
      403,
    )
    const intent = await request('/v1/payment_intents/' + paymentIntentId)
    check(
      intent.id === paymentIntentId &&
        intent.object === 'payment_intent' &&
        intent.livemode === false &&
        intent.currency === session.currency &&
        integer(intent.amount) === total,
      'Test payment amount mismatch.',
      403,
    )
    sameBinding(binding, metadata(intent.metadata))
    const chargeId = id(intent.latest_charge, 'ch')
    const charge = await request('/v1/charges/' + chargeId)
    check(
      charge.id === chargeId &&
        charge.object === 'charge' &&
        charge.livemode === false &&
        charge.payment_intent === paymentIntentId &&
        charge.currency === session.currency &&
        integer(charge.amount) === total,
      'Invalid test charge binding.',
      403,
    )
    if (event.type === 'charge.refunded')
      check(event.objectId === chargeId, 'Refund charge mismatch.', 403)
    const refunded = integer(charge.amount_refunded)
    check(refunded <= total, 'Invalid test refund total.', 403)
    const paid =
      intent.status === 'succeeded' &&
      integer(intent.amount_received) === total &&
      charge.paid === true
    check(paid, 'Test payment is not confirmed.', 409)
    if (refunded > 0)
      return {
        ...base,
        paymentIntentId,
        economicKey: `stripe-test:${accountId}:${paymentIntentId}:refund:${refunded}`,
        kind: 'refund',
        amountMinor: refunded,
        grossPaidMinor: integer(intent.amount_received),
      }
    check(
      event.type !== 'charge.refunded' &&
        session.payment_status === 'paid' &&
        session.status === 'complete',
      'Checkout is not paid.',
      409,
    )
    return {
      ...base,
      paymentIntentId,
      economicKey: `stripe-test:${accountId}:${paymentIntentId}:paid`,
      kind: 'paid',
      amountMinor: total,
      grossPaidMinor: integer(intent.amount_received),
    }
  }
  return { createCheckout, retrieveEvent }
}
