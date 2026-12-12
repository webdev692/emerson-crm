# Revenue deduplication and management reporting — Phase II

Review date: December 12, 2026. Status: implemented; tested with synthetic transactions through real local HTTP and PostgreSQL. No real revenue was collected or recognized.

The test fixture follows the requested $399 parent-package example: one external parent order/payment, with component delivery and explicit management allocations represented separately. Fixture allocations are not approved commercial prices or compensation decisions.

Integrity controls:

- A globally unique approved proposal ID/revision permits one order even if several intake lead IDs reference that same proposal.
- Unique provider event and transaction IDs prevent duplicate receipts. A repeated equivalent transaction returns the original reference; conflicting data under the same identity is rejected.
- Deposits/full payments share the parent order; total gross receipts cannot exceed its approved amount. Refunds cannot exceed received funds. Separate component IDs and aliases do not create external ledger payments.
- Explicit allocations must reference the canonical parent/components and total the parent order. Missing allocations remain unallocated; source-unspecified quantities remain null.
- Fees, direct costs, labor compensation and internal transfers are separate management ledger categories. They do not increase consolidated external receipts. Currencies remain separate; no exchange rate is invented.
- Immutable database triggers protect orders, financial events and lifecycle evidence. Current sales approvals, no-contact restrictions and staff authority are rechecked under the shared transaction lock.
- Reported proposal conversions are distinct lead/proposal/revision combinations, not repeated link actions. Aggregate attribution includes only bounded campaign/source and offer identifiers, not names, emails or private messages.

Reports explicitly distinguish gross external receipts, refunds and net external receipts from recognized external revenue. Recognized external revenue is null/unavailable until an approved policy and evidence requirements exist. Brand allocations are management views only; no legal ownership, tax classification, payroll obligation or accounting recognition treatment is assumed.

The definitive real SQL/concurrency/refund/cancellation and append-only test results are in `crm-integration/CRM_INTEGRATION_REPORT.md`. Browser screenshots use separate mocked fixtures and do not substitute for that persistence evidence. Production provider reconciliation, recognition policy and legal/entity configuration remain release dependencies.
