import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { ProductAssetMetadata } from '../../../db/schema'
import { cleanText, plainObject, requireValue } from './commercial-protocol.mts'
import { parseProductReleaseReview } from './commercial-product-review.mts'
export const productMaximumBytes = 4 * 1024 * 1024
export const productMimeTypes = [
  'application/pdf',
  'application/zip',
  'text/plain',
  'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
] as const
export const productIdValid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Z][A-Z0-9]{0,7}-[A-Z0-9]{1,16}-[0-9]{2,4}$/.test(value)
export const productVersionValid = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value)
export const productHash = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex')
export const productDigest = (value: unknown) =>
  productHash(
    JSON.stringify(value, (_key, item) =>
      item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(
            Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
          )
        : item,
    ),
  )
export const productKey = (id: string, sha256: string) =>
  `versions/${id}/${sha256}`
export function requireProductToken(value: unknown): asserts value is string {
  requireValue(
    typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value),
    'Valid download capability required.',
    403,
  )
}
export function productCapability(secret: string | undefined, purpose: string) {
  requireValue(
    secret && /^[A-Za-z0-9_-]{43,128}$/.test(secret),
    'Product capability configuration unavailable.',
    503,
  )
  return createHmac('sha256', secret).update(purpose).digest('base64url')
}
export function equalProductHash(a: string, b: string) {
  return (
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
  )
}
export function productFields(
  value: unknown,
  allowed: string[],
): asserts value is Record<string, unknown> {
  plainObject(value)
  requireValue(
    Object.keys(value).every((key) => allowed.includes(key)),
    'Unexpected product field.',
  )
}
export function parseProductSelector(value: unknown) {
  productFields(value, ['productId', 'version'])
  requireValue(
    productIdValid(value.productId) && productVersionValid(value.version),
    'Valid product and version required.',
  )
  return { productId: value.productId, version: value.version }
}
export function parseProductMetadata(value: unknown): ProductAssetMetadata {
  productFields(value, [
    'sourceRegistrySha256',
    'sourceStatus',
    'publicApproved',
    'downloadApproved',
    'liveCheckoutEnabled',
    'internalOnly',
    'filename',
    'sha256',
    'bytes',
    'mimeType',
    'includedAssetOfferIds',
    'standaloneComponentLicenseGranted',
    'review',
  ])
  requireValue(
    typeof value.sourceRegistrySha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(value.sourceRegistrySha256) &&
      typeof value.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(value.sha256),
    'Verified source and asset hashes required.',
  )
  requireValue(
    typeof value.sourceStatus === 'string' &&
      ['owner_review_draft', 'approved'].includes(value.sourceStatus) &&
      typeof value.publicApproved === 'boolean' &&
      typeof value.downloadApproved === 'boolean' &&
      typeof value.internalOnly === 'boolean' &&
      value.liveCheckoutEnabled === false &&
      value.standaloneComponentLicenseGranted === false,
    'Explicit source approval flags required; live checkout and standalone component grants are disabled.',
  )
  const filename = cleanText(value.filename, 120, true)
  requireValue(
    /^[A-Za-z0-9][A-Za-z0-9_. -]{0,119}$/.test(filename) &&
      !filename.includes('..'),
    'Safe attachment filename required.',
  )
  requireValue(
    Number.isSafeInteger(value.bytes) &&
      Number(value.bytes) > 0 &&
      Number(value.bytes) <= productMaximumBytes &&
      productMimeTypes.includes(
        value.mimeType as (typeof productMimeTypes)[number],
      ),
    'Bounded approved file type required.',
  )
  requireValue(
    Array.isArray(value.includedAssetOfferIds) &&
      value.includedAssetOfferIds.length <= 20 &&
      value.includedAssetOfferIds.every(productIdValid) &&
      new Set(value.includedAssetOfferIds).size ===
        value.includedAssetOfferIds.length,
    'Valid included asset references required.',
  )
  const extensions: Record<string, string> = {
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'text/plain': '.txt',
    'text/markdown': '.md',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      '.docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
      '.xlsx',
  }
  requireValue(
    filename.toLowerCase().endsWith(extensions[String(value.mimeType)]),
    'Attachment extension must match its approved type.',
  )
  if ('review' in value) parseProductReleaseReview(value.review)
  return { ...value, filename } as ProductAssetMetadata
}
export function verifyProductBytes(
  bytes: Uint8Array,
  metadata: ProductAssetMetadata,
) {
  requireValue(
    bytes.length === metadata.bytes &&
      bytes.length <= productMaximumBytes &&
      equalProductHash(productHash(bytes), metadata.sha256),
    'Private asset integrity verification failed.',
    503,
  )
  const start = Buffer.from(bytes.subarray(0, 8))
  if (metadata.mimeType === 'application/pdf')
    requireValue(
      start.toString('ascii').startsWith('%PDF-'),
      'Private asset signature mismatch.',
      503,
    )
  else if (
    metadata.mimeType.includes('zip') ||
    metadata.mimeType.includes('openxmlformats')
  )
    requireValue(
      start[0] === 0x50 &&
        start[1] === 0x4b &&
        [
          [3, 4],
          [5, 6],
          [7, 8],
        ].some((pair) => start[2] === pair[0] && start[3] === pair[1]),
      'Private asset signature mismatch.',
      503,
    )
  else {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      requireValue(false, 'Private asset text encoding mismatch.', 503)
    }
    requireValue(
      !bytes.includes(0),
      'Private asset text signature mismatch.',
      503,
    )
  }
}
