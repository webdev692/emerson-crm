// @vitest-environment node
import { createHmac } from 'node:crypto'
import { expect, it } from 'vitest'
import {
  parseCapture,
  parsePreferences,
} from '../../netlify/functions/lib/commercial-protocol.mts'
import {
  verifySandboxWebhook,
  parseSandboxEvent,
  reconcileCommercialLedger,
} from '../../netlify/functions/lib/commercial-ledger.mts'
import { resolveCommercialOffer } from '../../netlify/functions/lib/commercial-offers.mts'
const base = {
  idempotencyKey: '20000000-0000-4000-8000-000000000001',
  rateKey: 'a'.repeat(64),
  kind: 'consultation',
  brand: 'TEE',
  service: 'general',
  name: 'Synthetic visitor',
  email: 'visitor@example.invalid',
  message: 'Request a synthetic consultation window.',
  contactConsent: true,
  newsletterConsent: false,
  privacyVersion: '2026-12-commercial-v1',
  attribution: {
    utm_id: 'test_2027',
    placement_id: 'profile',
    content_id: 'intro',
  },
  consultation: {
    type: 'helena',
    timeZone: 'America/New_York',
    preferredWindow: 'Next Tuesday afternoon',
  },
}
it('records a manual request with an explicit time zone without confirming a booking', () => {
  const result = parseCapture(base)
  expect(result.kind).toBe('consultation')
  expect(result.consultation.status).toBe('requested-not-booked')
  expect(result.attribution).toEqual(base.attribution)
  expect(() =>
    parseCapture({
      ...base,
      consultation: { ...base.consultation, timeZone: 'Invented/Zone' },
    }),
  ).toThrow()
  expect(() => parseCapture({ ...base, contactConsent: false })).toThrow()
})
it('validates all five brands and bounded newsletter topics', () => {
  expect(
    parsePreferences({
      brands: ['helena', 'darin', 'TEE', 'TEA', 'EPDG'],
      topics: ['general', 'partnership'],
    }),
  ).toEqual({
    brands: ['EPDG', 'TEA', 'TEE', 'darin', 'helena'],
    topics: ['general', 'partnership'],
  })
  expect(() =>
    parsePreferences({ brands: ['HR'], topics: ['general'] }),
  ).toThrow()
  expect(() =>
    parsePreferences({ brands: ['TEE'], topics: ['student-details'] }),
  ).toThrow()
})
it('keeps unknown registry identifiers closed pending source files', () => {
  expect(resolveCommercialOffer('', 'general', true)).toEqual({})
  expect(() =>
    resolveCommercialOffer('missing-offer', 'general', true),
  ).toThrow(/not available/)
})
it('verifies exact sandbox bytes and rejects forged, expired or disabled webhooks', () => {
  const secret = 'a'.repeat(43),
    now = Date.now(),
    timestamp = String(Math.floor(now / 1000)),
    raw = '{"mode":"synthetic-sandbox"}'
  const signature = `t=${timestamp},v1=${createHmac('sha256', secret)
    .update(timestamp + '.' + raw)
    .digest('hex')}`
  expect(() => verifySandboxWebhook(raw, signature, secret, now)).not.toThrow()
  expect(() =>
    verifySandboxWebhook(raw + ' ', signature, secret, now),
  ).toThrow()
  expect(() =>
    verifySandboxWebhook(raw, signature, secret, now + 301000),
  ).toThrow()
  expect(() => verifySandboxWebhook(raw, signature, undefined, now)).toThrow()
})
it('rejects live identifiers, invalid amounts and unexpected payment fields', () => {
  const event = {
    mode: 'synthetic-sandbox',
    orderId: base.idempotencyKey,
    providerEventId: 'test_event',
    transactionId: 'test_transaction',
    kind: 'payment',
    amountMinor: 39900,
    currency: 'USD',
    reference: 'Synthetic receipt',
  }
  expect(parseSandboxEvent(event).amountMinor).toBe(39900)
  for (const bad of [
    { mode: 'live' },
    { transactionId: 'pi_live123' },
    { amountMinor: -1 },
    { amountMinor: 1.2 },
    { currency: 'usd' },
    { cardNumber: '4111111111111111' },
  ])
    expect(() => parseSandboxEvent({ ...event, ...bad })).toThrow()
})
it('deduplicates external receipts and separates refunds, costs and transfers from recognition', () => {
  const payment = {
    transactionId: 'test_payment',
    kind: 'payment',
    amountMinor: 39900,
    currency: 'USD',
  }
  const report = reconcileCommercialLedger([
    payment,
    payment,
    {
      ...payment,
      transactionId: 'test_refund',
      kind: 'refund',
      amountMinor: 9900,
    },
    {
      ...payment,
      transactionId: 'test_transfer',
      kind: 'internal-transfer',
      amountMinor: 15000,
    },
    { ...payment, transactionId: 'test_fee', kind: 'fee', amountMinor: 1000 },
  ])[0]
  expect(report.grossExternalReceiptsMinor).toBe(39900)
  expect(report.netExternalReceiptsMinor).toBe(30000)
  expect(report.externalPaymentCount).toBe(1)
  expect(report.internalTransfersMinor).toBe(15000)
  expect(report.recognizedExternalRevenueMinor).toBeNull()
  expect(() =>
    reconcileCommercialLedger([payment, { ...payment, amountMinor: 40000 }]),
  ).toThrow()
})
it('keeps currencies separate instead of inventing exchange rates', () => {
  const entries = [
    {
      transactionId: 'test_usd',
      kind: 'payment',
      amountMinor: 100,
      currency: 'USD',
    },
    {
      transactionId: 'test_eur',
      kind: 'payment',
      amountMinor: 100,
      currency: 'EUR',
    },
  ]
  expect(reconcileCommercialLedger(entries)).toHaveLength(2)
})
