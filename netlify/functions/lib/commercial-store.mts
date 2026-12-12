import {
  linkedCommercialOpportunity,
  loadCommercialEvidence,
  requireCommercialEvidence,
} from './commercial-evidence.mts'
import { sandboxProgress } from './commercial-progress.mts'
import { captureNewsletter } from './commercial-newsletter.mts'
import { resolveCommercialOffer } from './commercial-offers.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
import { verifyCommercialMilestone } from './commercial-milestone.mts'
import { and, eq, lt, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  commercialLeads,
  commercialEvents,
  commercialRateLimits,
  commercialSubscriptions,
  members,
  records,
} from '../../../db/schema'
import {
  canReadCommercial,
  canWriteCommercial,
  commercialStages,
  institutionalSchedulingPaused,
} from '../../../src/lib/commercial'
import {
  requireValue,
  uuid,
  type Capture,
  type parseStage,
} from './commercial-protocol.mts'

type Member = typeof members.$inferSelect
export async function commercialMember(userId: string) {
  const [member] = await database()
    .select()
    .from(members)
    .where(eq(members.id, userId))
  requireValue(
    member && canReadCommercial(member),
    'Commercial workspace access required.',
    403,
  )
  return member
}
export async function captureCommercial(payload: Capture, preview = false) {
  return database().transaction(async (tx) => {
    // Same lock as suppression and other CRM authority writes prevents a no-contact race.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [prior] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.idempotencyKey, payload.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === payload.payloadHash,
        'Request reference already used.',
        409,
      )
      return { ok: true, reference: prior.id }
    }
    const now = new Date()
    await tx
      .delete(commercialRateLimits)
      .where(
        lt(
          commercialRateLimits.windowStarted,
          new Date(now.getTime() - 86_400_000),
        ),
      )
    const [limit] = await tx
      .select()
      .from(commercialRateLimits)
      .where(eq(commercialRateLimits.key, payload.rateKey))
    const recent =
      limit && now.getTime() - limit.windowStarted.getTime() < 3_600_000
    requireValue(
      !recent || limit.count < 5,
      'Please wait before submitting another request.',
      429,
    )
    await tx
      .insert(commercialRateLimits)
      .values({ key: payload.rateKey, windowStarted: now, count: 1 })
      .onConflictDoUpdate({
        target: commercialRateLimits.key,
        set: {
          windowStarted: recent ? limit.windowStarted : now,
          count: recent ? limit.count + 1 : 1,
        },
      })
    const suppression = await tx
      .select()
      .from(records)
      .where(eq(records.kind, 'suppression'))
    const contacts = await tx
      .select()
      .from(records)
      .where(eq(records.kind, 'contact'))
    const noContact = hasCommercialSuppression(
      payload.email,
      suppression,
      contacts,
    )
    const [lead] = await tx
      .insert(commercialLeads)
      .values({
        idempotencyKey: payload.idempotencyKey,
        payloadHash: payload.payloadHash,
        kind: payload.kind,
        brand: payload.brand,
        service: payload.service,
        name: payload.name,
        email: payload.email,
        organization: payload.organization,
        message: payload.message,
        newsletterStatus: payload.newsletterConsent
          ? noContact
            ? 'suppressed'
            : 'pending-confirmation'
          : 'not-requested',
        contactPermission: noContact
          ? 'Do not contact'
          : payload.kind === 'newsletter'
            ? 'Newsletter confirmation only'
            : 'Service follow-up only',
        privacyVersion: payload.privacyVersion,
        attribution: payload.attribution,
        offerId:
          (
            resolveCommercialOffer(
              payload.offerId,
              payload.service,
              preview,
            ) as { id?: string }
          ).id || payload.offerId,
        offerSnapshot: resolveCommercialOffer(
          payload.offerId,
          payload.service,
          preview,
        ),
        consultation: payload.consultation,
      })
      .returning({ id: commercialLeads.id })
    await captureNewsletter(tx, payload, noContact)
    return { ok: true, reference: lead.id }
  })
}
export async function listCommercial(member: Member) {
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [current] = await tx
      .select()
      .from(members)
      .where(eq(members.id, member.id))
    requireValue(
      current && canReadCommercial(current),
      'Current commercial workspace access required.',
      403,
    )
    const rows = await tx
      .select({
        id: commercialLeads.id,
        kind: commercialLeads.kind,
        brand: commercialLeads.brand,
        service: commercialLeads.service,
        name: commercialLeads.name,
        email: commercialLeads.email,
        organization: commercialLeads.organization,
        message: commercialLeads.message,
        stage: commercialLeads.stage,
        newsletterStatus: commercialLeads.newsletterStatus,
        contactPermission: commercialLeads.contactPermission,
        attribution: commercialLeads.attribution,
        offerId: commercialLeads.offerId,
        offerSnapshot: commercialLeads.offerSnapshot,
        consultation: commercialLeads.consultation,
        assignedOwnerId: commercialLeads.assignedOwnerId,
        opportunityId: commercialLeads.opportunityId,
        revision: commercialLeads.revision,
        createdAt: commercialLeads.createdAt,
        updatedAt: commercialLeads.updatedAt,
      })
      .from(commercialLeads)
      .orderBy(sql`${commercialLeads.createdAt} DESC`)
      .limit(200)
    const suppressions = await tx
      .select()
      .from(records)
      .where(eq(records.kind, 'suppression'))
    const contacts = await tx
      .select()
      .from(records)
      .where(eq(records.kind, 'contact'))
    const subscriptions = await tx.select().from(commercialSubscriptions)
    // Expose only effective restrictions, never their private matching records.
    return {
      leads: rows.map((row) =>
        hasCommercialSuppression(row.email, suppressions, contacts)
          ? {
              ...row,
              contactPermission: 'Do not contact',
              newsletterStatus:
                row.newsletterStatus === 'pending-confirmation'
                  ? 'suppressed'
                  : row.newsletterStatus,
            }
          : {
              ...row,
              newsletterStatus:
                row.newsletterStatus === 'pending-confirmation'
                  ? subscriptions.find((s) => s.email === row.email)?.status ||
                    row.newsletterStatus
                  : row.newsletterStatus,
            },
      ),
      limit: 200,
      canWrite: canWriteCommercial(current),
    }
  })
}
export async function updateCommercial(
  member: Member,
  input: ReturnType<typeof parseStage>,
  sandbox = false,
) {
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [actor] = await tx
      .select()
      .from(members)
      .where(eq(members.id, member.id))
    requireValue(
      actor && canWriteCommercial(actor),
      'Current commercial manager authority required.',
      403,
    )
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, input.id))
    requireValue(lead, 'Commercial inquiry not found.', 404)
    requireValue(
      lead.kind !== 'newsletter',
      'Newsletter requests do not enter the sales pipeline.',
    )
    requireValue(
      lead.revision === input.revision,
      'The inquiry changed. Refresh and retry.',
      409,
    )
    const suppression = await tx
      .select()
      .from(records)
      .where(eq(records.kind, 'suppression'))
    requireValue(
      lead.contactPermission !== 'Do not contact' &&
        !hasCommercialSuppression(
          lead.email,
          suppression,
          await tx.select().from(records).where(eq(records.kind, 'contact')),
        ),
      'No-contact restriction is active.',
      403,
    )
    const linked = linkedCommercialOpportunity(
      actor,
      lead,
      await tx.select().from(records),
      input.opportunityId,
    )
    requireCommercialEvidence(
      await loadCommercialEvidence(tx, actor, lead, sandbox),
      input.stage,
    )
    const currentIndex = commercialStages.findIndex(
      (stage) => stage === lead.stage,
    )
    const nextIndex = commercialStages.indexOf(input.stage)
    requireValue(
      !institutionalSchedulingPaused(lead) ||
        nextIndex < commercialStages.indexOf('Discovery Scheduled'),
      'Institutional instructor capacity is pending. Keep this as a manual request; scheduling is not available.',
      409,
    )
    const progress = sandbox
      ? await sandboxProgress(tx, lead.id, linked.id)
      : { paid: false, delivered: false, renewal: false }
    requireValue(
      nextIndex < commercialStages.indexOf('Delivered') ||
        (sandbox &&
          (input.stage === 'Delivered'
            ? progress.delivered
            : progress.renewal)),
      'Verified fulfillment is required before delivery or renewal stages.',
      409,
    )
    requireValue(
      nextIndex === currentIndex + 1,
      'Advance one stage at a time with evidence.',
      409,
    )
    requireValue(
      nextIndex < commercialStages.indexOf('Payment Collected') ||
        lead.paymentStatus === 'confirmed' ||
        (sandbox && progress.paid),
      'Verified payment reconciliation is required before payment or delivery stages.',
      409,
    )
    verifyCommercialMilestone(
      actor,
      await tx.select().from(records),
      lead.email,
      input.stage,
      linked.id,
    )
    await tx
      .update(commercialLeads)
      .set({
        stage: input.stage,
        revision: lead.revision + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(commercialLeads.id, lead.id),
          eq(commercialLeads.revision, input.revision),
        ),
      )
    await tx.insert(commercialEvents).values({
      leadId: lead.id,
      actorId: actor.id,
      fromStage: lead.stage,
      toStage: input.stage,
      evidence: input.opportunityId
        ? `${input.evidence} [Opportunity ${input.opportunityId}]`
        : input.evidence,
    })
    return { ok: true, revision: lead.revision + 1 }
  })
}

export async function getCommercialEligibility(
  member: Member,
  id: string,
  sandbox = false,
) {
  requireValue(uuid(id), 'Commercial inquiry reference required.')
  return database().transaction(async (tx) => {
    await tx.execute(sql.raw('SELECT pg_advisory_xact_lock(7031926)'))
    const [actor] = await tx
      .select()
      .from(members)
      .where(eq(members.id, member.id))
    requireValue(
      actor && canReadCommercial(actor),
      'Current commercial access required.',
      403,
    )
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, id))
    requireValue(lead, 'Commercial inquiry not found.', 404)
    return loadCommercialEvidence(tx, actor, lead, sandbox)
  })
}
