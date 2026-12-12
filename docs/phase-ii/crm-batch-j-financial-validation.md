# Batch J — Bounded CRM financial validation

Date: December 12, 2026. Baseline: bd201c0a1f9bd86a52e2cb7868820812b5c5598b. Dedicated development branch only. No source registry, price, class registration, provider, production database or live mode is changed.

## Findings and scope

The private Batch J Implementation Handoff section 5 describes Work's adversarial tests of the H business workbook. Those findings are not automatically CRM defects, and these code changes do not repair that workbook. Work retains ownership of a separate corrected workbook revision and checksums. The original workbook and product packages remain unchanged.

The current CRM already requires typed, bounded minor-unit amounts; rejects pending/unknown event kinds; deduplicates service transactions and product/third-party economic identities; separates received cash from recognition; and queries database rows without a spreadsheet-style 204-row limit. Product receipts already verify test account/session/intent/order/currency and handle late refund observations. Third-party reversals already bind the original payout and cap cumulative reversals. Neither existing path authorizes an actual provider operation.

The specific service-ledger gap was installment attribution: a refund previously required a valid order, matching currency and sufficient aggregate remaining receipts but did not identify the original payment. A second confirmed installment could therefore mask an excessive refund against the first.

## Implemented service refund guard

The synthetic webhook accepts optional referenceTransactionId only on a refund. For every new refund the server requires that reference to resolve to a confirmed payment on the same immutable order and currency. The order carries its contracting-entity key; a payment on a different order or seller's order cannot be used. This is a consistency check on synthetic configuration, not verification of a legal seller.

Under the existing shared transaction lock, the server checks both the original payment's remaining balance and the order's remaining balance. Concurrent partial refunds cannot exceed either. Missing, self-referential, unknown, unpaid, wrong-order or wrong-currency parents are denied. The transaction/event identity and semantic payload checks remain independent from the new parent relationship.

The parent reference is stored in the existing details JSON. No schema or migration is required. Historical rows stay immutable. If old refunds lack a resolvable original payment, new refunds on that order are held for separately reviewed reconciliation; the implementation does not guess an allocation or rewrite old receipts. Exact replays of already stored legacy events retain their original successful receipt, while changed payloads conflict. Rejected new requests return errors without adding cash rows; operational retention of rejected-request evidence remains a separate reviewed logging process.

## Reporting and input boundaries

Service reports accept no query filters. Consolidated finance, third-party and sponsor reports require an empty JSON body and reject query strings. Valid-looking unsupported periods and invalid periods are both rejected; an unimplemented monthly filter cannot silently return all-time totals. Recording endpoints continue to reject extra period and settlement-date fields.

Blank, null, missing, text or negative monetary values cannot become a receipt or expense. Explicit zero remains valid only where meaningful under the existing model, such as cancellation and explicit classification holdings. No-op payment/refund/expense entries remain invalid. Pending events do not reserve a payment identity or count as cash; a later supported confirmed payment can record that identity once. This implementation does not add a new pending-to-confirmed state machine or infer that an accrual is a payout.

One accepted order value remains separate from collections, refunds, nonoverlapping tax/deposit/restricted classifications, fees, expenses, compensation and internal transfers. Changed receipt evidence makes prior classifications stale. Recognition and distributable owner cash remain unavailable without approved policy and evidence. Components and aliases do not create extra orders or external revenue.

## Verification

Executed results: 27 focused unit tests passed; 33 actual commercial HTTP/PostgreSQL cases passed (29 retained and four new), zero failed or skipped. Touched-file ESLint, full TypeScript and whitespace checks passed. Coverage includes:

- Actual HTTP/PostgreSQL rejection of unsupported periods, invalid/unknown order and transaction identities, blank/missing amounts and unknown canonical offers.
- A rejected pending event followed by confirmation with the same event/payment identity, plus duplicate event IDs referring to one underlying payment.
- Wrong-order and unsettled original payments, two installments, concurrent partial refunds, per-payment ceilings and retained immutable legacy refund history.
- More than 204 actual confirmed payment rows included in the report without claiming monthly or earned revenue.
- Focused parser/report boundary tests without a database, including blank expenses, explicit zero, and valid/invalid unsupported period inputs.

The SQL tests use fictional identities, local signed fixture webhooks and a fresh disposable loopback PostgreSQL cluster. The 206-payment case records every payment through the actual handler and reloads the actual report; it is not a mocked total. They are not actual Stripe tests or bank reconciliation. Product release review and product-specific tests are documented separately by the parent task.

## Remaining release gates

Actual provider testing remains blocked by the owner. No accounts, charges, refunds, payouts, emails, permissions or deployments are performed. Real seller verification, original provider payment/charge identifiers, actual settlement timestamps, monthly bank reconciliation, authorized installments, actual per-charge fee evidence, accepted cost/labor records and approved recognition/tax policies remain outstanding. No forecast contribution, labor valuation, tax rate, owner draw, rights approval or capacity assumption is introduced here.

The reports still show lifetime synthetic evidence. A lack of fee/cost entries is not proof of zero actual cost. Work's workbook must independently test dynamic ranges, collection dates, per-charge rounding, positive labor benchmarks, revision-linked scope hours, negative carry and missing input behavior. No pilot becomes available because these local tests pass. All 119 original offer/reference IDs remain unchanged, actual source holds prevail, and only the existing approved class routes remain separate from new commercial checkout.
