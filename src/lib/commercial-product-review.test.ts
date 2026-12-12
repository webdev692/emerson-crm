import { describe, expect, it } from 'vitest'
import type {
  ProductAssetMetadata,
  ProductReleaseReview,
} from '../../db/schema'
import {
  parseProductReleaseReview,
  requireProductReleaseReview,
  requireProductReviewBinding,
} from '../../netlify/functions/lib/commercial-product-review.mts'

function version() {
  return {
    productId: 'T-PAID-01',
    version: '1.0.0',
    ownerBrand: 'TEE',
    metadata: {
      sourceRegistrySha256: 'b'.repeat(64),
      sourceStatus: 'approved',
      publicApproved: true,
      downloadApproved: true,
      liveCheckoutEnabled: false,
      internalOnly: false,
      filename: 'Synthetic.pdf',
      sha256: 'a'.repeat(64),
      bytes: 100,
      mimeType: 'application/pdf',
      includedAssetOfferIds: [],
      standaloneComponentLicenseGranted: false,
      review: {
        productId: 'T-PAID-01',
        version: '1.0.0',
        sha256: 'a'.repeat(64),
        sourceRegistrySha256: 'b'.repeat(64),
        ownerApproved: true,
        rightsApproved: true,
        accessibilityApproved: true,
        qualityApproved: true,
        identityApproved: true,
        evidence: 'https://review.example.invalid/synthetic-version',
        darinApproved: false,
        darinEvidence: null,
      },
    } as ProductAssetMetadata & { review: ProductReleaseReview },
  }
}
describe('exact-version product release review', () => {
  it('allows private drafts without review but refuses delivery and each missing approval', () => {
    const draft = version()
    delete (draft.metadata as ProductAssetMetadata).review
    expect(() => requireProductReviewBinding(draft)).not.toThrow()
    expect(() => requireProductReleaseReview(draft)).toThrow(/review required/)
    for (const key of [
      'ownerApproved',
      'rightsApproved',
      'accessibilityApproved',
      'qualityApproved',
      'identityApproved',
    ] as const) {
      const value = version()
      value.metadata.review[key] = false
      expect(() => requireProductReleaseReview(value)).toThrow(
        /review required/,
      )
    }
    expect(() => requireProductReleaseReview(version())).not.toThrow()
  })
  it('does not transfer review to revised bytes, source, product or version', () => {
    for (const key of [
      'productId',
      'version',
      'sha256',
      'sourceRegistrySha256',
    ] as const) {
      const value = version()
      value.metadata.review[key] =
        key.includes('Sha256') || key === 'sha256'
          ? 'c'.repeat(64)
          : key === 'version'
            ? '1.0.1'
            : 'T-OTHER-01'
      expect(() => requireProductReleaseReview(value)).toThrow(/does not match/)
    }
  })
  it('requires separate Darin approval for his identity and bundles containing his workbook', () => {
    for (const kind of [
      'brand',
      'product',
      'bundle',
      'kit-with-omitted-component',
    ]) {
      const value = version()
      if (kind === 'brand') value.ownerBrand = 'DARIN'
      if (kind === 'product')
        value.productId = value.metadata.review.productId = 'F-D-01'
      if (kind === 'bundle')
        (value.metadata.includedAssetOfferIds as string[]).push('F-D-01')
      if (kind === 'kit-with-omitted-component')
        value.productId = value.metadata.review.productId = 'E-LIC-01'
      expect(() => requireProductReleaseReview(value)).toThrow(
        /review required/,
      )
      const review = value.metadata.review as NonNullable<
        ProductAssetMetadata['review']
      >
      review.darinApproved = true
      review.darinEvidence = 'https://review.example.invalid/synthetic-darin'
      expect(() => requireProductReleaseReview(value)).not.toThrow()
    }
  })
  it('rejects missing/extra decisions, unsafe evidence and alleged Darin approval without evidence', () => {
    const review = version().metadata.review
    for (const evidence of [
      'http://review.example.invalid/a',
      'https://user:secret@example.invalid/a',
      'https://review.example.invalid/a?token=secret',
      'https://review.example.invalid/a#private',
      'https://review.example.invalid:444/a',
    ])
      expect(() => parseProductReleaseReview({ ...review, evidence })).toThrow()
    expect(() =>
      parseProductReleaseReview({ ...review, ownerApproved: 'true' }),
    ).toThrow()
    expect(() =>
      parseProductReleaseReview({ ...review, extra: true }),
    ).toThrow()
    expect(() =>
      parseProductReleaseReview({ ...review, darinApproved: true }),
    ).toThrow()
  })
})
