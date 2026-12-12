import { randomUUID } from 'node:crypto'
import { and, desc, eq, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  members,
  commercialProductVersions as versions,
  commercialProductReleases as releases,
  commercialProductOrders as orders,
  commercialProductSessions as sessions,
  commercialProductEvents as events,
  commercialProductEntitlements as entitlements,
  commercialProductDownloadTokens as tokens,
  commercialLicenseDownloadTokens as licenseTokens,
} from '../../../db/schema'
import type { CommercialTx } from './commercial-newsletter.mts'
import { cleanText, requireValue, uuid } from './commercial-protocol.mts'
import {
  productFields,
  productIdValid,
  productVersionValid,
  parseProductMetadata,
  productDigest,
  productHash,
  productKey,
  productCapability,
  requireProductToken,
  equalProductHash,
  verifyProductBytes,
  parseProductSelector,
} from './commercial-product-protocol.mts'
import type { ProductStorage } from './commercial-product-storage.mts'
import registry from './commercial-offer-registry.json'
import {
  getInquiryOffer,
  type CommercialOfferRegistry,
} from './commercial-offer-registry.mjs'
import type {
  VerifiedProductPayment,
  ProductCheckoutOrder,
} from './commercial-product-stripe.mts'

import { requireLicenseAccess } from './commercial-license-policy.mts'
import {
  requireProductReviewBinding,
  requireProductReleaseReview,
} from './commercial-product-review.mts'

type Version = typeof versions.$inferSelect
const locked = async <T,>(run: (tx: CommercialTx) => Promise<T>) =>
  database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    return run(tx)
  })
async function productOwner(tx: CommercialTx, id: string) {
  const [actor] = await tx.select().from(members).where(eq(members.id, id))
  requireValue(
    actor && actor.active && actor.role === 'owner',
    'Current owner authority required.',
    403,
  )
  return actor
}
function currentProductOffer(version: Version) {
  requireProductReleaseReview(version)
  const offer = getInquiryOffer(
    registry as CommercialOfferRegistry,
    version.productId,
    { preview: true },
  )
  requireValue(
    offer &&
      offer.id === version.productId &&
      offer.ownerBrand === version.ownerBrand &&
      offer.status === 'approved' &&
      offer.existingPublicCatalog !== true &&
      offer.revenueType !== 'existing_registration' &&
      offer.revenueType !== 'alias',
    'Product is not approved for delivery.',
    404,
  )
  const m = version.metadata
  requireValue(
    m.sourceStatus === 'approved' &&
      m.publicApproved === true &&
      m.downloadApproved === true &&
      !m.internalOnly &&
      m.liveCheckoutEnabled === false &&
      m.standaloneComponentLicenseGranted === false,
    'Product is not approved for delivery.',
    404,
  )
  return offer
}
export async function availableProductVersion(
  tx: CommercialTx,
  id: string,
  storage: ProductStorage,
) {
  const [version] = await tx.select().from(versions).where(eq(versions.id, id))
  requireValue(
    version && version.storageScope === storage.scope,
    'Product version unavailable in this isolated deployment.',
    404,
  )
  const offer = currentProductOffer(version)
  const [release] = await tx
    .select()
    .from(releases)
    .where(eq(releases.versionId, id))
    .orderBy(desc(releases.revision))
    .limit(1)
  requireValue(
    release?.decision === 'approved',
    'Product version has not been released.',
    404,
  )
  return { version, offer }
}
async function privateBytes(version: Version, storage: ProductStorage) {
  requireValue(
    version.storageScope === storage.scope,
    'Private storage deployment mismatch.',
    503,
  )
  const bytes = await storage.get(
    productKey(version.id, version.metadata.sha256),
  )
  requireValue(bytes, 'Private file is unavailable.', 503)
  verifyProductBytes(bytes, version.metadata)
  return {
    bytes,
    filename: version.metadata.filename,
    mimeType: version.metadata.mimeType,
  }
}
export async function productOrderRevoked(tx: CommercialTx, id: string) {
  const rows = await tx.select().from(events).where(eq(events.orderId, id))
  return rows.some((row) => row.kind === 'refund' || row.kind === 'cancel')
}
export async function registerProductVersion(
  actorId: string,
  input: unknown,
  storage: ProductStorage,
) {
  productFields(input, [
    'productId',
    'version',
    'title',
    'ownerBrand',
    'metadata',
  ])
  requireValue(
    productIdValid(input.productId) && productVersionValid(input.version),
    'Valid product/version required.',
  )
  const value = {
    productId: input.productId,
    version: input.version,
    title: cleanText(input.title, 160, true),
    ownerBrand: cleanText(input.ownerBrand, 20, true),
    metadata: parseProductMetadata(input.metadata),
    storageScope: storage.scope,
  }
  requireValue(
    ['HELENA', 'DARIN', 'TEE', 'TEA', 'EPDG'].includes(value.ownerBrand),
    'Known owner brand required.',
  )
  requireValue(
    !value.metadata.includedAssetOfferIds.includes(value.productId),
    'A package cannot include itself.',
  )
  requireProductReviewBinding(value)
  return locked(async (tx) => {
    await productOwner(tx, actorId)
    const [prior] = await tx
      .select()
      .from(versions)
      .where(
        and(
          eq(versions.productId, value.productId),
          eq(versions.version, value.version),
        ),
      )
    if (prior) {
      const {
        id: _id,
        registeredBy: _actor,
        createdAt: _created,
        ...immutable
      } = prior
      void _id
      void _actor
      void _created
      requireValue(
        productDigest(immutable) === productDigest(value),
        'Product versions are immutable; register a new version.',
        409,
      )
      return { ok: true, id: prior.id, status: 'not-released' }
    }
    const [created] = await tx
      .insert(versions)
      .values({ ...value, registeredBy: actorId })
      .returning()
    return { ok: true, id: created.id, status: 'not-released' }
  })
}
export async function uploadProductVersion(
  actorId: string,
  id: string,
  bytes: Uint8Array,
  storage: ProductStorage,
) {
  requireValue(uuid(id), 'Version identifier required.')
  return locked(async (tx) => {
    await productOwner(tx, actorId)
    const [version] = await tx
      .select()
      .from(versions)
      .where(eq(versions.id, id))
    requireValue(
      version && version.storageScope === storage.scope,
      'Version unavailable.',
      404,
    )
    verifyProductBytes(bytes, version.metadata)
    await storage.put(productKey(version.id, version.metadata.sha256), bytes)
    await privateBytes(version, storage)
    return { ok: true, status: 'private-staged-not-released' }
  })
}
export async function releaseProductVersion(
  actorId: string,
  input: unknown,
  storage: ProductStorage,
) {
  productFields(input, ['versionId', 'decision', 'evidence', 'idempotencyKey'])
  requireValue(
    uuid(input.versionId) &&
      uuid(input.idempotencyKey) &&
      typeof input.decision === 'string' &&
      ['approved', 'revoked'].includes(input.decision),
    'Valid release decision required.',
  )
  const value = {
    versionId: input.versionId as string,
    decision: String(input.decision),
    evidence: cleanText(input.evidence, 1000, true),
    idempotencyKey: input.idempotencyKey as string,
  }
  requireValue(
    /^https:\/\/[^\s]+$/.test(value.evidence),
    'Approved review evidence reference required.',
  )
  return locked(async (tx) => {
    await productOwner(tx, actorId)
    const [prior] = await tx
      .select()
      .from(releases)
      .where(eq(releases.idempotencyKey, value.idempotencyKey))
    if (prior) {
      requireValue(
        prior.payloadHash === productDigest(value),
        'Release reference reused.',
        409,
      )
      return { ok: true, decision: prior.decision }
    }
    const [version] = await tx
      .select()
      .from(versions)
      .where(eq(versions.id, value.versionId))
    requireValue(
      version && version.storageScope === storage.scope,
      'Version unavailable.',
      404,
    )
    if (value.decision === 'approved') {
      currentProductOffer(version)
      await privateBytes(version, storage)
    }
    const [latest] = await tx
      .select()
      .from(releases)
      .where(eq(releases.versionId, version.id))
      .orderBy(desc(releases.revision))
      .limit(1)
    await tx.insert(releases).values({
      ...value,
      revision: (latest?.revision || 0) + 1,
      actorId,
      payloadHash: productDigest(value),
    })
    return { ok: true, decision: value.decision }
  })
}
export async function productSessionForOrder(orderId: string) {
  requireValue(uuid(orderId), 'Valid product order required.', 400)
  const [session] = await database()
    .select()
    .from(sessions)
    .where(eq(sessions.orderId, orderId))
  requireValue(session, 'Payment session is not bound yet.', 503)
  return session.id
}
export async function createProductCheckout(
  actorId: string,
  input: unknown,
  storage: ProductStorage,
  secret: string | undefined,
  createCheckout: (
    order: ProductCheckoutOrder,
    idempotencyKey: string,
  ) => Promise<{ id: string; accountId: string; url: string }>,
  now = Date.now(),
) {
  productFields(input, ['productId', 'version', 'idempotencyKey', 'email'])
  requireValue(
    productIdValid(input.productId) &&
      productVersionValid(input.version) &&
      uuid(input.idempotencyKey),
    'Valid product order required.',
  )
  const email = cleanText(input.email, 254, true).toLowerCase()
  requireValue(
    /^[^\s@]+@[^\s@]+\.invalid$/.test(email),
    'Synthetic customer address required.',
  )
  const customerHash = productHash(
    productCapability(secret, 'customer:' + email),
  )
  const fingerprint = productDigest({
    productId: input.productId,
    version: input.version,
    idempotencyKey: input.idempotencyKey,
    customerHash,
  })
  const prepared = await locked(async (tx) => {
    await productOwner(tx, actorId)
    const [version] = await tx
      .select()
      .from(versions)
      .where(
        and(
          eq(versions.productId, input.productId as string),
          eq(versions.version, input.version as string),
        ),
      )
    requireValue(version, 'Product version unavailable.', 404)
    const { offer } = await availableProductVersion(tx, version.id, storage)
    requireValue(
      offer.price.kind === 'fixed' &&
        Number.isSafeInteger(offer.price.amountMinor) &&
        Number(offer.price.amountMinor) > 0 &&
        offer.revenueType !== 'non_revenue',
      'Only approved paid parent products can create test orders.',
      409,
    )
    await privateBytes(version, storage)
    const [prior] = await tx
      .select()
      .from(orders)
      .where(eq(orders.idempotencyKey, input.idempotencyKey as string))
    if (prior) {
      requireValue(
        prior.payloadHash === fingerprint,
        'Order reference reused.',
        409,
      )
      return { order: prior, version }
    }
    const id = randomUUID(),
      claim = productCapability(secret, 'claim:' + id)
    const [order] = await tx
      .insert(orders)
      .values({
        id,
        versionId: version.id,
        customerHash,
        idempotencyKey: input.idempotencyKey as string,
        payloadHash: fingerprint,
        amountMinor: offer.price.amountMinor as number,
        currency: offer.price.currency,
        offerSnapshot: { ...offer, registryVersion: registry.registryVersion },
        claimHash: productHash(claim),
        claimExpiresAt: new Date(now + 60 * 60 * 1000),
      })
      .returning()
    return { order, version }
  })
  const { order, version } = prepared
  requireValue(
    order.claimExpiresAt.getTime() > now,
    'Order claim expired; owner review required.',
    403,
  )
  const session = await createCheckout(
    {
      id: order.id,
      productId: version.productId,
      version: version.version,
      title: version.title,
      amountMinor: order.amountMinor,
      currency: order.currency,
      customerHash: order.customerHash,
    },
    order.id,
  )
  await locked(async (tx) => {
    await productOwner(tx, actorId)
    await availableProductVersion(tx, version.id, storage)
    requireValue(
      !(await productOrderRevoked(tx, order.id)),
      'Order was revoked.',
      403,
    )
    const [existing] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.orderId, order.id))
    if (existing)
      requireValue(
        existing.id === session.id && existing.accountId === session.accountId,
        'Payment session mismatch.',
        409,
      )
    else
      await tx.insert(sessions).values({
        id: session.id,
        orderId: order.id,
        accountId: session.accountId,
      })
  })
  const token = productCapability(secret, 'claim:' + order.id)
  requireValue(
    equalProductHash(productHash(token), order.claimHash),
    'Claim key changed; owner recovery required.',
    503,
  )
  return {
    ok: true,
    mode: 'stripe-test',
    orderReference: order.id,
    checkoutUrl: session.url,
    token,
    expiresAt: order.claimExpiresAt.toISOString(),
  }
}
export async function recordVerifiedProductPayment(
  receipt: VerifiedProductPayment,
  storage: ProductStorage,
) {
  return locked(async (tx) => {
    requireValue(
      receipt.livemode === false,
      'Live payment events are disabled.',
      403,
    )
    const [prior] = await tx
      .select()
      .from(events)
      .where(eq(events.providerEventId, receipt.eventId))
    if (prior)
      requireValue(
        prior.payloadHash === receipt.rawHash,
        'Provider event changed on replay.',
        409,
      )
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, receipt.orderId))
    const [session] = await tx
      .select()
      .from(sessions)
      .where(eq(sessions.orderId, receipt.orderId))
    const [version] = order
      ? await tx.select().from(versions).where(eq(versions.id, order.versionId))
      : []
    requireValue(
      order &&
        session &&
        version &&
        order.mode === 'stripe-test' &&
        session.id === receipt.sessionId &&
        session.accountId === receipt.accountId &&
        order.customerHash === receipt.customerHash &&
        version.productId === receipt.productId &&
        version.version === receipt.version &&
        order.currency === receipt.currency,
      'Verified payment does not match the stored test order.',
      409,
    )
    requireValue(
      Number.isSafeInteger(receipt.amountMinor) &&
        receipt.amountMinor >= 0 &&
        receipt.amountMinor <= order.amountMinor &&
        Number.isSafeInteger(receipt.grossPaidMinor) &&
        receipt.grossPaidMinor >= 0 &&
        receipt.grossPaidMinor <= order.amountMinor &&
        (receipt.kind === 'cancel'
          ? receipt.grossPaidMinor === 0
          : receipt.grossPaidMinor === order.amountMinor) &&
        (receipt.kind !== 'paid' ||
          receipt.amountMinor === order.amountMinor) &&
        (receipt.kind !== 'refund' || receipt.amountMinor > 0),
      'Verified payment amount mismatch.',
      409,
    )
    const semanticHash = productDigest({
      orderId: order.id,
      sessionId: session.id,
      kind: receipt.kind,
      amountMinor: receipt.amountMinor,
      grossPaidMinor: receipt.grossPaidMinor,
      currency: receipt.currency,
      paymentIntentId: receipt.paymentIntentId,
      customerHash: receipt.customerHash,
    })
    const [economic] = await tx
      .select()
      .from(events)
      .where(eq(events.economicKey, receipt.economicKey))
    if (economic) {
      requireValue(
        economic.details.semanticHash === semanticHash,
        'Conflicting duplicate economic event.',
        409,
      )
      if (!prior)
        await tx.insert(events).values({
          orderId: order.id,
          versionId: version.id,
          providerEventId: receipt.eventId,
          payloadHash: receipt.rawHash,
          kind: 'duplicate-event',
          details: { of: receipt.economicKey, semanticHash },
        })
      return { ok: true, duplicate: true }
    }
    const revoked = await productOrderRevoked(tx, order.id)
    let withholdingReason = revoked ? 'refund-or-cancellation' : ''
    if (receipt.kind === 'paid' && !revoked) {
      try {
        await availableProductVersion(tx, version.id, storage)
      } catch (error) {
        if (
          error &&
          typeof error === 'object' &&
          'status' in error &&
          error.status === 404
        )
          withholdingReason = 'release-unavailable'
        else throw error
      }
    }
    const fulfilled = receipt.kind === 'paid' && !withholdingReason
    await tx.insert(events).values({
      orderId: order.id,
      versionId: version.id,
      providerEventId: prior ? null : receipt.eventId,
      economicKey: receipt.economicKey,
      payloadHash: receipt.rawHash,
      kind: receipt.kind,
      amountMinor: receipt.amountMinor,
      details: {
        semanticHash,
        paymentIntentId: receipt.paymentIntentId,
        currency: receipt.currency,
        grossPaidMinor: receipt.grossPaidMinor,
        mode: 'stripe-test',
        withholdingReason,
        ...(prior ? { sourceProviderEventId: receipt.eventId } : {}),
        fulfilled,
      },
    })
    if (fulfilled)
      await tx
        .insert(entitlements)
        .values({
          orderId: order.id,
          versionId: version.id,
          customerHash: order.customerHash,
          includedAssetOfferIds: version.metadata.includedAssetOfferIds,
        })
        .onConflictDoNothing()
    return { ok: true, fulfilled }
  })
}
export async function usableProductEntitlement(
  tx: CommercialTx,
  entitlement: typeof entitlements.$inferSelect,
  storage: ProductStorage,
  now = Date.now(),
  licenseId?: string,
  approvingNewTerms = false,
) {
  const [order] = await tx
    .select()
    .from(orders)
    .where(eq(orders.id, entitlement.orderId))
  requireValue(
    order &&
      order.mode === 'stripe-test' &&
      order.customerHash === entitlement.customerHash &&
      order.versionId === entitlement.versionId &&
      entitlement.scope === 'parent-package-only' &&
      !(await productOrderRevoked(tx, order.id)),
    'Download entitlement is revoked or invalid.',
    403,
  )
  const receipts = await tx
    .select()
    .from(events)
    .where(eq(events.orderId, order.id))
  requireValue(
    receipts.some(
      (row) => row.kind === 'paid' && row.amountMinor === order.amountMinor,
    ),
    'Server-confirmed payment required.',
    409,
  )
  const available = await availableProductVersion(
    tx,
    entitlement.versionId,
    storage,
  )
  const licenseRequired =
    order.offerSnapshot.revenueType === 'license' ||
    available.offer.revenueType === 'license'
  if (licenseRequired && !approvingNewTerms)
    await requireLicenseAccess(
      tx,
      entitlement.id,
      entitlement.versionId,
      now,
      licenseId,
    )
  return { ...available, licenseRequired }
}
export async function claimProductDownloads(
  input: unknown,
  storage: ProductStorage,
  secret: string | undefined,
  now = Date.now(),
) {
  productFields(input, ['token'])
  requireProductToken(input.token)
  const claim = input.token
  return locked(async (tx) => {
    const [licenseToken] = await tx
      .select()
      .from(licenseTokens)
      .where(eq(licenseTokens.hash, productHash(claim)))
    if (licenseToken) {
      requireValue(
        licenseToken.expiresAt.getTime() > now &&
          licenseToken.used < licenseToken.maximum,
        'License capability expired or exhausted.',
        403,
      )
      const [grant] = await tx
        .select()
        .from(entitlements)
        .where(eq(entitlements.id, licenseToken.entitlementId))
      requireValue(grant, 'License entitlement unavailable.', 403)
      const { version } = await usableProductEntitlement(
        tx,
        grant,
        storage,
        now,
        licenseToken.licenseEventId,
      )
      return {
        ok: true,
        status: 'ready',
        downloads: [
          {
            productId: version.productId,
            version: version.version,
            title: version.title,
            token: claim,
            expiresAt: licenseToken.expiresAt.toISOString(),
          },
        ],
      }
    }
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.claimHash, productHash(claim)))
    requireValue(
      order && order.claimExpiresAt.getTime() > now,
      'Order capability is invalid or expired.',
      403,
    )
    requireValue(
      !(await productOrderRevoked(tx, order.id)),
      'Order entitlement was revoked.',
      403,
    )
    const grants = await tx
      .select()
      .from(entitlements)
      .where(eq(entitlements.orderId, order.id))
    requireValue(
      grants.length > 0 && grants.length <= 20,
      'Server-confirmed payment is pending.',
      409,
    )
    const downloads = []
    for (const grant of grants) {
      const { version, licenseRequired } = await usableProductEntitlement(
        tx,
        grant,
        storage,
        now,
      )
      requireValue(
        !licenseRequired,
        'Owner-issued exact-term license capability required.',
        403,
      )
      const token = productCapability(
        secret,
        'download:' + claim + ':' + grant.id,
      )
      const [prior] = await tx
        .select()
        .from(tokens)
        .where(eq(tokens.entitlementId, grant.id))
      let expiresAt = prior?.expiresAt
      if (prior) {
        requireValue(
          equalProductHash(prior.hash, productHash(token)) &&
            prior.expiresAt.getTime() > now &&
            prior.used < prior.maximum,
          'Download capability expired or exhausted.',
          403,
        )
      } else {
        expiresAt = new Date(
          Math.min(now + 15 * 60 * 1000, order.claimExpiresAt.getTime()),
        )
        await tx.insert(tokens).values({
          hash: productHash(token),
          entitlementId: grant.id,
          expiresAt,
        })
      }
      downloads.push({
        productId: version.productId,
        version: version.version,
        title: version.title,
        token,
        expiresAt: expiresAt!.toISOString(),
      })
    }
    return { ok: true, status: 'ready', downloads }
  })
}
export async function redeemProductDownload(
  input: unknown,
  storage: ProductStorage,
  now = Date.now(),
) {
  productFields(input, ['token', 'productId', 'version'])
  requireProductToken(input.token)
  requireValue(
    productIdValid(input.productId) && productVersionValid(input.version),
    'Valid product/version required.',
  )
  return locked(async (tx) => {
    const hash = productHash(input.token as string)
    const [regularToken] = await tx
      .select()
      .from(tokens)
      .where(eq(tokens.hash, hash))
    const [licenseToken] = regularToken
      ? []
      : await tx
          .select()
          .from(licenseTokens)
          .where(eq(licenseTokens.hash, hash))
    const token = regularToken || licenseToken
    requireValue(
      token && token.expiresAt.getTime() > now && token.used < token.maximum,
      'Download capability is invalid, expired or exhausted.',
      403,
    )
    const [grant] = await tx
      .select()
      .from(entitlements)
      .where(eq(entitlements.id, token.entitlementId))
    requireValue(grant, 'Download capability is invalid.', 403)
    const { version, licenseRequired } = await usableProductEntitlement(
      tx,
      grant,
      storage,
      now,
      licenseToken?.licenseEventId,
    )
    requireValue(
      !licenseRequired || !!licenseToken,
      'Exact-term license capability required.',
      403,
    )
    requireValue(
      version.productId === input.productId &&
        version.version === input.version,
      'Capability does not grant this product version.',
      403,
    )
    const file = await privateBytes(version, storage)
    if (licenseToken)
      await tx
        .update(licenseTokens)
        .set({ used: token.used + 1 })
        .where(eq(licenseTokens.hash, token.hash))
    else
      await tx
        .update(tokens)
        .set({ used: token.used + 1 })
        .where(eq(tokens.hash, token.hash))
    await tx.insert(events).values({
      orderId: grant.orderId,
      versionId: version.id,
      payloadHash: productDigest({
        entitlementId: grant.id,
        redemption: token.used + 1,
      }),
      kind: 'download',
      details: { entitlementId: grant.id, redemption: token.used + 1 },
    })
    return file
  })
}
export async function freeProductDownload(
  input: unknown,
  storage: ProductStorage,
) {
  const selector = parseProductSelector(input)
  return locked(async (tx) => {
    const [version] = await tx
      .select()
      .from(versions)
      .where(
        and(
          eq(versions.productId, selector.productId),
          eq(versions.version, selector.version),
        ),
      )
    requireValue(version, 'Approved free resource unavailable.', 404)
    const { offer } = await availableProductVersion(tx, version.id, storage)
    requireValue(
      offer.price.kind === 'free' &&
        offer.price.amountMinor === 0 &&
        offer.revenueType !== 'license',
      'This resource requires a paid entitlement.',
      403,
    )
    const file = await privateBytes(version, storage)
    await tx.insert(events).values({
      versionId: version.id,
      payloadHash: productHash(version.id),
      kind: 'anonymous-free-download',
      details: { contactDataCollected: false, newsletterRequired: false },
    })
    return file
  })
}
export async function productPaymentReport(actorId: string) {
  return locked(async (tx) => {
    await productOwner(tx, actorId)
    const allOrders = await tx.select().from(orders),
      allEvents = await tx.select().from(events)
    const totals = new Map<
      string,
      {
        currency: string
        grossTestReceiptsMinor: number
        cumulativeTestRefundsMinor: number
        externalParentPaymentCount: number
      }
    >()
    for (const order of allOrders) {
      const row = totals.get(order.currency) || {
        currency: order.currency,
        grossTestReceiptsMinor: 0,
        cumulativeTestRefundsMinor: 0,
        externalParentPaymentCount: 0,
      }
      const receipts = allEvents.filter((event) => event.orderId === order.id)
      const gross = Math.max(
        0,
        ...receipts.map((event) => Number(event.details.grossPaidMinor) || 0),
      )
      if (gross > 0) {
        row.grossTestReceiptsMinor += gross
        row.externalParentPaymentCount++
      }
      row.cumulativeTestRefundsMinor += Math.max(
        0,
        ...receipts
          .filter((event) => event.kind === 'refund')
          .map((event) => event.amountMinor),
      )
      totals.set(order.currency, row)
    }
    return {
      mode: 'stripe-test',
      providerTesting: 'blocked; local signed fixtures only',
      liveFinancialTotalsIncluded: false,
      recognizedExternalRevenueMinor: null,
      componentExternalRevenueMinor: 0,
      currencies: [...totals.values()],
    }
  })
}
