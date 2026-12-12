import {
  linkedCommercialOpportunity,
  loadCommercialEvidence,
  requireCommercialEvidence,
  evidenceLink,
} from './commercial-evidence.mts'
import { createFoundationRead } from './foundation.mts'
import { normalize } from '../../../src/lib/rules'
import { createHash } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  commercialLeads,
  commercialLifecycleEvents,
  commercialFollowups,
  commercialOrders,
  commercialLedger,
  commercialSubscriptions,
  members,
  records,
} from '../../../db/schema'
import {
  canReadCommercial,
  canWriteCommercial,
} from '../../../src/lib/commercial'
import {
  plainObject,
  requireValue,
  uuid,
  cleanText,
} from './commercial-protocol.mts'
import { verifyCommercialMilestone } from './commercial-milestone.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
import { reconcileCommercialLedger } from './commercial-ledger.mts'
import type { CommercialTx } from './commercial-newsletter.mts'
export async function lifecycleAuthority(
  tx: CommercialTx,
  id: string,
  write = false,
) {
  const [actor] = await tx.select().from(members).where(eq(members.id, id))
  requireValue(
    actor && (write ? canWriteCommercial(actor) : canReadCommercial(actor)),
    'Current commercial access required.',
    403,
  )
  return actor
}
export async function commercialDetails(memberId: string, leadId: string) {
  requireValue(uuid(leadId), 'A commercial reference is required.')
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const actor = await lifecycleAuthority(tx, memberId)
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, leadId))
    requireValue(lead, 'Inquiry not found.', 404)
    const { payloadHash: _, idempotencyKey: __, ...safeLead } = lead
    void _
    void __
    const restrictionRows = await tx.select().from(records)
    const noContact = hasCommercialSuppression(
      lead.email,
      restrictionRows.filter((x) => x.kind === 'suppression'),
      restrictionRows.filter((x) => x.kind === 'contact'),
    )
    const [subscription] = await tx
      .select()
      .from(commercialSubscriptions)
      .where(eq(commercialSubscriptions.email, lead.email))
    if (noContact) {
      safeLead.contactPermission = 'Do not contact'
      if (safeLead.newsletterStatus !== 'not-requested')
        safeLead.newsletterStatus = 'suppressed'
    } else if (
      safeLead.newsletterStatus === 'pending-confirmation' &&
      subscription
    )
      safeLead.newsletterStatus = subscription.status
    const staff = (await tx.select().from(members))
      .filter(canReadCommercial)
      .map((x) => ({ id: x.id, name: x.name, role: x.role }))
    const orders = await tx
      .select()
      .from(commercialOrders)
      .where(eq(commercialOrders.leadId, lead.id))
    const allLedger = await tx.select().from(commercialLedger)
    return {
      lead: safeLead,
      canWrite: canWriteCommercial(actor),
      staff,
      events: await tx
        .select()
        .from(commercialLifecycleEvents)
        .where(eq(commercialLifecycleEvents.leadId, lead.id)),
      followups: await tx
        .select()
        .from(commercialFollowups)
        .where(eq(commercialFollowups.leadId, lead.id)),
      orders: orders.map(({ payloadHash, ...order }) => {
        void payloadHash
        return order
      }),
      ledger: allLedger.filter((x) => orders.some((o) => o.id === x.orderId)),
      mode: 'synthetic-sandbox',
    }
  })
}
export async function changeCommercialLifecycle(
  memberId: string,
  value: unknown,
) {
  plainObject(value)
  const allowed = [
    'idempotencyKey',
    'leadId',
    'revision',
    'action',
    'ownerId',
    'title',
    'dueAt',
    'followupId',
    'opportunityId',
    'evidence',
    'status',
    'orderId',
    'confirmedNeed',
    'buyerRole',
    'consentEvidence',
    'opportunityEvidence',
    'acceptanceEvidence',
  ]
  requireValue(
    Object.keys(value).every((k) => allowed.includes(k)),
    'Unexpected lifecycle field.',
  )
  requireValue(
    uuid(value.idempotencyKey) &&
      uuid(value.leadId) &&
      Number.isSafeInteger(value.revision),
    'Current inquiry and request references required.',
  )
  requireValue(
    typeof value.action === 'string' &&
      [
        'link-opportunity',
        'qualification-review',
        'assign',
        'followup-create',
        'followup-complete',
        'link-proposal',
        'consultation-update',
        'delivery',
        'renewal',
        'referral',
      ].includes(value.action),
    'Unknown lifecycle action.',
  )
  const input = { ...value, actorId: memberId }
  const payloadHash = createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex')
  const action = String(value.action),
    leadId = value.leadId as string
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const actor = await lifecycleAuthority(tx, memberId, true)
    const [prior] = await tx
      .select()
      .from(commercialLifecycleEvents)
      .where(
        eq(
          commercialLifecycleEvents.idempotencyKey,
          value.idempotencyKey as string,
        ),
      )
    if (prior) {
      requireValue(
        prior.payloadHash === payloadHash,
        'Lifecycle request reference already used.',
        409,
      )
      return { ok: true, reference: prior.id }
    }
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, leadId))
    requireValue(
      lead && lead.kind !== 'newsletter',
      'A commercial inquiry is required.',
      404,
    )
    requireValue(
      lead.revision === value.revision,
      'The inquiry changed. Refresh and retry.',
      409,
    )
    const rows = await tx.select().from(records)
    requireValue(
      !hasCommercialSuppression(
        lead.email,
        rows.filter((x) => x.kind === 'suppression'),
        rows.filter((x) => x.kind === 'contact'),
      ) && lead.contactPermission !== 'Do not contact',
      'No-contact restriction is active.',
      403,
    )
    const updates: Partial<typeof commercialLeads.$inferInsert> = {
      revision: lead.revision + 1,
      updatedAt: new Date(),
    }
    let payload: Record<string, unknown>
    let kind: string
    if (action === 'assign' || action === 'followup-create') {
      requireValue(uuid(value.ownerId), 'Select an active commercial owner.')
      const [owner] = await tx
        .select()
        .from(members)
        .where(eq(members.id, value.ownerId as string))
      requireValue(
        owner && canReadCommercial(owner),
        'Owner must have active commercial permission.',
        403,
      )
      if (action === 'assign') {
        updates.assignedOwnerId = owner.id
        payload = { ownerId: owner.id }
        kind = 'assigned'
      } else {
        const dueAt = new Date(cleanText(value.dueAt, 40, true))
        requireValue(
          Number.isFinite(dueAt.getTime()) &&
            dueAt.getTime() > Date.now() - 86400000 &&
            dueAt.getTime() < Date.now() + 366 * 86400000,
          'Valid follow-up due date within one year required.',
        )
        const [task] = await tx
          .insert(commercialFollowups)
          .values({
            leadId,
            ownerId: owner.id,
            title: cleanText(value.title, 160, true),
            dueAt,
          })
          .returning()
        payload = {
          taskId: task.id,
          ownerId: owner.id,
          dueAt: dueAt.toISOString(),
        }
        kind = 'followup-created'
      }
    } else if (action === 'followup-complete') {
      requireValue(uuid(value.followupId), 'Follow-up reference required.')
      const [task] = await tx
        .select()
        .from(commercialFollowups)
        .where(eq(commercialFollowups.id, value.followupId as string))
      requireValue(
        task && task.leadId === lead.id && task.status === 'open',
        'Open inquiry follow-up required.',
        409,
      )
      await tx
        .update(commercialFollowups)
        .set({ status: 'complete', revision: task.revision + 1 })
        .where(eq(commercialFollowups.id, task.id))
      payload = {
        taskId: task.id,
        evidence: cleanText(value.evidence, 1000, true),
      }
      kind = 'followup-completed'
    } else if (action === 'link-opportunity') {
      requireValue(
        uuid(value.opportunityId),
        'Existing opportunity reference required.',
      )
      requireValue(
        !lead.opportunityId || lead.opportunityId === value.opportunityId,
        'The stored opportunity link cannot be swapped; review the existing chain.',
        409,
      )
      const read = createFoundationRead(actor, rows)
      const opportunity = rows.find(
        (row) =>
          row.id === value.opportunityId &&
          row.kind === 'opportunity' &&
          row.access !== 'hr' &&
          read(row) &&
          normalize(row.data.email || '') === normalize(lead.email),
      )
      requireValue(
        opportunity &&
          !opportunity.data.suppressed &&
          /^S[1-9]$/.test(opportunity.data.stage || ''),
        'Accessible active sales opportunity required.',
        409,
      )
      updates.opportunityId = opportunity.id
      payload = { opportunityId: opportunity.id }
      kind = 'opportunity-linked'
    } else if (action === 'qualification-review') {
      const opportunity = linkedCommercialOpportunity(
        actor,
        lead,
        rows,
        value.opportunityId as string | undefined,
      )
      requireValue(
        evidenceLink(value.evidence) &&
          evidenceLink(opportunity.data.sourceEvidence) &&
          opportunity.data.sourceCategory,
        'Verified source and HTTPS qualification evidence required.',
        409,
      )
      payload = {
        opportunityId: opportunity.id,
        confirmedNeed: cleanText(value.confirmedNeed, 1000, true),
        buyerRole: cleanText(value.buyerRole, 300, true),
        evidence: value.evidence,
        sourceEvidence: opportunity.data.sourceEvidence,
        sourceCategory: opportunity.data.sourceCategory,
        formalS5Approval: false,
      }
      kind = 'qualification-reviewed'
    } else if (action === 'link-proposal') {
      const linked = linkedCommercialOpportunity(
        actor,
        lead,
        rows,
        value.opportunityId as string | undefined,
      )
      const currentProposal = rows.find(
        (row) =>
          row.id === linked.data.proposalId &&
          row.kind === 'proposal' &&
          row.parentId === linked.id,
      )
      requireValue(
        lead.offerId && currentProposal?.data.offerId === lead.offerId,
        'Current proposal must match the inquiry canonical offer.',
        409,
      )
      requireValue(
        uuid(value.opportunityId),
        'Existing opportunity reference required.',
      )
      verifyCommercialMilestone(
        actor,
        rows,
        lead.email,
        'Proposal Submitted',
        value.opportunityId as string,
      )
      updates.opportunityId = value.opportunityId as string
      const opportunity = rows.find((x) => x.id === value.opportunityId)!
      const proposal = rows.find((x) => x.id === opportunity.data.proposalId)!
      payload = {
        opportunityId: opportunity.id,
        proposalId: proposal.id,
        proposalRevision: proposal.revision,
      }
      kind = 'proposal-linked'
    } else if (action === 'consultation-update') {
      requireValue(
        lead.kind === 'consultation' &&
          typeof value.status === 'string' &&
          [
            'requested',
            'cancelled',
            'reschedule-requested',
            'reviewed',
          ].includes(value.status),
        'Valid consultation request state required.',
      )
      updates.consultation = {
        ...lead.consultation,
        status: String(value.status),
      }
      payload = {
        status: value.status,
        evidence: cleanText(value.evidence, 1000, true),
        bookingConfirmed: false,
      }
      kind = 'consultation-request-updated'
    } else {
      linkedCommercialOpportunity(
        actor,
        lead,
        rows,
        value.opportunityId as string | undefined,
      )
      requireCommercialEvidence(
        await loadCommercialEvidence(tx, actor, lead, true),
        action === 'delivery' ? 'Payment Collected' : 'Delivered',
      )
      requireValue(
        uuid(value.orderId) && uuid(value.opportunityId),
        'Order and current opportunity required.',
      )
      verifyCommercialMilestone(
        actor,
        rows,
        lead.email,
        'Closed Won',
        value.opportunityId as string,
      )
      const [order] = await tx
        .select()
        .from(commercialOrders)
        .where(eq(commercialOrders.id, value.orderId as string))
      requireValue(
        order && order.leadId === lead.id,
        'Matching synthetic order required.',
        409,
      )
      const entries = await tx
        .select()
        .from(commercialLedger)
        .where(eq(commercialLedger.orderId, order.id))
      const totals = reconcileCommercialLedger(entries)[0]
      requireValue(
        !entries.some((x) => x.kind === 'cancel') &&
          totals?.netExternalReceiptsMinor === order.amountMinor,
        'Fully reconciled sandbox payment required.',
        409,
      )
      const opportunity = rows.find((x) => x.id === value.opportunityId)!
      const proposal = rows.find((x) => x.id === opportunity.data.proposalId)!
      requireValue(
        order.proposalId === proposal.id &&
          order.proposalRevision === proposal.revision,
        'Order must match the current approved proposal.',
        409,
      )
      if (action === 'delivery') {
        requireValue(
          lead.stage === 'Payment Collected' &&
            opportunity.data.stage === 'S9' &&
            rows.some(
              (x) =>
                x.kind === 'handoff' &&
                x.parentId === opportunity.id &&
                x.data.proposalId === proposal.id &&
                x.data.acceptedAt,
            ),
          'Payment stage and authorized current handoff required.',
          409,
        )
      } else
        requireValue(
          lead.stage === 'Delivered',
          'Completed delivery tracking required.',
          409,
        )
      const evidence = cleanText(value.evidence, 1000, true)
      requireValue(
        /^https:\/\/[^\s<>]+$/.test(evidence),
        'An HTTPS completion/renewal/referral evidence reference is required.',
      )
      if (action === 'delivery')
        requireValue(
          evidenceLink(value.acceptanceEvidence),
          'Completion acceptance evidence is required separately from internal handoff.',
          409,
        )
      if (action !== 'delivery')
        requireValue(
          evidenceLink(value.consentEvidence) &&
            evidenceLink(value.opportunityEvidence),
          'Consent and actual renewal/referral opportunity evidence required.',
          409,
        )
      payload = {
        ...(action === 'delivery'
          ? { acceptanceEvidence: value.acceptanceEvidence }
          : {}),
        ...(action !== 'delivery'
          ? {
              consentEvidence: value.consentEvidence,
              opportunityEvidence: value.opportunityEvidence,
            }
          : {}),
        orderId: order.id,
        proposalId: proposal.id,
        proposalRevision: proposal.revision,
        evidence,
        attestedBy: actor.id,
      }
      kind = `${action}-recorded`
    }
    await tx
      .update(commercialLeads)
      .set(updates)
      .where(eq(commercialLeads.id, lead.id))
    const [event] = await tx
      .insert(commercialLifecycleEvents)
      .values({
        idempotencyKey: value.idempotencyKey as string,
        payloadHash,
        leadId,
        actorId: actor.id,
        kind,
        payload,
      })
      .returning()
    return { ok: true, reference: event.id, revision: lead.revision + 1 }
  })
}
export async function commercialLifecycleReport(memberId: string) {
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    await lifecycleAuthority(tx, memberId)
    const leads = await tx.select().from(commercialLeads),
      orders = await tx.select().from(commercialOrders),
      ledger = await tx.select().from(commercialLedger),
      events = await tx.select().from(commercialLifecycleEvents)
    const sources = [
      ...new Set(
        leads
          .filter((x) => x.kind !== 'newsletter')
          .map(
            (x) =>
              `${x.brand}/${x.attribution.utm_source || 'not-supplied'}/${x.attribution.utm_campaign || 'not-supplied'}`,
          ),
      ),
    ].map((key) => ({
      key,
      inquiries: leads.filter(
        (x) =>
          x.kind !== 'newsletter' &&
          `${x.brand}/${x.attribution.utm_source || 'not-supplied'}/${x.attribution.utm_campaign || 'not-supplied'}` ===
            key,
      ).length,
    }))
    return {
      mode: 'synthetic-sandbox',
      totals: reconcileCommercialLedger(ledger),
      sources,
      consultationRequests: leads.filter((x) => x.kind === 'consultation')
        .length,
      proposalLinks: new Set(
        events
          .filter((x) => x.kind === 'proposal-linked')
          .map((x) =>
            [x.leadId, x.payload.proposalId, x.payload.proposalRevision].join(
              '/',
            ),
          ),
      ).size,
      orders: orders.map((o) => ({
        id: o.id,
        parentOfferId: o.parentOfferId,
        attribution:
          leads.find((lead) => lead.id === o.leadId)?.attribution || {},
        originBrand:
          leads.find((lead) => lead.id === o.leadId)?.brand || 'unavailable',
        currency: o.currency,
        amountMinor: o.amountMinor,
        components: o.components.map((c) => ({ ...c, externalRevenue: false })),
        managementAllocations: o.allocations,
        allocationStatus: o.allocations.length
          ? 'explicit-management-allocation'
          : 'unallocated',
        totals: reconcileCommercialLedger(
          ledger.filter((x) => x.orderId === o.id),
        ),
      })),
      recognitionPolicy: 'not-configured',
      legalOrTaxTreatment: 'not-assumed',
      visitorConversionRate: null,
    }
  })
}
export async function newsletterReview(memberId: string) {
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    await lifecycleAuthority(tx, memberId, true)
    const subscriptions = await tx
      .select()
      .from(commercialSubscriptions)
      .limit(200)
    const rows = await tx.select().from(records)
    return {
      subscriptions: subscriptions.map((s) =>
        hasCommercialSuppression(
          s.email,
          rows.filter((x) => x.kind === 'suppression'),
          rows.filter((x) => x.kind === 'contact'),
        )
          ? { ...s, status: 'suppressed' }
          : s,
      ),
      delivery: 'not-configured',
      limit: 200,
    }
  })
}
