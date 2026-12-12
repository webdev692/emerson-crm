import { eq } from 'drizzle-orm'
import { commercialProductLicenseEvents as licenses } from '../../../db/schema'
import type { CommercialTx } from './commercial-newsletter.mts'
import { requireValue } from './commercial-protocol.mts'

/** A license is an explicit finite approval, never inferred from a payment. */
export async function requireLicenseAccess(
  tx: CommercialTx,
  entitlementId: string,
  versionId: string,
  now: number,
  licenseId?: string,
) {
  const rows = await tx
    .select()
    .from(licenses)
    .where(eq(licenses.entitlementId, entitlementId))
  requireValue(
    !rows.some((row) => row.decision === 'revoked'),
    'License access was revoked; owner review required.',
    403,
  )
  const eligible = rows.filter(
    (row) =>
      row.decision === 'approved' &&
      row.versionId === versionId &&
      (!licenseId || row.id === licenseId) &&
      row.validFrom &&
      row.validUntil &&
      row.validFrom.getTime() <= now &&
      row.validUntil.getTime() > now,
  )
  requireValue(
    eligible.length > 0,
    'Explicit active finite license terms are required.',
    403,
  )
  return eligible.sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0]!
}
