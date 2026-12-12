import { createHash } from 'node:crypto'
import { plainObject, requireValue, uuid } from './commercial-protocol.mts'

export type ThirdPartyReconciliation = {
  idempotencyKey: string
  mode: 'synthetic-reconciliation'
  provider: string
  account: string
  transactionId: string
  stream: 'affiliate' | 'publishing'
  kind: 'accrual' | 'statement-line' | 'payout' | 'reversal'
  amountMinor: number
  currency: string
  brand: 'HELENA' | 'DARIN' | 'TEE' | 'TEA' | 'EPDG'
  channel: string
  referenceTransactionId: string | null
  evidenceReference: string
  sourceStatementHash: string
}
const fields = [
  'idempotencyKey',
  'mode',
  'provider',
  'account',
  'transactionId',
  'stream',
  'kind',
  'amountMinor',
  'currency',
  'brand',
  'channel',
  'referenceTransactionId',
  'evidenceReference',
  'sourceStatementHash',
]
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const syntheticId = (value: unknown): value is string =>
  typeof value === 'string' && /^test_[A-Za-z0-9_-]{1,80}$/.test(value)

/** Statement observations and cash movements are separate. No provider request or SKU creation occurs here. */
export function parseThirdPartyReconciliation(
  value: unknown,
): ThirdPartyReconciliation {
  plainObject(value)
  requireValue(
    Object.keys(value).length === fields.length &&
      fields.every((key) => Object.hasOwn(value, key)),
    'Exact third-party reconciliation fields required.',
  )
  requireValue(
    uuid(value.idempotencyKey) && value.mode === 'synthetic-reconciliation',
    'Synthetic reconciliation identity required.',
  )
  requireValue(
    typeof value.provider === 'string' &&
      /^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(value.provider),
    'Canonical provider identifier required.',
  )
  requireValue(
    syntheticId(value.account) && syntheticId(value.transactionId),
    'Synthetic provider account and transaction required.',
  )
  requireValue(
    typeof value.stream === 'string' &&
      ['affiliate', 'publishing'].includes(value.stream) &&
      typeof value.kind === 'string' &&
      ['accrual', 'statement-line', 'payout', 'reversal'].includes(value.kind),
    'Known third-party income stream and event required.',
  )
  requireValue(
    Number.isSafeInteger(value.amountMinor) &&
      Number(value.amountMinor) >= 0 &&
      Number(value.amountMinor) <= 99999999,
    'Bounded minor-unit amount required.',
  )
  requireValue(
    !['payout', 'reversal'].includes(value.kind) ||
      Number(value.amountMinor) > 0,
    'Cash movements must have a positive amount.',
  )
  requireValue(
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency),
    'Uppercase currency code required.',
  )
  requireValue(
    typeof value.brand === 'string' &&
      ['HELENA', 'DARIN', 'TEE', 'TEA', 'EPDG'].includes(value.brand) &&
      typeof value.channel === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value.channel),
    'Known brand and bounded planning channel required.',
  )
  requireValue(
    value.kind === 'reversal'
      ? syntheticId(value.referenceTransactionId) &&
          value.referenceTransactionId !== value.transactionId
      : value.referenceTransactionId === null,
    'Only reversals reference a different original payout.',
  )
  requireValue(
    typeof value.sourceStatementHash === 'string' &&
      /^[a-f0-9]{64}$/.test(value.sourceStatementHash),
    'Verified statement SHA-256 required.',
  )
  requireValue(
    typeof value.evidenceReference === 'string' &&
      value.evidenceReference.length <= 1000 &&
      !/[\s<>]/.test(value.evidenceReference),
    'Bounded review evidence URL required.',
  )
  let evidence: URL
  try {
    evidence = new URL(value.evidenceReference)
  } catch {
    throw Object.assign(new Error('HTTPS evidence URL required.'), {
      status: 400,
    })
  }
  requireValue(
    evidence.protocol === 'https:' &&
      !evidence.username &&
      !evidence.password &&
      !evidence.port &&
      !evidence.search &&
      !evidence.hash,
    'Evidence URL must use HTTPS without credentials or query capabilities.',
  )
  return {
    ...value,
    provider: value.provider.toLowerCase(),
  } as ThirdPartyReconciliation
}

export function thirdPartyEconomicKey(
  value: Pick<
    ThirdPartyReconciliation,
    'provider' | 'account' | 'transactionId'
  >,
) {
  // Array encoding prevents delimiter collisions. Brand, channel, import and stream cannot create a second payout.
  return hash([
    value.provider.toLowerCase(),
    value.account,
    value.transactionId,
  ])
}

export function thirdPartySemanticHash(value: ThirdPartyReconciliation) {
  return hash([
    value.provider.toLowerCase(),
    value.account,
    value.transactionId,
    value.stream,
    value.kind,
    value.amountMinor,
    value.currency,
    value.referenceTransactionId,
  ])
}

export function summarizeThirdPartyReconciliation(
  input: ThirdPartyReconciliation[],
) {
  const unique = new Map<string, ThirdPartyReconciliation>()
  for (const value of input) {
    const row = parseThirdPartyReconciliation(value),
      key = thirdPartyEconomicKey(row),
      previous = unique.get(key)
    requireValue(
      !previous ||
        thirdPartySemanticHash(previous) === thirdPartySemanticHash(row),
      'Conflicting third-party economic identity.',
      409,
    )
    if (!previous) unique.set(key, row)
  }
  const reversals = new Map<string, number>()
  const add = (a: number, b: number) => {
    const total = a + b
    requireValue(
      Number.isSafeInteger(total),
      'Reconciliation total exceeds safe integer precision.',
      409,
    )
    return total
  }
  for (const row of unique.values())
    if (row.kind === 'reversal') {
      const originalKey = thirdPartyEconomicKey({
        ...row,
        transactionId: row.referenceTransactionId!,
      })
      const original = unique.get(originalKey)
      requireValue(
        original &&
          original.kind === 'payout' &&
          original.currency === row.currency &&
          original.stream === row.stream,
        'Reversal must reference a matching original payout.',
        409,
      )
      const total = add(reversals.get(originalKey) || 0, row.amountMinor)
      requireValue(
        total <= original.amountMinor,
        'Reversals exceed the original payout.',
        409,
      )
      reversals.set(originalKey, total)
    }
  const currencies = [
    ...new Set([...unique.values()].map((row) => row.currency)),
  ]
    .sort()
    .map((currency) => {
      const totals = {
        currency,
        accrualMinor: 0,
        statementLineMinor: 0,
        grossCashReceiptsMinor: 0,
        cashReversalsMinor: 0,
        netCashReceiptsMinor: 0,
        payoutCount: 0,
      }
      for (const row of unique.values())
        if (row.currency === currency) {
          if (row.kind === 'accrual')
            totals.accrualMinor = add(totals.accrualMinor, row.amountMinor)
          if (row.kind === 'statement-line')
            totals.statementLineMinor = add(
              totals.statementLineMinor,
              row.amountMinor,
            )
          if (row.kind === 'payout') {
            totals.grossCashReceiptsMinor = add(
              totals.grossCashReceiptsMinor,
              row.amountMinor,
            )
            totals.payoutCount++
          }
          if (row.kind === 'reversal')
            totals.cashReversalsMinor = add(
              totals.cashReversalsMinor,
              row.amountMinor,
            )
        }
      totals.netCashReceiptsMinor =
        totals.grossCashReceiptsMinor - totals.cashReversalsMinor
      return totals
    })
  return {
    mode: 'synthetic-reconciliation' as const,
    recognizedRevenueMinor: null,
    currencies,
  }
}
