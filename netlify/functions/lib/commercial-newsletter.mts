import { randomBytes, createHash } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { database } from '../../../db/index'
import {
  commercialSubscriptions,
  commercialTokens,
  commercialLifecycleEvents,
  records,
} from '../../../db/schema'
import {
  requireValue,
  plainObject,
  uuid,
  cleanText,
  parsePreferences,
  type Capture,
} from './commercial-protocol.mts'
import { hasCommercialSuppression } from './commercial-suppression.mts'
import { canWriteCommercial } from '../../../src/lib/commercial'
import { members } from '../../../db/schema'
export type CommercialTx = Parameters<
  Parameters<ReturnType<typeof database>['transaction']>[0]
>[0]
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export async function captureNewsletter(
  tx: CommercialTx,
  input: Capture,
  suppressed: boolean,
) {
  if (!input.newsletterConsent) return
  const [existing] = await tx
    .select()
    .from(commercialSubscriptions)
    .where(eq(commercialSubscriptions.email, input.email))
  if (existing) return existing
  const [subscription] = await tx
    .insert(commercialSubscriptions)
    .values({
      email: input.email,
      status: suppressed ? 'suppressed' : 'pending-confirmation',
      preferences: input.preferences,
      privacyVersion: input.privacyVersion,
    })
    .returning()
  await tx.insert(commercialLifecycleEvents).values({
    idempotencyKey: crypto.randomUUID(),
    payloadHash: hash(input.payloadHash),
    kind: 'newsletter-consent-recorded',
    payload: {
      subscriptionId: subscription.id,
      preferences: input.preferences,
      privacyVersion: input.privacyVersion,
    },
  })
  return subscription
}
export async function issueNewsletterToken(memberId: string, value: unknown) {
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) => ['subscriptionId', 'purpose'].includes(k)),
    'Unexpected newsletter token field.',
  )
  requireValue(
    uuid(value.subscriptionId) &&
      ['confirm', 'unsubscribe', 'preferences'].includes(String(value.purpose)),
    'Subscription reference and action required.',
  )
  const subscriptionId = value.subscriptionId as string,
    purpose = String(value.purpose)
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [member] = await tx
      .select()
      .from(members)
      .where(eq(members.id, memberId))
    requireValue(
      member && canWriteCommercial(member),
      'Commercial manager required.',
      403,
    )
    const [subscription] = await tx
      .select()
      .from(commercialSubscriptions)
      .where(eq(commercialSubscriptions.id, subscriptionId))
    requireValue(
      subscription && subscription.email.endsWith('.invalid'),
      'Synthetic subscription required.',
      404,
    )
    // No delivery provider exists. Return a capability only to an authenticated sandbox reviewer.
    const token = randomBytes(32).toString('base64url')
    const expiresAt = new Date(Date.now() + 3600000)
    await tx
      .insert(commercialTokens)
      .values({ hash: hash(token), subscriptionId, purpose, expiresAt })
    return {
      ok: true,
      token,
      purpose,
      expiresAt: expiresAt.toISOString(),
      delivery: 'not-sent-synthetic-review-only',
    }
  })
}
export async function actOnNewsletter(value: unknown) {
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) =>
      ['action', 'token', 'preferences'].includes(k),
    ),
    'Unexpected newsletter action field.',
  )
  requireValue(
    ['confirm', 'unsubscribe', 'preferences'].includes(String(value.action)),
    'Unknown newsletter action.',
  )
  const action = String(value.action),
    token = cleanText(value.token, 43, true)
  requireValue(
    /^[A-Za-z0-9_-]{43}$/.test(token),
    'Invalid or expired newsletter link.',
    400,
  )
  const preferences =
    action === 'preferences' ? parsePreferences(value.preferences) : undefined
  return database().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(7031926)`)
    const [capability] = await tx
      .select()
      .from(commercialTokens)
      .where(eq(commercialTokens.hash, hash(token)))
    requireValue(
      capability &&
        (capability.purpose === action ||
          (capability.purpose === 'preferences' && action === 'unsubscribe')) &&
        capability.expiresAt > new Date(),
      'Invalid or expired newsletter link.',
      400,
    )
    const [subscription] = await tx
      .select()
      .from(commercialSubscriptions)
      .where(eq(commercialSubscriptions.id, capability.subscriptionId))
    requireValue(subscription, 'Invalid or expired newsletter link.', 400)
    const suppression = hasCommercialSuppression(
      subscription.email,
      await tx.select().from(records).where(eq(records.kind, 'suppression')),
      await tx.select().from(records).where(eq(records.kind, 'contact')),
    )
    if (capability.usedAt) {
      requireValue(
        action === 'confirm' ||
          (action === 'unsubscribe' &&
            (suppression ||
              ['unsubscribed', 'suppressed'].includes(subscription.status))),
        'This preference link has already been used.',
        409,
      )
      return {
        ok: true,
        status: suppression ? 'suppressed' : subscription.status,
      }
    }
    const blocked =
      suppression ||
      ['suppressed', 'unsubscribed'].includes(subscription.status)
    const status =
      action === 'unsubscribe'
        ? 'unsubscribed'
        : blocked
          ? suppression
            ? 'suppressed'
            : subscription.status
          : action === 'confirm'
            ? 'confirmed'
            : subscription.status
    requireValue(
      action !== 'preferences' ||
        (!blocked && subscription.status === 'confirmed'),
      'Confirmed active subscription required to update preferences.',
      409,
    )
    await tx
      .update(commercialSubscriptions)
      .set({
        status,
        revision: subscription.revision + 1,
        ...(preferences ? { preferences } : {}),
        ...(action === 'confirm' && !blocked
          ? { confirmedAt: new Date() }
          : {}),
      })
      .where(eq(commercialSubscriptions.id, subscription.id))
    await tx
      .update(commercialTokens)
      .set({ usedAt: new Date() })
      .where(eq(commercialTokens.hash, capability.hash))
    await tx.insert(commercialLifecycleEvents).values({
      idempotencyKey: crypto.randomUUID(),
      payloadHash: hash(capability.hash + action),
      kind: `newsletter-${action}`,
      payload: {
        subscriptionId: subscription.id,
        status,
        ...(preferences ? { preferences } : {}),
      },
    })
    return { ok: true, status }
  })
}
