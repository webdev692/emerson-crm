import {
  linkedCommercialOpportunity,
  loadCommercialEvidence,
  requireCommercialEvidence,
} from './commercial-evidence.mts'
import { requireCommercialOrderOffer } from './commercial-offers.mts'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  commercialLeads,
  commercialOrders,
  commercialLedger,
  members,
  records,
} from '../../../db/schema'
import {
  canWriteCommercial,
  institutionalSchedulingPaused,
} from '../../../src/lib/commercial'
import { verifyCommercialMilestone } from './commercial-milestone.mts'
import {
  cleanText,
  plainObject,
  requireValue,
  uuid,
} from './commercial-protocol.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
export const ledgerKinds = [
  'payment',
  'refund',
  'cancel',
  'fee',
  'direct-cost',
  'labor',
  'internal-transfer',
] as const
export type LedgerEntry = {
  kind: string
  amountMinor: number
  currency: string
  orderId: string
  transactionId: string
  providerEventId: string
  details: Record<string, unknown>
}
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function reconcileCommercialLedger(
  entries: Pick<
    LedgerEntry,
    'kind' | 'amountMinor' | 'currency' | 'transactionId'
  >[],
) {
  const unique = new Map<string, (typeof entries)[number]>()
  for (const row of entries) {
    const prior = unique.get(row.transactionId)
    requireValue(
      !prior || digest(prior) === digest(row),
      'Conflicting transaction identity.',
      409,
    )
    unique.set(row.transactionId, row)
  }
  const currencies = [...new Set([...unique.values()].map((x) => x.currency))]
  return currencies.map((currency) => {
    const rows = [...unique.values()].filter((x) => x.currency === currency)
    const sum = (kind: string) =>
      rows.filter((x) => x.kind === kind).reduce((n, x) => n + x.amountMinor, 0)
    return {
      currency,
      grossExternalReceiptsMinor: sum('payment'),
      refundsMinor: sum('refund'),
      netExternalReceiptsMinor: sum('payment') - sum('refund'),
      processingFeesMinor: sum('fee'),
      directCostsMinor: sum('direct-cost'),
      laborCompensationMinor: sum('labor'),
      internalTransfersMinor: sum('internal-transfer'),
      recognizedExternalRevenueMinor: null,
      recognitionStatus: 'No approved recognition policy configured',
      externalPaymentCount: rows.filter((x) => x.kind === 'payment').length,
    }
  })
}
export function parseSandboxEvent(value: unknown): LedgerEntry {
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) =>
      [
        'mode',
        'orderId',
        'providerEventId',
        'transactionId',
        'kind',
        'amountMinor',
        'currency',
        'reference',
        'referenceTransactionId',
      ].includes(k),
    ),
    'Unexpected sandbox event field.',
  )
  requireValue(
    value.mode === 'synthetic-sandbox' && uuid(value.orderId),
    'Synthetic sandbox order required.',
  )
  requireValue(
    ledgerKinds.includes(value.kind as (typeof ledgerKinds)[number]),
    'Unknown ledger event.',
  )
  for (const key of ['providerEventId', 'transactionId'])
    requireValue(
      typeof value[key] === 'string' &&
        /^test_[A-Za-z0-9_-]{1,80}$/.test(value[key] as string),
      'Synthetic transaction identity required.',
    )
  requireValue(
    value.referenceTransactionId === undefined ||
      (value.kind === 'refund' &&
        typeof value.referenceTransactionId === 'string' &&
        /^test_[A-Za-z0-9_-]{1,80}$/.test(value.referenceTransactionId) &&
        value.referenceTransactionId !== value.transactionId),
    'Only refunds may reference a different synthetic original payment.',
  )
  requireValue(
    Number.isSafeInteger(value.amountMinor) &&
      Number(value.amountMinor) >= 0 &&
      Number(value.amountMinor) <= 99999999,
    'Invalid minor-unit amount.',
  )
  requireValue(
    value.kind === 'cancel'
      ? value.amountMinor === 0
      : Number(value.amountMinor) > 0,
    'Invalid amount for this event.',
  )
  requireValue(
    typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency),
    'Invalid currency.',
  )
  return {
    orderId: value.orderId as string,
    providerEventId: value.providerEventId as string,
    transactionId: value.transactionId as string,
    kind: String(value.kind),
    amountMinor: Number(value.amountMinor),
    currency: value.currency,
    details: {
      reference: cleanText(value.reference, 160, true),
      mode: 'synthetic-sandbox',
      ...(value.referenceTransactionId === undefined
        ? {}
        : { referenceTransactionId: value.referenceTransactionId }),
    },
  }
}
export function verifySandboxWebhook(
  raw: string,
  header: string | null,
  secret: string | undefined,
  now = Date.now(),
) {
  requireValue(
    secret && /^[A-Za-z0-9_-]{43,128}$/.test(secret),
    'Sandbox webhook is disabled.',
    503,
  )
  const parsed = /^t=(\d{10}),v1=([a-f0-9]{64})$/.exec(header || '')
  requireValue(
    parsed && Math.abs(now / 1000 - Number(parsed[1])) <= 300,
    'Invalid sandbox signature.',
    401,
  )
  const expected = createHmac('sha256', secret)
    .update(`${parsed[1]}.${raw}`)
    .digest('hex')
  requireValue(
    timingSafeEqual(Buffer.from(expected), Buffer.from(parsed[2])),
    'Invalid sandbox signature.',
    401,
  )
}
export async function createSandboxOrder(
  memberId: string,
  value: unknown,
  entityConfig: string | undefined,
) {
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) =>
      [
        'idempotencyKey',
        'leadId',
        'opportunityId',
        'contractingEntityKey',
        'allocations',
      ].includes(k),
    ),
    'Unexpected order field.',
  )
  requireValue(
    uuid(value.idempotencyKey) &&
      uuid(value.leadId) &&
      uuid(value.opportunityId),
    'Order references required.',
  )
  const input = {
    idempotencyKey: value.idempotencyKey as string,
    leadId: value.leadId as string,
    opportunityId: value.opportunityId as string,
    contractingEntityKey: cleanText(value.contractingEntityKey, 80, true),
    allocations: value.allocations ?? [],
  }
  let config: unknown
  try {
    config = JSON.parse(entityConfig || '{}')
  } catch {
    requireValue(false, 'Sandbox entity configuration is invalid.', 503)
  }
  plainObject(config)
  const entity = config[input.contractingEntityKey]
  plainObject(entity)
  requireValue(
    entity.syntheticOnly === true &&
      entity.minorUnitDigits === 2 &&
      typeof entity.currency === 'string' &&
      /^[A-Z]{3}$/.test(entity.currency),
    'Explicit synthetic currency/entity configuration required.',
    503,
  )
  const currency = entity.currency
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [actor] = await tx
      .select()
      .from(members)
      .where(eq(members.id, memberId))
    requireValue(
      actor && canWriteCommercial(actor),
      'Commercial manager required.',
      403,
    )
    const [prior] = await tx
      .select()
      .from(commercialOrders)
      .where(eq(commercialOrders.idempotencyKey, input.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === digest(input),
        'Order reference already used.',
        409,
      )
      return { ok: true, order: prior }
    }
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, input.leadId))
    requireValue(
      lead && lead.kind !== 'newsletter' && lead.email.endsWith('.invalid'),
      'Synthetic inquiry required.',
      404,
    )
    requireValue(
      !institutionalSchedulingPaused(lead),
      'Institutional instructor capacity is pending. New institutional orders are not available.',
      409,
    )
    requireCommercialOrderOffer(lead.offerSnapshot)
    const rows = await tx.select().from(records)
    requireValue(
      lead.contactPermission !== 'Do not contact' &&
        !hasCommercialSuppression(
          lead.email,
          rows.filter((x) => x.kind === 'suppression'),
          rows.filter((x) => x.kind === 'contact'),
        ),
      'No-contact restriction is active.',
      403,
    )
    linkedCommercialOpportunity(actor, lead, rows, input.opportunityId)
    requireCommercialEvidence(
      await loadCommercialEvidence(tx, actor, lead, true),
      'Closed Won',
    )
    verifyCommercialMilestone(
      actor,
      rows,
      lead.email,
      'Closed Won',
      input.opportunityId,
    )
    requireValue(
      lead.stage === 'Closed Won',
      'Closed Won tracking required before a sandbox order.',
      409,
    )
    const opportunity = rows.find((x) => x.id === input.opportunityId)!
    const proposal = rows.find(
      (x) => x.id === opportunity.data.proposalId && x.kind === 'proposal',
    )!
    const existingOrders = await tx
      .select()
      .from(commercialOrders)
      .where(eq(commercialOrders.proposalId, proposal.id))
    requireValue(
      !existingOrders.some(
        (x) =>
          x.proposalId === proposal.id &&
          x.proposalRevision === proposal.revision,
      ),
      'This approved proposal already has a sandbox order.',
      409,
    )
    const price = /^(\d{1,6})(?:\.(\d{1,2}))?$/.exec(
      String(proposal.data.price ?? ''),
    )
    requireValue(
      price,
      'Approved proposal must contain an exact price with at most two decimal places.',
      409,
    )
    const amountMinor =
      Number(price[1]) * 100 + Number((price[2] || '').padEnd(2, '0'))
    requireValue(
      amountMinor > 0 && amountMinor <= 99999999,
      'An approved positive proposal price is required.',
      409,
    )
    const components = Array.isArray(lead.offerSnapshot.bundleComponents)
      ? (lead.offerSnapshot.bundleComponents as Array<{
          offerId: string
          quantity: number | null
          deliveryBrand: string
        }>)
      : []
    requireValue(
      Array.isArray(input.allocations) && input.allocations.length <= 20,
      'Invalid allocation list.',
    )
    const allocations = input.allocations.map((item) => {
      plainObject(item)
      requireValue(
        Object.keys(item).every((k) =>
          ['offerId', 'brand', 'amountMinor', 'responsibility'].includes(k),
        ),
        'Unexpected allocation field.',
      )
      const offerId = cleanText(item.offerId, 80, true)
      requireValue(
        offerId === lead.offerId ||
          components.some((x) => x.offerId === offerId),
        'Allocation must reference the parent or a registered component.',
      )
      requireValue(
        typeof item.brand === 'string' &&
          ['HELENA', 'DARIN', 'TEE', 'TEA', 'EPDG'].includes(item.brand) &&
          Number.isSafeInteger(item.amountMinor) &&
          Number(item.amountMinor) >= 0,
        'Invalid management allocation.',
      )
      return {
        offerId,
        brand: String(item.brand),
        amountMinor: Number(item.amountMinor),
        responsibility: cleanText(item.responsibility, 300, true),
      }
    })
    requireValue(
      new Set(allocations.map((x) => x.offerId + '|' + x.brand)).size ===
        allocations.length,
      'Duplicate allocation.',
    )
    requireValue(
      !allocations.length ||
        allocations.reduce((n, x) => n + x.amountMinor, 0) === amountMinor,
      'Allocations must sum to the parent order; they are not extra sales.',
    )
    const [order] = await tx
      .insert(commercialOrders)
      .values({
        idempotencyKey: input.idempotencyKey,
        leadId: input.leadId,
        contractingEntityKey: input.contractingEntityKey,
        payloadHash: digest(input),
        proposalId: proposal.id,
        proposalRevision: proposal.revision,
        amountMinor,
        currency,
        invoiceReference: `test_invoice_${crypto.randomUUID()}`,
        parentOfferId: lead.offerId,
        components,
        allocations,
      })
      .returning()
    return {
      ok: true,
      order,
      provider: 'local-synthetic-adapter',
      invoiceIssued: false,
      chargeable: false,
    }
  })
}
export async function recordSandboxEvent(event: LedgerEntry) {
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const semantic = { ...event, providerEventId: undefined },
      payloadHash = digest(semantic)
    const all = await tx.select().from(commercialLedger)
    const prior = all.find(
      (x) =>
        x.providerEventId === event.providerEventId ||
        x.transactionId === event.transactionId,
    )
    if (prior) {
      requireValue(
        prior.payloadHash === payloadHash,
        'Event or transaction identity conflicts.',
        409,
      )
      return { ok: true, duplicate: true, reference: prior.id }
    }
    const [order] = await tx
      .select()
      .from(commercialOrders)
      .where(eq(commercialOrders.id, event.orderId))
    requireValue(
      order && order.mode === 'synthetic-sandbox',
      'Synthetic order not found.',
      404,
    )
    requireValue(event.currency === order.currency, 'Currency mismatch.', 409)
    const rows = all.filter((x) => x.orderId === order.id),
      sums = reconcileCommercialLedger(rows)[0]
    const received = sums?.netExternalReceiptsMinor || 0
    if (event.kind === 'payment') {
      requireValue(
        !rows.some((x) => x.kind === 'cancel'),
        'Cancelled orders cannot collect payment.',
        409,
      )
      requireValue(
        (sums?.grossExternalReceiptsMinor || 0) + event.amountMinor <=
          order.amountMinor,
        'Payment exceeds the approved order.',
        409,
      )
    }
    if (event.kind === 'refund') {
      const reference = event.details.referenceTransactionId
      requireValue(
        typeof reference === 'string',
        'New refunds require the exact original payment transaction.',
      )
      const original = all.find((row) => row.transactionId === reference)
      requireValue(
        original &&
          original.kind === 'payment' &&
          original.orderId === order.id &&
          original.currency === event.currency,
        'Refund must reference a confirmed payment on this order and currency.',
        409,
      )
      // Historical rows remain immutable. An unallocated legacy refund cannot
      // safely identify which installment retains a refundable balance.
      const refunds = rows.filter((row) => row.kind === 'refund')
      requireValue(
        refunds.every((row) =>
          rows.some(
            (payment) =>
              payment.kind === 'payment' &&
              payment.transactionId === row.details.referenceTransactionId &&
              payment.currency === row.currency,
          ),
        ),
        'Legacy refund allocation requires reviewed reconciliation before another refund.',
        409,
      )
      const refunded = refunds
        .filter((row) => row.details.referenceTransactionId === reference)
        .reduce((total, row) => total + row.amountMinor, 0)
      requireValue(
        Number.isSafeInteger(refunded) &&
          event.amountMinor <= original.amountMinor - refunded &&
          event.amountMinor <= received,
        'Refund exceeds the remaining original payment or order balance.',
        409,
      )
    }
    const [row] = await tx
      .insert(commercialLedger)
      .values({ ...event, payloadHash })
      .returning()
    // Keep sandbox evidence explicit. Never represent a synthetic payment as a live payment.
    const current = reconcileCommercialLedger([...rows, row])[0]
    const cancelled = [...rows, row].some((x) => x.kind === 'cancel')
    await tx
      .update(commercialLeads)
      .set({
        paymentStatus: cancelled
          ? 'sandbox-cancelled'
          : current?.netExternalReceiptsMinor === order.amountMinor
            ? 'sandbox-confirmed'
            : current?.netExternalReceiptsMinor
              ? 'sandbox-partial'
              : 'sandbox-unpaid',
      })
      .where(eq(commercialLeads.id, order.leadId))
    return {
      ok: true,
      reference: row.id,
      receiptReference:
        event.kind === 'payment' ? `synthetic_receipt_${row.id}` : null,
      provider: 'local-synthetic-adapter',
      realPayment: false,
    }
  })
}
