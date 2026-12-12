// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  parseSandboxEvent,
  createSandboxOrder,
} from '../../netlify/functions/lib/commercial-ledger.mts'
import {
  recordFinance,
  financialSummary,
} from '../../netlify/functions/lib/commercial-finance.mts'
import { parseThirdPartyReconciliation } from '../../netlify/functions/lib/commercial-third-party-protocol.mts'
import { createCommercialReconciliationHandler } from '../../netlify/functions/commercial-reconciliation.mts'
vi.mock('../../db/index', () => ({
  database: () => {
    throw new Error('Database must not be used for invalid input')
  },
}))
const id = '20000000-0000-4000-8000-000000000001'
const payment = {
  mode: 'synthetic-sandbox',
  orderId: id,
  providerEventId: 'test_event',
  transactionId: 'test_payment',
  kind: 'payment',
  amountMinor: 100,
  currency: 'USD',
  reference: 'Synthetic fixture only',
}
it('requires typed synthetic identities and amounts and separates explicit zero from missing values', () => {
  for (const change of [
    { orderId: '-'.repeat(36) },
    { transactionId: '' },
    { kind: ['payment'] },
    { amountMinor: '' },
    { amountMinor: null },
    { amountMinor: undefined },
    { amountMinor: '100' },
    { amountMinor: -1 },
    { amountMinor: 0 },
  ])
    expect(() => parseSandboxEvent({ ...payment, ...change })).toThrow()
  expect(
    parseSandboxEvent({ ...payment, kind: 'cancel', amountMinor: 0 })
      .amountMinor,
  ).toBe(0)
  expect(() =>
    parseSandboxEvent({ ...payment, kind: 'cancel', amountMinor: '' }),
  ).toThrow()
  expect(
    parseSandboxEvent({
      ...payment,
      kind: 'refund',
      transactionId: 'test_refund',
      referenceTransactionId: 'test_payment',
    }).details.referenceTransactionId,
  ).toBe('test_payment')
  for (const change of [
    { referenceTransactionId: 'test_payment' },
    { kind: 'refund', referenceTransactionId: 'test_payment' },
    { kind: 'refund', referenceTransactionId: ['test_other'] },
  ])
    expect(() => parseSandboxEvent({ ...payment, ...change })).toThrow()
})
it('rejects unsupported period and collection fields instead of treating them as accounting filters', async () => {
  for (const fields of [
    { period: '2027-13' },
    { period: '2027-01' },
    { settledAt: '2027-01-01T00:00:00.000Z' },
  ]) {
    expect(() => parseSandboxEvent({ ...payment, ...fields })).toThrow(
      /Unexpected/,
    )
    await expect(createSandboxOrder(id, fields, undefined)).rejects.toThrow(
      /Unexpected/,
    )
    await expect(recordFinance(id, fields)).rejects.toThrow(/Unexpected/)
    expect(() => parseThirdPartyReconciliation(fields)).toThrow(/Exact/)
  }
})
it('rejects period bodies and query strings on all reconciliation reports before querying a database', async () => {
  const handler = createCommercialReconciliationHandler({
    env: (key) =>
      key === 'COMMERCIAL_RECONCILIATION_MODE' ? 'sandbox' : undefined,
    user: async () => ({ id }),
  })
  for (const route of ['finance-report', 'report', 'sponsor-report'])
    for (const period of ['2027-13', '2027-01']) {
      const result = await handler(
        new Request('http://127.0.0.1/api/commercial/reconciliation/' + route, {
          method: 'POST',
          headers: {
            origin: 'http://127.0.0.1',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ period }),
        }),
        { deploy: { context: 'dev', published: false } },
      )
      expect(result.status).toBe(400)
      expect(await result.text()).toContain('period filters are not supported')
      const queryResult = await handler(
        new Request(
          'http://127.0.0.1/api/commercial/reconciliation/' +
            route +
            '?period=' +
            period,
          {
            method: 'POST',
            headers: {
              origin: 'http://127.0.0.1',
              'content-type': 'application/json',
            },
            body: '{}',
          },
        ),
        { deploy: { context: 'dev', published: false } },
      )
      expect(queryResult.status).toBe(405)
      expect(await queryResult.text()).toContain('without query parameters')
    }
})
it('keeps missing costs invalid and returns no earned revenue or distributable cash', () => {
  const source = {
    source: 'service',
    id,
    currency: 'USD',
    gross: 100,
    refunds: 0,
    fees: 0,
    fingerprint: 'synthetic',
  }
  for (const field of ['gross', 'refunds', 'fees'])
    for (const value of ['', null, undefined])
      expect(() =>
        financialSummary(
          [{ ...source, [field]: value } as unknown as typeof source],
          [],
          [],
        ),
      ).toThrow()
  for (const amountMinor of ['', null, undefined])
    expect(() =>
      financialSummary(
        [source],
        [],
        [
          {
            kind: 'external-expense',
            amountMinor,
            currency: 'USD',
            sellerKey: 'test_seller',
          } as never,
        ],
      ),
    ).toThrow()
  expect(financialSummary([source], [], [])[0]).toMatchObject({
    grossExternalReceiptsMinor: 100,
    processorFeesMinor: 0,
    recognizedRevenueMinor: null,
    distributableOwnerCashMinor: null,
  })
})
