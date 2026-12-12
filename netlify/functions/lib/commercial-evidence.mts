import registry from './commercial-offer-registry.json'
import {
  getInquiryOffer,
  type CommercialOfferRegistry,
} from './commercial-offer-registry.mjs'
import { productDigest } from './commercial-product-protocol.mts'
import { eq } from 'drizzle-orm'
import {
  records,
  commercialLifecycleEvents,
  commercialOrders,
  commercialLedger,
} from '../../../db/schema'
import type { CommercialTx } from './commercial-newsletter.mts'
import {
  commercialStages,
  canWriteCommercial,
  institutionalSchedulingPaused,
  type CommercialStage,
  type CommercialEligibility,
} from '../../../src/lib/commercial'
import type {
  FoundationMember,
  FoundationRecord,
} from '../../../src/lib/foundation'
import { createFoundationRead } from './foundation.mts'
import { normalize } from '../../../src/lib/rules'
import { verifyCommercialMilestone } from './commercial-milestone.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
import { requireValue } from './commercial-protocol.mts'
type Lead = {
  id: string
  kind: string
  stage: string
  email: string
  service: string
  contactPermission: string
  opportunityId: string | null
  offerId: string
  offerSnapshot: Record<string, unknown>
  consultation: Record<string, string>
}
type Event = { kind: string; payload: Record<string, unknown> }
type Order = {
  id: string
  leadId: string
  proposalId: string
  proposalRevision: number
  parentOfferId: string
  amountMinor: number
  currency: string
}
type Receipt = {
  orderId: string
  kind: string
  amountMinor: number
  currency: string
}
export const evidenceLink = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 1000 || /[\s<>]/.test(value))
    return false
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}
export function linkedCommercialOpportunity(
  actor: FoundationMember,
  lead: Pick<Lead, 'email' | 'opportunityId'>,
  rows: FoundationRecord[],
  requested?: string,
) {
  requireValue(
    lead.opportunityId && (!requested || requested === lead.opportunityId),
    'Use this inquiry’s stored sales opportunity link.',
    409,
  )
  const read = createFoundationRead(actor, rows)
  const opportunity = rows.find(
    (row) =>
      row.id === lead.opportunityId &&
      row.kind === 'opportunity' &&
      row.access !== 'hr' &&
      read(row) &&
      normalize(row.data.email || '') === normalize(lead.email),
  )
  requireValue(opportunity, 'Linked sales opportunity is unavailable.', 409)
  return opportunity
}
function commitmentTerms(value: Record<string, unknown>) {
  return productDigest(
    Object.fromEntries(
      [
        'id',
        'ownerBrand',
        'serviceId',
        'scope',
        'exclusions',
        'turnaround',
        'price',
        'contractingEntityKey',
        'bundleComponents',
        'canonicalOfferId',
        'revenueType',
      ].map((key) => [key, value[key] ?? null]),
    ),
  )
}
export function commercialEvidence(input: {
  actor: FoundationMember
  lead: Lead
  rows: FoundationRecord[]
  events: Event[]
  orders: Order[]
  ledger: Receipt[]
  sandbox: boolean
  now?: number
}): CommercialEligibility {
  const { actor, lead, rows, events, orders, ledger, sandbox } = input,
    now = input.now ?? Date.now()
  const read = createFoundationRead(actor, rows),
    visible = rows.filter((row) => row.access !== 'hr' && read(row))
  const opportunity = visible.find(
    (row) =>
      row.id === lead.opportunityId &&
      row.kind === 'opportunity' &&
      normalize(row.data.email || '') === normalize(lead.email),
  )
  const currentIndex = commercialStages.indexOf(lead.stage as CommercialStage),
    nextStage = commercialStages[currentIndex + 1] || null
  const noContact =
    lead.contactPermission === 'Do not contact' ||
    hasCommercialSuppression(
      lead.email,
      rows.filter((row) => row.kind === 'suppression'),
      rows.filter((row) => row.kind === 'contact'),
    )
  const currentOffer = getInquiryOffer(
    registry as CommercialOfferRegistry,
    lead.offerId,
    { preview: sandbox },
  )
  const currentTermsApproved =
    !!currentOffer &&
    currentOffer.id === lead.offerId &&
    currentOffer.status === 'approved' &&
    lead.offerSnapshot.registryVersion === registry.registryVersion &&
    commitmentTerms(lead.offerSnapshot) ===
      commitmentTerms(currentOffer as unknown as Record<string, unknown>)
  const newCommitmentHold = currentTermsApproved
    ? null
    : 'New proposal and order commitments require the current server-approved canonical offer, unchanged terms and matching registry revision. Historical receipts remain visible.'
  const currentBase: string[] = []
  if (currentIndex < 0)
    currentBase.push('Historical stage is unknown; owner review required.')
  if (noContact) currentBase.push('No-contact restriction is active.')
  if (lead.kind === 'newsletter')
    currentBase.push('Newsletter consent is separate from sales progression.')
  if (
    opportunity &&
    (opportunity.data.suppressed || /^[HX]/.test(opportunity.data.stage || ''))
  )
    currentBase.push(
      'The linked sales opportunity is held, closed or restricted.',
    )
  const acts = visible.filter(
    (row) =>
      row.kind === 'activity' &&
      row.parentId === opportunity?.id &&
      evidenceLink(row.data.evidence) &&
      Number.isFinite(Date.parse(row.data.occurredAt || '')) &&
      Date.parse(row.data.occurredAt || '') <= now,
  )
  const discoveries = visible.filter(
    (row) =>
      row.kind === 'discovery' &&
      row.parentId === opportunity?.id &&
      Number.isFinite(Date.parse(row.data.heldAt || '')) &&
      Date.parse(row.data.heldAt || '') <= now,
  )
  const recordedTime = (value: string | Date | undefined) => {
    const time = new Date(value || 0).getTime()
    return Number.isFinite(time) ? time : 0
  }
  const currentDiscovery = [...discoveries].sort(
    (a, b) =>
      Date.parse(b.data.heldAt || '') - Date.parse(a.data.heldAt || '') ||
      recordedTime(b.updatedAt || b.createdAt) -
        recordedTime(a.updatedAt || a.createdAt) ||
      recordedTime(b.createdAt) - recordedTime(a.createdAt) ||
      a.id.localeCompare(b.id),
  )[0]
  const proposal = visible.find(
    (row) =>
      row.id === opportunity?.data.proposalId &&
      row.kind === 'proposal' &&
      row.parentId === opportunity?.id,
  )
  const sent = acts.filter(
    (row) =>
      row.data.activityType === 'Proposal sent' &&
      row.data.proposalId === proposal?.id,
  )
  const matchedOrders = orders.filter(
    (row) =>
      row.leadId === lead.id &&
      row.proposalId === proposal?.id &&
      row.proposalRevision === proposal?.revision &&
      row.parentOfferId === lead.offerId,
  )
  const order = matchedOrders.length === 1 ? matchedOrders[0] : undefined
  const receipts = ledger.filter((row) => row.orderId === order?.id)
  const refundOrCancel = receipts.some(
    (row) => row.kind === 'refund' || row.kind === 'cancel',
  )
  const paid =
    !!order &&
    sandbox &&
    !refundOrCancel &&
    receipts.every((row) => row.currency === order.currency) &&
    receipts
      .filter((row) => row.kind === 'payment')
      .reduce((n, row) => n + row.amountMinor, 0) === order.amountMinor
  if (refundOrCancel)
    currentBase.push(
      'The linked order has refund or cancellation evidence; review is required.',
    )
  const matchEvent = (kind: string) =>
    events.some(
      (event) =>
        event.kind === kind &&
        event.payload.orderId === order?.id &&
        event.payload.proposalId === proposal?.id &&
        event.payload.proposalRevision === proposal?.revision &&
        evidenceLink(event.payload.evidence) &&
        (kind !== 'delivery-recorded' ||
          evidenceLink(event.payload.acceptanceEvidence)),
    )
  const handoff =
    opportunity?.data.stage === 'S9' &&
    visible.some(
      (row) =>
        row.kind === 'handoff' &&
        row.parentId === opportunity.id &&
        row.data.proposalId === proposal?.id &&
        row.data.acceptedBy &&
        Number.isFinite(Date.parse(row.data.acceptedAt || '')) &&
        Date.parse(row.data.acceptedAt || '') <= now,
    )
  const requirements = commercialStages.map((stage, index) => {
    const missing = [...currentBase]
    if (index >= 1) {
      if (!opportunity)
        missing.push('Link an accessible sales opportunity for this inquiry.')
      if (
        !evidenceLink(opportunity?.data.sourceEvidence) ||
        !opportunity?.data.sourceCategory
      )
        missing.push(
          'Record a verified business source and source category on the linked opportunity.',
        )
      if (
        !events.some(
          (event) =>
            event.kind === 'qualification-reviewed' &&
            event.payload.opportunityId === opportunity?.id &&
            event.payload.sourceEvidence === opportunity?.data.sourceEvidence &&
            event.payload.sourceCategory === opportunity?.data.sourceCategory &&
            evidenceLink(event.payload.evidence) &&
            typeof event.payload.confirmedNeed === 'string' &&
            typeof event.payload.buyerRole === 'string',
        )
      )
        missing.push(
          'Review confirmed need, plausible buyer role and its evidence. This is prequalification, not formal S5 approval.',
        )
    }
    if (
      index >= 2 &&
      !acts.some(
        (row) =>
          row.data.contactEvent === true &&
          ['Contact', 'Acknowledgment', 'Follow-up', 'Proposal sent'].includes(
            row.data.activityType || '',
          ),
      )
    )
      missing.push(
        'Record an actual authorized contact activity with a past event time and evidence.',
      )
    if (
      index >= 3 &&
      !acts.some(
        (row) => row.data.activityType === 'Client initiated contact',
      ) &&
      !discoveries.length
    )
      missing.push(
        'Record an actual buyer reply, conversation or completed discovery note.',
      )
    if (index >= 4) {
      if (institutionalSchedulingPaused(lead))
        missing.push(
          'Instructor capacity is pending; institutional scheduling remains closed.',
        )
      if (
        !discoveries.length &&
        !(
          Number.isFinite(Date.parse(opportunity?.data.discoveryAt || '')) &&
          acts.some((row) => row.data.activityType === 'Discovery booked')
        )
      )
        missing.push(
          'Record verified discovery booking evidence or a completed meeting note; a request alone is insufficient.',
        )
    }
    if (index >= 5 && index <= 7 && newCommitmentHold)
      missing.push(newCommitmentHold)
    if (index >= 5) {
      if (currentDiscovery?.data.result !== 'S5')
        missing.push(
          'The existing five-criterion discovery assessment must qualify at S5.',
        )
      if (!lead.offerId || !proposal || proposal.data.offerId !== lead.offerId)
        missing.push(
          'The current proposal must match this inquiry’s canonical offer.',
        )
      if (
        !events.some(
          (event) =>
            event.kind === 'proposal-linked' &&
            event.payload.opportunityId === opportunity?.id &&
            event.payload.proposalId === proposal?.id &&
            event.payload.proposalRevision === proposal?.revision,
        )
      )
        missing.push('Link the currently approved exact proposal revision.')
      try {
        verifyCommercialMilestone(
          actor,
          visible,
          lead.email,
          stage,
          opportunity?.id,
        )
      } catch (error) {
        missing.push(
          error instanceof Error
            ? error.message
            : 'Current proposal authority is unavailable.',
        )
      }
      if (!sent.length)
        missing.push(
          'Record actual delivery of the approved proposal version with evidence.',
        )
    }
    if (
      index >= 6 &&
      !acts.some(
        (row) =>
          row.data.activityType === 'Client initiated contact' &&
          row.data.nextStep &&
          sent.some(
            (message) =>
              Date.parse(row.data.occurredAt || '') >=
              Date.parse(message.data.occurredAt || ''),
          ),
      )
    )
      missing.push(
        'Record actual buyer questions after the proposal and remaining approvals or next steps.',
      )
    if (index >= 8 && !paid)
      missing.push(
        'A matching, fully reconciled synthetic service order and payment receipt are required; product, third-party and transfer records do not qualify.',
      )
    if (index >= 9 && (!paid || !handoff || !matchEvent('delivery-recorded')))
      missing.push(
        'Record completion evidence after the authorized current S9 handoff and payment.',
      )
    if (
      index >= 10 &&
      !events.some(
        (event) =>
          ['renewal-recorded', 'referral-recorded'].includes(event.kind) &&
          event.payload.orderId === order?.id &&
          event.payload.proposalId === proposal?.id &&
          event.payload.proposalRevision === proposal?.revision &&
          evidenceLink(event.payload.evidence) &&
          evidenceLink(event.payload.consentEvidence) &&
          evidenceLink(event.payload.opportunityEvidence),
      )
    )
      missing.push(
        'Record consent and an actual renewal or referral opportunity after delivery; no automatic charge or outreach.',
      )
    return { stage, met: missing.length === 0, missing: [...new Set(missing)] }
  })
  const current = requirements[Math.max(currentIndex, 0)],
    next = nextStage ? requirements[currentIndex + 1] : null
  return {
    currentStage: lead.stage,
    nextStage,
    canAdvance: canWriteCommercial(actor) && !!next?.met,
    hasLinkedOpportunity: !!opportunity,
    currentEvidenceValid: current.met,
    newCommitmentHold,
    holds: current.missing,
    missing: next?.missing || [],
    requirements,
    mode: sandbox ? 'synthetic-sandbox' : 'payment-verification-unavailable',
  }
}
export function requireCommercialEvidence(
  result: CommercialEligibility,
  stage: CommercialStage,
) {
  const check = result.requirements.find((row) => row.stage === stage)
  requireValue(
    check?.met,
    check?.missing[0] || 'Commercial evidence unavailable.',
    409,
  )
}

export async function loadCommercialEvidence(
  tx: CommercialTx,
  actor: FoundationMember,
  lead: Lead,
  sandbox: boolean,
) {
  const rows = await tx.select().from(records),
    events = await tx
      .select()
      .from(commercialLifecycleEvents)
      .where(eq(commercialLifecycleEvents.leadId, lead.id)),
    orders = await tx
      .select()
      .from(commercialOrders)
      .where(eq(commercialOrders.leadId, lead.id)),
    ledger = await tx.select().from(commercialLedger)
  return commercialEvidence({
    actor,
    lead,
    rows,
    events,
    orders,
    ledger,
    sandbox,
  })
}
