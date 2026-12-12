import type {
  ProductAssetMetadata,
  ProductReleaseReview,
} from '../../../db/schema'
import { plainObject, requireValue } from './commercial-protocol.mts'

const reviewKeys = [
  'productId',
  'version',
  'sha256',
  'sourceRegistrySha256',
  'ownerApproved',
  'rightsApproved',
  'accessibilityApproved',
  'qualityApproved',
  'identityApproved',
  'evidence',
  'darinApproved',
  'darinEvidence',
] as const
const approvalKeys = [
  'ownerApproved',
  'rightsApproved',
  'accessibilityApproved',
  'qualityApproved',
  'identityApproved',
  'darinApproved',
] as const

function evidenceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 500 || value.trim() !== value)
    return false
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      !!url.hostname &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash
    )
  } catch {
    return false
  }
}

export function parseProductReleaseReview(
  value: unknown,
): ProductReleaseReview {
  plainObject(value)
  requireValue(
    Object.keys(value).length === reviewKeys.length &&
      Object.keys(value).every((key) =>
        (reviewKeys as readonly string[]).includes(key),
      ),
    'Exact product review fields required.',
  )
  requireValue(
    typeof value.productId === 'string' &&
      /^[A-Z][A-Z0-9]{0,7}-[A-Z0-9]{1,16}-[0-9]{2,4}$/.test(value.productId) &&
      typeof value.version === 'string' &&
      /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value.version) &&
      ['sha256', 'sourceRegistrySha256'].every(
        (key) =>
          typeof value[key] === 'string' &&
          /^[a-f0-9]{64}$/.test(value[key] as string),
      ),
    'Review must identify an exact product, version and hashes.',
  )
  requireValue(
    approvalKeys.every((key) => typeof value[key] === 'boolean') &&
      evidenceUrl(value.evidence) &&
      (value.darinApproved
        ? evidenceUrl(value.darinEvidence)
        : value.darinEvidence === null),
    'Explicit review decisions and safe evidence references required.',
  )
  return value as ProductReleaseReview
}

type ReviewedVersion = {
  productId: string
  version: string
  ownerBrand: string
  metadata: ProductAssetMetadata
}

// Private drafts may be registered without a review. A supplied review cannot be
// copied to different bytes or a revised version, even before release.
export function requireProductReviewBinding(version: ReviewedVersion) {
  const review = version.metadata.review
  if (!review) return
  parseProductReleaseReview(review)
  requireValue(
    review.productId === version.productId &&
      review.version === version.version &&
      review.sha256 === version.metadata.sha256 &&
      review.sourceRegistrySha256 === version.metadata.sourceRegistrySha256,
    'Product review does not match this immutable version.',
    409,
  )
}

export function requireProductReleaseReview(version: ReviewedVersion) {
  requireProductReviewBinding(version)
  const review = version.metadata.review
  const requiresDarin =
    version.ownerBrand === 'DARIN' ||
    version.productId === 'F-D-01' ||
    version.productId === 'E-LIC-01' ||
    version.metadata.includedAssetOfferIds.includes('F-D-01')
  requireValue(
    review &&
      review.ownerApproved &&
      review.rightsApproved &&
      review.accessibilityApproved &&
      review.qualityApproved &&
      review.identityApproved &&
      (!requiresDarin || review.darinApproved),
    'Exact-version owner, rights, accessibility, quality and identity review required.',
    404,
  )
}
