import { eq, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  members,
  records,
  commercialOrders,
  commercialLedger,
  commercialProductOrders,
  commercialProductEvents,
  commercialThirdPartyEntries,
  commercialFinanceEvents,
} from '../../../db/schema'
import { requireValue, uuid } from './commercial-protocol.mts'
import { productFields, productDigest } from './commercial-product-protocol.mts'
import type { CommercialTx } from './commercial-newsletter.mts'

const kinds = [
  'external-expense',
  'processor-fee',
  'internal-transfer',
  'owner-compensation',
  'other-compensation',
] as const
const minor = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 99999999
const sum = (values: number[]) => {
  const n = values.reduce((a, b) => a + b, 0)
  requireValue(
    Number.isSafeInteger(n),
    'Financial total exceeds safe bounds.',
    409,
  )
  return n
}
const key = (value: unknown): value is string =>
  typeof value === 'string' && /^test_[a-zA-Z0-9_-]{1,100}$/.test(value)
function evidence(value: unknown) {
  requireValue(
    typeof value === 'string' && value.length <= 1000,
    'Review evidence required.',
  )
  let url: URL
  try {
    url = new URL(value)
  } catch {
    requireValue(false, 'HTTPS evidence required.')
  }
  requireValue(
    url!.protocol === 'https:' &&
      !url!.username &&
      !url!.password &&
      !url!.port &&
      !url!.search &&
      !url!.hash,
    'Evidence must not contain credentials or capabilities.',
  )
  return value
}
export type FinanceSource = {
  source: string
  id: string
  currency: string
  gross: number
  refunds: number
  fees: number
  fingerprint: string
}
type Classification = {
  source: string
  sourceId: string
  sellerKey: string
  taxHeldMinor: number
  depositHeldMinor: number
  restrictedHeldMinor: number
  sourceFingerprint: string
  revision: number
}
type Movement = {
  kind: string
  amountMinor: number
  currency: string
  sellerKey: string
}
export function financialSummary(
  sources: FinanceSource[],
  classifications: Classification[],
  movements: Movement[],
) {
  const unique = new Set(sources.map((s) => s.source + ':' + s.id))
  requireValue(unique.size === sources.length, 'Duplicate source order.', 409)
  return [
    ...new Set([
      ...sources.map((s) => s.currency),
      ...movements.map((m) => m.currency),
    ]),
  ]
    .sort()
    .map((currency) => {
      const rows = sources.filter((s) => s.currency === currency),
        cash = movements.filter((m) => m.currency === currency)
      let tax = 0,
        deposit = 0,
        restricted = 0,
        unclassified = 0,
        stale = 0
      for (const row of rows) {
        requireValue(
          minor(row.gross) &&
            minor(row.refunds) &&
            minor(row.fees) &&
            row.refunds <= row.gross,
          'Invalid source financial evidence.',
          409,
        )
        const classification = classifications
          .filter((c) => c.source === row.source && c.sourceId === row.id)
          .sort((a, b) => b.revision - a.revision)[0]
        const net = row.gross - row.refunds
        if (
          !classification ||
          classification.sourceFingerprint !== row.fingerprint
        ) {
          unclassified = sum([unclassified, net])
          if (classification) stale++
          continue
        }
        requireValue(
          [
            classification.taxHeldMinor,
            classification.depositHeldMinor,
            classification.restrictedHeldMinor,
          ].every(minor),
          'Invalid classification.',
          409,
        )
        requireValue(
          sum([
            classification.taxHeldMinor,
            classification.depositHeldMinor,
            classification.restrictedHeldMinor,
          ]) <= net,
          'Holds exceed current net receipts.',
          409,
        )
        tax = sum([tax, classification.taxHeldMinor])
        deposit = sum([deposit, classification.depositHeldMinor])
        restricted = sum([restricted, classification.restrictedHeldMinor])
      }
      for (const move of cash)
        requireValue(
          minor(move.amountMinor) &&
            kinds.includes(move.kind as (typeof kinds)[number]),
          'Invalid movement.',
          409,
        )
      const total = (kind: string) =>
        sum(cash.filter((m) => m.kind === kind).map((m) => m.amountMinor))
      return {
        currency,
        grossExternalReceiptsMinor: sum(rows.map((r) => r.gross)),
        refundsMinor: sum(rows.map((r) => r.refunds)),
        netExternalReceiptsMinor: sum(rows.map((r) => r.gross - r.refunds)),
        processorFeesMinor: sum([
          ...rows.map((r) => r.fees),
          total('processor-fee'),
        ]),
        externalExpensesMinor: total('external-expense'),
        internalTransfersMinor: total('internal-transfer'),
        ownerCompensationMinor: total('owner-compensation'),
        otherCompensationMinor: total('other-compensation'),
        taxCollectionsHeldMinor: tax,
        customerDepositsHeldMinor: deposit,
        restrictedFundsHeldMinor: restricted,
        unclassifiedReceiptsMinor: unclassified,
        staleClassifications: stale,
        recognizedRevenueMinor: null,
        distributableOwnerCashMinor: null,
        componentRevenueMinor: 0,
      }
    })
}
const locked = async <T,>(
  actorId: string,
  run: (tx: CommercialTx) => Promise<T>,
) =>
  database().transaction(async (tx) => {
    await tx.execute(sql.raw('SELECT pg_advisory_xact_lock(7031926)'))
    const [actor] = await tx
      .select()
      .from(members)
      .where(eq(members.id, actorId))
    requireValue(
      actor?.active && actor.role === 'owner',
      'Current owner authority required.',
      403,
    )
    return run(tx)
  })
async function sources(tx: CommercialTx): Promise<FinanceSource[]> {
  const ledger = await tx.select().from(commercialLedger),
    events = await tx.select().from(commercialProductEvents),
    third = await tx.select().from(commercialThirdPartyEntries)
  const result: FinanceSource[] = []
  for (const order of await tx.select().from(commercialOrders)) {
    const rows = ledger.filter((e) => e.orderId === order.id),
      total = (kind: string) =>
        sum(rows.filter((r) => r.kind === kind).map((r) => r.amountMinor))
    if (total('payment'))
      result.push({
        source: 'service',
        id: order.id,
        currency: order.currency,
        gross: total('payment'),
        refunds: total('refund'),
        fees: total('fee'),
        fingerprint: productDigest(
          rows.map((r) => [r.id, r.payloadHash]).sort(),
        ),
      })
  }
  for (const order of await tx.select().from(commercialProductOrders)) {
    const rows = events.filter((e) => e.orderId === order.id),
      gross = Math.max(
        0,
        ...rows.map((r) => Number(r.details.grossPaidMinor) || 0),
      ),
      refunds = Math.max(
        0,
        ...rows.filter((r) => r.kind === 'refund').map((r) => r.amountMinor),
      )
    if (gross)
      result.push({
        source: 'product',
        id: order.id,
        currency: order.currency,
        gross,
        refunds,
        fees: 0,
        fingerprint: productDigest(
          rows
            .filter(
              (r) =>
                r.kind === 'paid' || r.kind === 'refund' || r.kind === 'cancel',
            )
            .map((r) => [r.id, r.payloadHash])
            .sort(),
        ),
      })
  }
  for (const row of third) {
    const p = row.payload
    if (p.kind !== 'payout') continue
    const reverse = third.filter(
      (r) =>
        r.payload.kind === 'reversal' &&
        r.payload.provider === p.provider &&
        r.payload.account === p.account &&
        r.payload.referenceTransactionId === p.transactionId,
    )
    result.push({
      source: 'third-party',
      id: row.id,
      currency: String(p.currency),
      gross: Number(p.amountMinor),
      refunds: sum(reverse.map((r) => Number(r.payload.amountMinor))),
      fees: 0,
      fingerprint: productDigest([
        row.semanticHash,
        ...reverse.map((r) => r.semanticHash).sort(),
      ]),
    })
  }
  return result
}
export async function recordFinance(actorId: string, input: unknown) {
  productFields(input, [
    'mode',
    'idempotencyKey',
    'kind',
    'source',
    'sourceId',
    'revision',
    'sellerKey',
    'taxHeldMinor',
    'depositHeldMinor',
    'restrictedHeldMinor',
    'provider',
    'account',
    'transactionId',
    'amountMinor',
    'currency',
    'evidence',
    'statementHash',
  ])
  requireValue(
    input.mode === 'synthetic-finance' &&
      uuid(input.idempotencyKey) &&
      key(input.sellerKey),
    'Synthetic financial identity required.',
  )
  requireValue(
    typeof input.kind === 'string' &&
      (input.kind === 'classification' ||
        kinds.includes(input.kind as (typeof kinds)[number])),
    'Invalid financial record kind.',
  )
  requireValue(
    typeof input.statementHash === 'string' &&
      /^[a-f0-9]{64}$/.test(input.statementHash),
    'Evidence hash required.',
  )
  evidence(input.evidence)
  const hash = productDigest(input)
  return locked(actorId, async (tx) => {
    const all = await tx.select().from(commercialFinanceEvents)
    const prior = all.find((row) => row.idempotencyKey === input.idempotencyKey)
    if (prior) {
      requireValue(
        prior.payloadHash === hash,
        'Financial request identity changed.',
        409,
      )
      return { ok: true, id: prior.id, duplicate: true }
    }
    let subject: string, revision: number, payload: Record<string, unknown>
    if (input.kind === 'classification') {
      requireValue(
        typeof input.source === 'string' &&
          ['service', 'product', 'third-party'].includes(input.source) &&
          uuid(input.sourceId) &&
          Number.isSafeInteger(input.revision) &&
          Number(input.revision) >= 0,
        'Source and current classification revision required.',
      )
      requireValue(
        [
          'provider',
          'account',
          'transactionId',
          'amountMinor',
          'currency',
        ].every((k) => input[k] === undefined),
        'Classification cannot add payment or expense evidence.',
      )
      requireValue(
        [
          input.taxHeldMinor,
          input.depositHeldMinor,
          input.restrictedHeldMinor,
        ].every(minor),
        'Explicit nonnegative holding amounts required.',
      )
      const current = (await sources(tx)).find(
        (s) => s.source === input.source && s.id === input.sourceId,
      )
      requireValue(current, 'Confirmed synthetic source not found.', 404)
      requireValue(
        sum([
          Number(input.taxHeldMinor),
          Number(input.depositHeldMinor),
          Number(input.restrictedHeldMinor),
        ]) <=
          current.gross - current.refunds,
        'Holds exceed confirmed net receipts.',
        409,
      )
      subject = String(input.source) + ':' + String(input.sourceId)
      revision = Number(input.revision)
      const history = all
        .filter((e) => e.subjectKey === subject)
        .sort((a, b) => b.revision - a.revision)
      requireValue(
        revision === (history[0]?.revision ?? -1) + 1,
        'Stale financial classification.',
        409,
      )
      if (history[0])
        requireValue(
          history[0].payload.sellerKey === input.sellerKey,
          'Seller reassignment requires separate reconciliation review.',
          409,
        )
      payload = {
        ...input,
        sourceFingerprint: current.fingerprint,
        currency: current.currency,
      }
    } else {
      requireValue(
        [
          'source',
          'sourceId',
          'revision',
          'taxHeldMinor',
          'depositHeldMinor',
          'restrictedHeldMinor',
        ].every((k) => input[k] === undefined),
        'Movement cannot reclassify a receipt.',
      )
      requireValue(
        key(input.provider) &&
          key(input.account) &&
          key(input.transactionId) &&
          minor(input.amountMinor) &&
          input.amountMinor > 0 &&
          typeof input.currency === 'string' &&
          /^[A-Z]{3}$/.test(input.currency),
        'Synthetic movement identity and amount required.',
      )
      subject =
        'movement:' +
        productDigest([input.provider, input.account, input.transactionId])
      revision = 0
      payload = { ...input }
      // The key is independent of brand, seller and movement kind. Changed evidence conflicts.
      const economic = all.find((e) => e.subjectKey === subject)
      requireValue(
        !economic,
        'Movement already recorded; reuse its original request identity.',
        409,
      )
      const ledger = await tx.select().from(commercialLedger)
      requireValue(
        !ledger.some((e) => e.transactionId === input.transactionId),
        'Transaction already exists in the service ledger.',
        409,
      )
      const incoming = await tx.select().from(commercialThirdPartyEntries)
      requireValue(
        !incoming.some(
          (row) =>
            row.payload.provider === input.provider &&
            row.payload.account === input.account &&
            row.payload.transactionId === input.transactionId,
        ),
        'Transaction already exists in incoming reconciliation.',
        409,
      )
    }
    const [row] = await tx
      .insert(commercialFinanceEvents)
      .values({
        subjectKey: subject,
        revision,
        kind: input.kind as string,
        idempotencyKey: input.idempotencyKey as string,
        payloadHash: hash,
        payload,
        actorId,
      })
      .returning()
    return {
      ok: true,
      id: row.id,
      duplicate: false,
      externalPaymentCreated: false,
      providerAction: false,
    }
  })
}
export async function financeReport(actorId: string) {
  return locked(actorId, async (tx) => {
    const source = await sources(tx),
      rows = await tx.select().from(commercialFinanceEvents),
      classRows = rows
        .filter((r) => r.kind === 'classification')
        .map((r) => r.payload as Classification),
      moves = rows
        .filter((r) => r.kind !== 'classification')
        .map((r) => r.payload as Movement)
    const serviceOrders = await tx.select().from(commercialOrders)
    const workflow = await tx.select().from(records)
    const legacy = await tx.select().from(commercialLedger)
    // Older cost/labor/internal entries remain distinct; no duplicate import is allowed above.
    for (const row of legacy) {
      const kind = {
        'direct-cost': 'external-expense',
        labor: 'other-compensation',
        'internal-transfer': 'internal-transfer',
      }[row.kind]
      if (kind)
        moves.push({
          kind,
          amountMinor: row.amountMinor,
          currency: row.currency,
          sellerKey: 'test_unverified_legacy',
        })
    }
    return {
      mode: 'synthetic-finance',
      providerTesting: 'blocked; no actual transactions imported',
      legalSellersVerified: false,
      recognizedRevenueMinor: null,
      distributableOwnerCashMinor: null,
      currencies: financialSummary(source, classRows, moves),
      bySeller: [
        ...new Set([
          ...classRows.map((c) => c.sellerKey),
          ...moves.map((m) => m.sellerKey),
          'test_unassigned',
        ]),
      ]
        .sort()
        .map((sellerKey) => {
          const selected = source.filter((s) => {
            const latest = classRows
              .filter((c) => c.source === s.source && c.sourceId === s.id)
              .sort((a, b) => b.revision - a.revision)[0]
            return (latest?.sellerKey || 'test_unassigned') === sellerKey
          })
          return {
            sellerKey,
            legalIdentityVerified: false,
            currencies: financialSummary(
              selected,
              classRows,
              moves.filter((m) => m.sellerKey === sellerKey),
            ),
          }
        }),
      sources: source.map((s) => ({
        source: s.source,
        id: s.id,
        currency: s.currency,
        grossMinor: s.gross,
        refundsMinor: s.refunds,
      })),
      invoiceReferences: serviceOrders.map((o) => ({
        orderId: o.id,
        proposalId: o.proposalId,
        proposalRevision: o.proposalRevision,
        invoiceReference: o.invoiceReference,
        amountMinor: o.amountMinor,
        currency: o.currency,
        invoiceIssued: false,
        allocations: o.allocations,
        allocationsAreExternalRevenue: false,
      })),
      workflowCounts: {
        proposals: workflow.filter((r) => r.kind === 'proposal').length,
        workOrders: workflow.filter((r) => r.kind === 'workorder').length,
      },
      feeCompleteness:
        'Product and third-party fees require separate reviewed evidence; zero is not proof of no fee.',
      classificationPolicy:
        'Explicit nonoverlapping net cash holdings; changed payment evidence requires a new revision. No automatic tax rates, liability release, compensation authorization or revenue recognition.',
    }
  })
}
