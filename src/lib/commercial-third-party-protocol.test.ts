// @vitest-environment node
import { expect, it } from 'vitest'
import {
  parseThirdPartyReconciliation,
  thirdPartyEconomicKey,
  thirdPartySemanticHash,
  summarizeThirdPartyReconciliation,
  type ThirdPartyReconciliation,
} from '../../netlify/functions/lib/commercial-third-party-protocol.mts'

const base: ThirdPartyReconciliation = {
  idempotencyKey: '20000000-0000-4000-8000-000000000001',
  mode: 'synthetic-reconciliation',
  provider: 'synthetic-publisher',
  account: 'test_account',
  transactionId: 'test_payout',
  stream: 'publishing',
  kind: 'payout',
  amountMinor: 12000,
  currency: 'USD',
  brand: 'HELENA',
  channel: 'G-PUB-99',
  referenceTransactionId: null,
  evidenceReference: 'https://synthetic.invalid/statements/test',
  sourceStatementHash: 'a'.repeat(64),
}
const entry = (patch: Partial<ThirdPartyReconciliation> = {}) => ({
  ...base,
  ...patch,
})
const reversal = (patch: Partial<ThirdPartyReconciliation> = {}) =>
  entry({
    kind: 'reversal',
    transactionId: 'test_reversal',
    referenceTransactionId: base.transactionId,
    amountMinor: 3000,
    ...patch,
  })

it('normalizes provider identity without mutating original statements or account identifiers', () => {
  const value = entry({ provider: 'Synthetic-Publisher' }),
    snapshot = structuredClone(value)
  expect(parseThirdPartyReconciliation(value).provider).toBe(
    'synthetic-publisher',
  )
  expect(value).toEqual(snapshot)
  expect(thirdPartyEconomicKey(value)).toBe(thirdPartyEconomicKey(base))
  expect(thirdPartyEconomicKey(entry({ account: 'test_another' }))).not.toBe(
    thirdPartyEconomicKey(base),
  )
})
it('rejects real accounts, implicit fields, unexpected actions and unsafe evidence references', () => {
  for (const patch of [
    { mode: 'live' },
    { stream: ['affiliate'] },
    { kind: ['payout'] },
    { brand: ['HELENA'] },
    { stream: { value: 'affiliate' } },
    { kind: { value: 'payout' } },
    { brand: { value: 'HELENA' } },
    { account: 'actual_account' },
    { transactionId: 'pi_real' },
    { idempotencyKey: 'invalid' },
    { provider: 'alias provider' },
    { sourceStatementHash: 'bad' },
    { evidenceReference: 'https://name:secret@synthetic.invalid/file' },
    { evidenceReference: 'https://synthetic.invalid/file?token=secret' },
    { evidenceReference: 'https://synthetic.invalid/file#secret' },
    { evidenceReference: 'http://synthetic.invalid/file' },
    { referenceTransactionId: 'test_other' },
    { subscription: true },
  ])
    expect(() => parseThirdPartyReconciliation({ ...base, ...patch })).toThrow()
  const missing: Partial<ThirdPartyReconciliation> = { ...base }
  delete missing.referenceTransactionId
  expect(() => parseThirdPartyReconciliation(missing)).toThrow()
})
it('validates exact minor units, currency and explicit cash movement signs', () => {
  for (const amountMinor of [
    -1,
    0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    100000000,
  ])
    expect(() =>
      parseThirdPartyReconciliation(entry({ amountMinor })),
    ).toThrow()
  expect(() =>
    parseThirdPartyReconciliation(entry({ amountMinor: 0 })),
  ).toThrow()
  expect(() =>
    parseThirdPartyReconciliation(entry({ currency: 'usd' })),
  ).toThrow()
  expect(
    parseThirdPartyReconciliation(entry({ kind: 'accrual', amountMinor: 0 }))
      .amountMinor,
  ).toBe(0)
  expect(
    parseThirdPartyReconciliation(
      entry({ kind: 'statement-line', amountMinor: 0 }),
    ).amountMinor,
  ).toBe(0)
})
it('deduplicates one external payout across brands, channels, import keys and statement receipts', () => {
  const duplicate = entry({
    brand: 'TEE',
    channel: 'G-CH-99',
    idempotencyKey: '20000000-0000-4000-8000-000000000002',
    sourceStatementHash: 'b'.repeat(64),
    evidenceReference: 'https://synthetic.invalid/other-statement',
  })
  expect(thirdPartySemanticHash(duplicate)).toBe(thirdPartySemanticHash(base))
  expect(
    summarizeThirdPartyReconciliation([base, duplicate]).currencies[0],
  ).toMatchObject({ grossCashReceiptsMinor: 12000, payoutCount: 1 })
})
it('rejects conflicting amounts, currency, event kind or stream on one economic identity', () => {
  for (const patch of [
    { amountMinor: 12001 },
    { currency: 'EUR' },
    { kind: 'statement-line' as const },
    { stream: 'affiliate' as const },
  ])
    expect(() =>
      summarizeThirdPartyReconciliation([base, entry(patch)]),
    ).toThrow('Conflicting third-party economic identity')
})
it('keeps estimated accrual and statement amounts separate from actual cash', () => {
  const result = summarizeThirdPartyReconciliation([
    entry({ kind: 'accrual', transactionId: 'test_accrual' }),
    entry({ kind: 'statement-line', transactionId: 'test_statement' }),
    base,
  ])
  expect(result.recognizedRevenueMinor).toBeNull()
  expect(result.currencies).toEqual([
    {
      currency: 'USD',
      accrualMinor: 12000,
      statementLineMinor: 12000,
      grossCashReceiptsMinor: 12000,
      cashReversalsMinor: 0,
      netCashReceiptsMinor: 12000,
      payoutCount: 1,
    },
  ])
})
it('accepts immutable partial reversals in any input order and deduplicates retries', () => {
  const first = reversal(),
    second = reversal({
      transactionId: 'test_reversal_two',
      amountMinor: 9000,
      brand: 'DARIN',
    })
  expect(
    summarizeThirdPartyReconciliation([second, first, base, first])
      .currencies[0],
  ).toMatchObject({
    grossCashReceiptsMinor: 12000,
    cashReversalsMinor: 12000,
    netCashReceiptsMinor: 0,
    payoutCount: 1,
  })
})
it('rejects over-reversal, self-reference, missing payout and cross-account/currency/stream references', () => {
  for (const row of [
    reversal({ amountMinor: 12001 }),
    reversal({ referenceTransactionId: 'test_missing' }),
    reversal({ account: 'test_other' }),
    reversal({ currency: 'EUR' }),
    reversal({ stream: 'affiliate' }),
  ])
    expect(() => summarizeThirdPartyReconciliation([base, row])).toThrow()
  expect(() =>
    summarizeThirdPartyReconciliation([
      base,
      reversal(),
      reversal({ transactionId: 'test_second', amountMinor: 10000 }),
    ]),
  ).toThrow('Reversals exceed')
  expect(() =>
    parseThirdPartyReconciliation(
      reversal({ referenceTransactionId: 'test_reversal' }),
    ),
  ).toThrow()
  expect(() =>
    summarizeThirdPartyReconciliation([
      entry({ kind: 'statement-line' }),
      reversal(),
    ]),
  ).toThrow('matching original payout')
})
it('does not mix currencies or independently identified publisher accounts', () => {
  const result = summarizeThirdPartyReconciliation([
    base,
    entry({ currency: 'EUR', transactionId: 'test_eur', amountMinor: 500 }),
    entry({ account: 'test_other', amountMinor: 200 }),
  ])
  expect(result.currencies).toEqual([
    {
      currency: 'EUR',
      accrualMinor: 0,
      statementLineMinor: 0,
      grossCashReceiptsMinor: 500,
      cashReversalsMinor: 0,
      netCashReceiptsMinor: 500,
      payoutCount: 1,
    },
    {
      currency: 'USD',
      accrualMinor: 0,
      statementLineMinor: 0,
      grossCashReceiptsMinor: 12200,
      cashReversalsMinor: 0,
      netCashReceiptsMinor: 12200,
      payoutCount: 2,
    },
  ])
})
