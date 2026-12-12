// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  financialSummary,
  type FinanceSource,
} from '../../netlify/functions/lib/commercial-finance.mts'
const source: FinanceSource = {
  source: 'product',
  id: 'synthetic-parent',
  currency: 'USD',
  gross: 39900,
  refunds: 4900,
  fees: 0,
  fingerprint: 'a',
}
describe('synthetic consolidated financial distinctions', () => {
  it('preserves one parent receipt and separates every cash category', () => {
    const c = {
      source: 'product',
      sourceId: source.id,
      sellerKey: 'test_seller',
      revision: 0,
      sourceFingerprint: 'a',
      taxHeldMinor: 750,
      depositHeldMinor: 10000,
      restrictedHeldMinor: 2000,
    }
    const movements = [
      'external-expense',
      'processor-fee',
      'internal-transfer',
      'owner-compensation',
      'other-compensation',
    ].map((kind, i) => ({
      kind,
      currency: 'USD',
      amountMinor: (i + 1) * 100,
      sellerKey: 'test_seller',
    }))
    expect(financialSummary([source], [c], movements)[0]).toMatchObject({
      grossExternalReceiptsMinor: 39900,
      refundsMinor: 4900,
      netExternalReceiptsMinor: 35000,
      externalExpensesMinor: 100,
      processorFeesMinor: 200,
      internalTransfersMinor: 300,
      ownerCompensationMinor: 400,
      otherCompensationMinor: 500,
      taxCollectionsHeldMinor: 750,
      customerDepositsHeldMinor: 10000,
      restrictedFundsHeldMinor: 2000,
      recognizedRevenueMinor: null,
      distributableOwnerCashMinor: null,
      componentRevenueMinor: 0,
    })
  })
  it('never mixes currencies or treats missing classifications as spendable money', () => {
    const rows = financialSummary(
      [source, { ...source, id: 'other', currency: 'EUR' }],
      [],
      [],
    )
    expect(rows.map((r) => r.currency)).toEqual(['EUR', 'USD'])
    expect(
      rows.every(
        (r) =>
          r.unclassifiedReceiptsMinor === 35000 &&
          r.distributableOwnerCashMinor === null,
      ),
    ).toBe(true)
  })
  it('rejects duplicate parent totals and impossible refunds', () => {
    expect(() => financialSummary([source, source], [], [])).toThrow()
    expect(() =>
      financialSummary([{ ...source, refunds: 40000 }], [], []),
    ).toThrow()
  })
  it('invalidates old tax and deposit classifications after new payment evidence', () => {
    const c = {
      source: 'product',
      sourceId: source.id,
      sellerKey: 'test_seller',
      revision: 0,
      sourceFingerprint: 'old',
      taxHeldMinor: 750,
      depositHeldMinor: 10000,
      restrictedHeldMinor: 2000,
    }
    expect(financialSummary([source], [c], [])[0]).toMatchObject({
      staleClassifications: 1,
      unclassifiedReceiptsMinor: 35000,
      taxCollectionsHeldMinor: 0,
      customerDepositsHeldMinor: 0,
    })
    expect(() =>
      financialSummary(
        [source],
        [{ ...c, sourceFingerprint: 'a', depositHeldMinor: 50000 }],
        [],
      ),
    ).toThrow()
  })
})
