# Sandbox payment test report — Phase II

Review date: December 12, 2026. Status: implemented and tested using the local synthetic adapter and real isolated PostgreSQL; no actual payment-provider sandbox transaction occurred.

The authorized connector inventory exposed a live-mode Stripe account only. No account-specific payment operation, chargeable link, charge, invoice or external receipt was created. The CRM had no existing payment SDK/configuration to reuse. No paid dependency was added.

The implemented adapter accepts only `synthetic-sandbox` events and `test_` transaction IDs behind a dedicated HMAC secret, five-minute timestamp validation and the existing preview/database guard. Browser claims never establish payment. The server derives order totals from the currently approved immutable proposal revision and explicit synthetic currency/entity configuration; client amounts cannot create orders.

Real local HTTP/SQL tests cover quote approval, closed-won authority, parent order creation, deposits/full receipt, signature verification, event/transaction retries and concurrency, duplicate-order rejection, refunds, fees, internal transfers, cancellation, persistence and payment/delivery stage gates. Unit checks additionally reject tampered/expired signatures, live identifiers, invalid amounts and unexpected card fields. The definitive stable-source run is documented in `crm-integration/CRM_INTEGRATION_REPORT.md` and its machine-readable evidence.

Invoice and receipt references are synthetic records only. `invoiceIssued` and real-payment indicators remain false; nothing was mailed. An invoice reference, agreement acceptance and payment receipt are distinct states. Refunds cannot exceed collected amounts; cancellation is not represented as an automatic refund. Append-only triggers prevent rewriting financial history.

Provider implementation remains blocked pending an explicitly authorized test account/context, server-side test credential, test webhook secret/account identifier and approved product/contracting/receipt/refund rules. Configure those only in approved secret management. A future provider adapter must use hosted checkout/invoices, server-owned catalog amounts, provider event retrieval and signature verification, environment/account/amount/currency matching, provider idempotency and reconciliation. No card data may enter CRM forms, logs or browser storage.

Recurring billing, chargeback handling, actual provider receipts and digital fulfillment are not implemented. Customer-visible payment activation is a separate final release stage. This report does not claim a successful Stripe, PayPal or QuickBooks sandbox payment.
