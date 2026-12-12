# Batch H financial and operating controls

This continues the existing invitation-only CRM, default-off commercial endpoints and isolated synthetic database architecture. No production migration, customer transaction, signature request, commercial message, new subscription or live provider mutation is authorized.

## Implemented

The existing proposal versions, acceptance evidence, work orders, invoice references, service orders/ledger, product payment events, entitlements, sponsor delivery events and internal allocation metadata remain separate. One bundled order is one external sale. Aliases and component allocations create no extra invoice, product or revenue record.

Two owner-only POST routes extend the existing reconciliation handler: `/api/commercial/reconciliation/finance-record` and `/api/commercial/reconciliation/finance-report`. They inherit its strict nonproduction sandbox/database gates, Identity, same-origin requirements, bounded JSON, no-store responses and disabled defaults. Current active-owner authority is rechecked after acquiring transaction lock 7031926.

The additive `crm_finance_events` table records two distinct classes of append-only evidence:

- A revisioned classification references one already confirmed service order, product parent order or third-party payout. The server derives gross/refunds/currency and a fingerprint from authoritative synthetic payment records. Explicit tax-held, customer-deposit-held and restricted-held amounts are nonnegative, nonoverlapping and cannot exceed net receipts. They create no cash. Changed payment/refund evidence makes the classification stale; the report flags the remaining balance as unclassified until a new bounded revision is reviewed. Seller reassignment is rejected.
- Outgoing expense, processor-fee, internal-transfer, owner-compensation and other-compensation observations use synthetic provider/account/transaction identifiers. Economic identity excludes seller and category. Identical request retries are idempotent; a changed or duplicate economic identity conflicts. Known service ledger transactions and incoming third-party reconciliation cannot be imported as outgoing cash. Source evidence URLs cannot carry credentials, queries or fragments. A source hash is required; recording it is not independent authentication of a statement.

Reports separate currencies and seller keys without conversion. External receipts, refunds, processor fees, external expenses, internal transfers, owner compensation, other compensation, tax holdings, deposits and restricted funds have distinct totals. Existing legacy labor entries are not assumed to be owner compensation. Source order summaries and unissued invoice/proposal references are separate from cash. Component revenue is zero. Recognized revenue and distributable owner cash remain null; neither delivery acceptance nor a bank transfer becomes a sale. Missing product/third-party fees remain explicitly unverified.

The migration `20261212221628_synthetic_financial_classification` is generated from the schema, guarded for repeat execution, RLS-enabled, without PUBLIC grants and protected against UPDATE/DELETE. The prior two G migrations supply the shared append-only trigger. No hosted migration has run.

## Validation and operating limits

The HTTP/PostgreSQL suite exercises parent-only cash, concurrent retries, overclassification, stale revisions, seller-reassignment denial, partial refunds, pending/missing payment denial, distinct expense categories, cross-seller duplicate denial, role restrictions, strict enums, migration replay, RLS and append-only controls. Pure reporting tests cover currency separation, stale evidence, duplicate parents and impossible refunds. Existing product tests cover signed server-retrieved payment confirmation, asynchronous success/failure, cumulative refunds, duplicates and entitlement revocation using local intercepted responses only. Final counts and source/artifact hashes are in the private handoff.

All new records must be explicitly synthetic. No actual financial ledger or private household data is imported. The owner requested provider testing remain blocked. The only connected account was inspected read-only; its business display name is not proof of legal seller authority. Actual charges, fees, payouts and customer records were not read. No account or permission setting was changed.

Financial admin forms, hosted owner acceptance, real invoices/receipts, tax calculation/remittance, dispute/chargeback integration, expense reversals/corrections, accounting exports, approved recognition policy and bank-statement reconciliation remain pending. This is not a complete accounting system or a compensating-transaction authorization. No source terms or proposed 12-month/25-user license are activated automatically. No compensation is authorized by entering a synthetic observation.

## Preview and rollback

Build and deploy only the reviewed development revision, with `COMMERCIAL_RECONCILIATION_MODE=off`, all other commercial/product/newsletter modes off and `CRM_PREVIEW_DATABASE_APPROVED=false`. Do not bundle generated database migration or private Blob upload payloads. Preserve preview SSO and invitation-only Identity. The private handoff contains the exact site IDs, draft command and artifact receipts.

For a separately approved synthetic rehearsal, apply all pending additive migrations in order to a fresh isolated database and verify RLS/grants/immutability. Never use a production copy or a household ledger. If a check fails, keep routes off and retain evidence. Compensation is a reviewed forward fix or code revert; do not drop tables, delete financial evidence, restore revoked entitlements or rewrite revenue history. Production activation still requires owner review and a separate implementation/release decision.
