import { eq, sql, desc } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  members,
  records,
  commercialLeads,
  commercialThirdPartyEntries as entries,
  commercialThirdPartyImports as imports,
  commercialSponsorEvents as sponsorEvents,
  commercialProductEntitlements as entitlements,
  commercialProductLicenseEvents as licenses,
  commercialLicenseDownloadTokens as licenseTokens,
} from '../../../db/schema'
import type { CommercialTx } from './commercial-newsletter.mts'
import type { FoundationRecord } from '../../../src/lib/foundation'
import { cleanText, requireValue, uuid } from './commercial-protocol.mts'
import {
  productFields,
  productDigest,
  productCapability,
  productHash,
} from './commercial-product-protocol.mts'
import {
  availableProductVersion,
  productOrderRevoked,
  usableProductEntitlement,
} from './commercial-product-store.mts'
import type { ProductStorage } from './commercial-product-storage.mts'
import { requireLicenseAccess } from './commercial-license-policy.mts'
import {
  parseThirdPartyReconciliation,
  thirdPartyEconomicKey,
  thirdPartySemanticHash,
  summarizeThirdPartyReconciliation,
} from './commercial-third-party-protocol.mts'
import { verifyCommercialMilestone } from './commercial-milestone.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
import registry from './commercial-offer-registry.json'
import {
  getInquiryOffer,
  type CommercialOfferRegistry,
} from './commercial-offer-registry.mjs'

const locked = async <T,>(run: (tx: CommercialTx) => Promise<T>) =>
  database().transaction(async (tx) => {
    await tx.execute(sql.raw('SELECT pg_advisory_xact_lock(7031926)'))
    return run(tx)
  })
async function owner(tx: CommercialTx, id: string) {
  const [actor] = await tx.select().from(members).where(eq(members.id, id))
  requireValue(
    actor?.active && actor.role === 'owner',
    'Current owner authority required.',
    403,
  )
  return actor
}
function evidence(value: unknown) {
  const text = cleanText(value, 1000, true)
  let url: URL
  try {
    url = new URL(text)
  } catch {
    requireValue(false, 'HTTPS review evidence required.')
  }
  requireValue(
    url!.protocol === 'https:' &&
      !url!.username &&
      !url!.password &&
      !url!.port &&
      !url!.search &&
      !url!.hash,
    'HTTPS evidence without credentials or capabilities required.',
  )
  return text
}
function instant(value: unknown) {
  requireValue(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value),
    'Explicit UTC timestamp required.',
  )
  const date = new Date(value)
  requireValue(
    Number.isFinite(date.getTime()) && date.toISOString() === value,
    'Valid UTC timestamp required.',
  )
  return date
}
export async function recordThirdPartyReconciliation(
  actorId: string,
  input: unknown,
) {
  const value = parseThirdPartyReconciliation(input),
    fingerprint = productDigest(value)
  return locked(async (tx) => {
    await owner(tx, actorId)
    const [prior] = await tx
      .select()
      .from(imports)
      .where(eq(imports.idempotencyKey, value.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === fingerprint,
        'Import identity reused with changed evidence.',
        409,
      )
      return { ok: true, id: prior.entryId, duplicate: true }
    }
    const economicKey = thirdPartyEconomicKey(value),
      semanticHash = thirdPartySemanticHash(value)
    const [economic] = await tx
      .select()
      .from(entries)
      .where(eq(entries.economicKey, economicKey))
    if (economic) {
      requireValue(
        economic.semanticHash === semanticHash,
        'Conflicting economic identity.',
        409,
      )
      await tx.insert(imports).values({
        idempotencyKey: value.idempotencyKey,
        payloadHash: fingerprint,
        entryId: economic.id,
        actorId,
      })
      return { ok: true, id: economic.id, duplicate: true }
    }
    const current = await tx.select().from(entries)
    summarizeThirdPartyReconciliation([
      ...current.map((row) => parseThirdPartyReconciliation(row.payload)),
      value,
    ])
    const [created] = await tx
      .insert(entries)
      .values({
        economicKey,
        semanticHash,
        idempotencyKey: value.idempotencyKey,
        payloadHash: fingerprint,
        payload: value,
        actorId,
      })
      .returning()
    await tx.insert(imports).values({
      idempotencyKey: value.idempotencyKey,
      payloadHash: fingerprint,
      entryId: created.id,
      actorId,
    })
    return { ok: true, id: created.id, duplicate: false }
  })
}
export async function thirdPartyReconciliationReport(actorId: string) {
  return locked(async (tx) => {
    await owner(tx, actorId)
    const rows = await tx.select().from(entries)
    return {
      ...summarizeThirdPartyReconciliation(
        rows.map((row) => parseThirdPartyReconciliation(row.payload)),
      ),
      providerConnected: false,
      stripeProductReceiptsIncluded: false,
    }
  })
}
function sponsorTerms(snapshot: Record<string, unknown>) {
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
      ].map((key) => [key, snapshot[key] ?? null]),
    ),
  )
}
export async function recordSponsorFulfillment(
  actorId: string,
  input: unknown,
) {
  productFields(input, [
    'taskId',
    'leadId',
    'opportunityId',
    'revision',
    'state',
    'deliverable',
    'dueAt',
    'evidence',
    'idempotencyKey',
  ])
  requireValue(
    uuid(input.taskId) &&
      uuid(input.leadId) &&
      uuid(input.opportunityId) &&
      uuid(input.idempotencyKey) &&
      Number.isInteger(input.revision) &&
      Number(input.revision) >= 0 &&
      typeof input.state === 'string' &&
      ['draft', 'approved', 'completed', 'cancelled'].includes(input.state),
    'Valid sponsor task revision required.',
  )
  const value = {
    taskId: input.taskId as string,
    leadId: input.leadId as string,
    opportunityId: input.opportunityId as string,
    revision: input.revision as number,
    state: input.state,
    deliverable: cleanText(input.deliverable, 2000, true),
    dueAt: instant(input.dueAt).toISOString(),
    evidence: evidence(input.evidence),
    idempotencyKey: input.idempotencyKey as string,
  }
  return locked(async (tx) => {
    const actor = await owner(tx, actorId)
    const [prior] = await tx
      .select()
      .from(sponsorEvents)
      .where(eq(sponsorEvents.idempotencyKey, value.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === productDigest(value),
        'Sponsor evidence identity reused.',
        409,
      )
      return {
        ok: true,
        taskId: prior.taskId,
        revision: prior.revision,
        state: prior.state,
      }
    }
    const all = await tx.select().from(records)
    const [lead] = await tx
      .select()
      .from(commercialLeads)
      .where(eq(commercialLeads.id, value.leadId))
    requireValue(
      lead &&
        lead.contactPermission !== 'Do not contact' &&
        !hasCommercialSuppression(
          lead.email,
          all.filter((row) => row.kind === 'suppression'),
          all.filter((row) => row.kind === 'contact'),
        ),
      'Commercial lead unavailable or restricted.',
      403,
    )
    requireValue(
      lead.opportunityId === value.opportunityId,
      'The sponsor task must use this lead’s linked opportunity.',
      409,
    )
    const offer = getInquiryOffer(
      registry as CommercialOfferRegistry,
      lead.offerId || '',
      { preview: true },
    )
    requireValue(
      offer &&
        offer.id === lead.offerId &&
        offer.ownerBrand === 'TEE' &&
        offer.serviceId === 'sponsorship' &&
        offer.status === 'approved' &&
        lead.offerSnapshot?.id === offer.id,
      'Current canonical Empire sponsor offer required.',
      409,
    )
    requireValue(
      sponsorTerms(lead.offerSnapshot) ===
        sponsorTerms(offer as unknown as Record<string, unknown>),
      'Sponsor scope or price changed; a new reviewed offer/proposal snapshot is required.',
      409,
    )
    const [latest] = await tx
      .select()
      .from(sponsorEvents)
      .where(eq(sponsorEvents.taskId, value.taskId))
      .orderBy(desc(sponsorEvents.revision))
      .limit(1)
    requireValue(
      (latest?.revision || 0) === value.revision &&
        (!latest ||
          (latest.leadId === value.leadId &&
            latest.opportunityId === value.opportunityId &&
            latest.canonicalOfferId === offer.id)),
      'Sponsor task changed or stale revision.',
      409,
    )
    requireValue(
      !latest
        ? value.state === 'draft'
        : latest.state === 'draft'
          ? ['draft', 'approved', 'cancelled'].includes(value.state)
          : latest.state === 'approved'
            ? ['completed', 'cancelled'].includes(value.state)
            : false,
      'Sponsor task requires draft review then approval before completion.',
      409,
    )
    if (latest?.state === 'approved')
      requireValue(
        latest.payload.deliverable === value.deliverable &&
          latest.payload.dueAt === value.dueAt &&
          sponsorTerms(
            latest.payload.offerSnapshot as Record<string, unknown>,
          ) === sponsorTerms(lead.offerSnapshot),
        'Approved sponsor scope is immutable; create a new reviewed task.',
        409,
      )
    verifyCommercialMilestone(
      actor,
      all as unknown as FoundationRecord[],
      lead.email,
      'Closed Won',
      value.opportunityId,
    )
    await tx.insert(sponsorEvents).values({
      ...value,
      revision: value.revision + 1,
      canonicalOfferId: offer.id,
      actorId,
      payloadHash: productDigest(value),
      payload: {
        deliverable: value.deliverable,
        dueAt: value.dueAt,
        evidence: value.evidence,
        offerSnapshot: {
          ...offer,
          registryVersion: registry.registryVersion,
        },
        fulfillmentIsEvidenceOnly: true,
      },
    })
    return {
      ok: true,
      taskId: value.taskId,
      revision: value.revision + 1,
      state: value.state,
    }
  })
}
export async function recordProductLicense(
  actorId: string,
  input: unknown,
  storage: ProductStorage,
) {
  productFields(input, [
    'entitlementId',
    'decision',
    'termsVersion',
    'evidence',
    'validFrom',
    'validUntil',
    'previousLicenseId',
    'idempotencyKey',
  ])
  requireValue(
    uuid(input.entitlementId) &&
      uuid(input.idempotencyKey) &&
      (input.previousLicenseId === null || uuid(input.previousLicenseId)) &&
      (input.decision === 'approved' || input.decision === 'revoked'),
    'Valid license decision required.',
  )
  const validFrom =
      input.decision === 'approved' ? instant(input.validFrom) : null,
    validUntil =
      input.decision === 'approved' ? instant(input.validUntil) : null
  requireValue(
    input.decision === 'approved'
      ? validUntil!.getTime() > validFrom!.getTime()
      : input.validFrom === null && input.validUntil === null,
    'Finite approved term or explicit revocation required.',
  )
  const value = {
    entitlementId: input.entitlementId as string,
    decision: input.decision,
    termsVersion: cleanText(input.termsVersion, 120, true),
    evidence: evidence(input.evidence),
    validFrom,
    validUntil,
    previousLicenseId: input.previousLicenseId as string | null,
    idempotencyKey: input.idempotencyKey as string,
  }
  const fingerprint = productDigest({
    ...value,
    validFrom: validFrom?.toISOString() || null,
    validUntil: validUntil?.toISOString() || null,
  })
  return locked(async (tx) => {
    await owner(tx, actorId)
    const [prior] = await tx
      .select()
      .from(licenses)
      .where(eq(licenses.idempotencyKey, value.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === fingerprint,
        'License decision reference reused.',
        409,
      )
      return { ok: true, id: prior.id, decision: prior.decision }
    }
    const [grant] = await tx
      .select()
      .from(entitlements)
      .where(eq(entitlements.id, value.entitlementId))
    requireValue(grant, 'Entitlement unavailable.', 404)
    const history = await tx
      .select()
      .from(licenses)
      .where(eq(licenses.entitlementId, grant.id))
    if (value.decision === 'approved') {
      requireValue(
        !history.some((row) => row.decision === 'revoked') &&
          !(await productOrderRevoked(tx, grant.orderId)),
        'Revoked entitlement cannot be renewed.',
        403,
      )
      const { offer } = await availableProductVersion(
        tx,
        grant.versionId,
        storage,
      )
      requireValue(
        offer.revenueType === 'license',
        'Explicit institutional license offer required.',
        409,
      )
      await usableProductEntitlement(
        tx,
        grant,
        storage,
        Date.now(),
        undefined,
        true,
      )
      const previous = history
        .filter((row) => row.decision === 'approved')
        .sort(
          (a, b) =>
            b.validUntil!.getTime() - a.validUntil!.getTime() ||
            a.id.localeCompare(b.id),
        )[0]
      requireValue(
        previous
          ? value.previousLicenseId === previous.id &&
              previous.versionId === grant.versionId &&
              validFrom!.getTime() >= previous.validUntil!.getTime()
          : value.previousLicenseId === null,
        'Renewal must follow the latest exact-version term without overlap.',
        409,
      )
      requireValue(
        validFrom!.getTime() >= Date.now() - 60_000,
        'New license terms cannot be backdated.',
        409,
      )
    }
    const [created] = await tx
      .insert(licenses)
      .values({
        ...value,
        versionId: grant.versionId,
        actorId,
        payloadHash: fingerprint,
      })
      .returning()
    return { ok: true, id: created.id, decision: created.decision }
  })
}
export async function issueProductLicenseCapability(
  actorId: string,
  input: unknown,
  storage: ProductStorage,
  secret: string | undefined,
  now = Date.now(),
) {
  productFields(input, ['licenseId'])
  requireValue(uuid(input.licenseId), 'License identifier required.')
  return locked(async (tx) => {
    await owner(tx, actorId)
    const [license] = await tx
      .select()
      .from(licenses)
      .where(eq(licenses.id, input.licenseId as string))
    requireValue(license, 'License unavailable.', 404)
    const [grant] = await tx
      .select()
      .from(entitlements)
      .where(eq(entitlements.id, license.entitlementId))
    requireValue(grant, 'Entitlement unavailable.', 404)
    await usableProductEntitlement(tx, grant, storage, now, license.id)
    const active = await requireLicenseAccess(
      tx,
      grant.id,
      grant.versionId,
      now,
      license.id,
    )
    const token = productCapability(
        secret,
        'license:' + license.id + ':' + grant.id,
      ),
      hash = productHash(token)
    const [prior] = await tx
      .select()
      .from(licenseTokens)
      .where(eq(licenseTokens.licenseEventId, license.id))
    if (prior)
      requireValue(
        prior.hash === hash &&
          prior.expiresAt.getTime() > now &&
          prior.used < prior.maximum,
        'License capability expired or exhausted; new owner review required.',
        403,
      )
    const expiresAt =
      prior?.expiresAt ||
      new Date(Math.min(now + 15 * 60 * 1000, active.validUntil!.getTime()))
    if (!prior)
      await tx.insert(licenseTokens).values({
        hash,
        licenseEventId: license.id,
        entitlementId: grant.id,
        expiresAt,
      })
    return {
      ok: true,
      token,
      expiresAt: expiresAt.toISOString(),
      maximumDownloads: 3,
    }
  })
}
export async function sponsorFulfillmentReport(actorId: string) {
  return locked(async (tx) => {
    await owner(tx, actorId)
    const rows = await tx
      .select()
      .from(sponsorEvents)
      .orderBy(desc(sponsorEvents.revision))
    const latest = new Map<string, (typeof rows)[number]>()
    for (const row of rows)
      if (!latest.has(row.taskId)) latest.set(row.taskId, row)
    return {
      mode: 'synthetic-reconciliation',
      tasks: [...latest.values()],
      publishedOrSent: false,
    }
  })
}
