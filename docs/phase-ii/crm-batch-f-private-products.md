# Batch F — Private product versions and download entitlements

Date: December 12, 2026. Base CRM revision: `deab26fd2577fe77f45b6f80ae7fb4a63b1e4496`. This appendix preserves the earlier Phase II and Batch E evidence. It describes implemented local infrastructure, not a live product launch.

## Current source and approval state

The source workstream verified six private version-0.9.0 packages, 19 deliverable occurrences and 11 unique deliverables. Only three new F identifiers were introduced; existing Agency and Empire offers retain their identifiers. The combined registry contains 119 unique offer/reference IDs and zero published runtime offers, revision `v1-e2ae1151aa7d3780c5c8f901`. Every supplied package remains an owner-review draft with public/download approval false. The internal storyboard is excluded from customer delivery. No original package, source metadata, draft document or private price table was placed in Git or a public build.

The Empire package grants access within its parent package. Included asset references are recorded without creating standalone component licenses, separate component purchases or additional external revenue. Proposed identifiers and existing class routes are not rewritten.

The owner explicitly instructed: **“Keep provider testing blocked; continue local verification.”** No Stripe account request, test transaction, live charge, price creation, invoice email or hosted storage upload was performed. The current HTTP implementation hardcodes provider calls off; an environment variable cannot bypass that decision.

## Implemented architecture

Seven additive PostgreSQL tables separate product versions, owner release decisions, test orders, provider-session bindings, append-only financial/download evidence, parent-package entitlements and hashed download capabilities. They have RLS and no PUBLIC table grants. Immutable triggers protect versions, releases, orders, sessions, events and entitlements. Only bounded token usage is mutable. The existing shared transaction lock protects current authority, release state, revocation and redemption counts. No student, applicant, HR or newsletter data is imported into product records.

Private file access uses the existing pinned Netlify Blobs SDK with `getDeployStore`, never a site-wide store. Version records bind to the specific isolated deployment. Uploads use `onlyIfNew`, verify exact bytes/hash afterward and cannot overwrite an approved version. Raw object keys are generated server-side and never accepted from a public request. Download reads verify approved byte size, SHA-256, MIME signature and filename extension every time before consuming a use. Blobs stores file bytes; PostgreSQL owns all relational authorization and counters, consistent with the [Netlify Blobs API](https://docs.netlify.com/build/data-and-storage/netlify-blobs/).

A resource requires both current canonical offer approval and current owner approval of the exact immutable asset version. Source draft/hold state, internal-only status, withdrawn release, alias mismatch and original public-class references fail closed. Current approval is rechecked at redemption, not only at token issuance. New versions require new immutable records; source scope or file changes do not rewrite prior orders.

Approved free resources use an anonymous download path with no email, purchase, account or newsletter requirement. Paid access is scoped to the customer hash, parent order and exact product version. Order claim capabilities expire after one hour. Download capabilities expire after at most 15 minutes and allow at most three successful uses. Only SHA-256 token hashes are stored; raw tokens are returned in response bodies for the frontend's fragment-to-memory flow. Tokens never belong in query strings or logs. Claim replay does not reset expiry or use counts. Failed storage/hash checks do not consume a grant.

## Stripe test protocol and accounting boundary

The server adapter verifies raw-body HMAC signatures within five minutes, then retrieves the event, configured account, session, PaymentIntent and latest charge through fixed `api.stripe.com` paths with redirects disabled. It accepts test credentials and `livemode:false` only. Metadata, account, parent order, product/version, customer hash, amount and currency must match stored server records. Existing reviewed test Price IDs must be mapped and verified; the adapter never creates a Price and never trusts client prices. Checkout quantity is one parent package. The current public application exposes no checkout route or payment link.

A signed webhook alone does not grant access. Current server retrieval supplies payment and cumulative-refund evidence. Duplicate event IDs with changed bodies are rejected. Economic payment identities deduplicate repeated deliveries. If the same signed event is retried after the provider state changes to refunded, the original event remains immutable and a separate derived observation records that verified state without inventing another provider event ID. This follows the [Stripe event verification guidance](https://docs.stripe.com/events/manage-webhook-endpoints) and [server-side fulfillment requirements](https://docs.stripe.com/checkout/fulfillment.md?ui=full-page).

A paid receipt is retained even if the product was withdrawn after checkout; fulfillment is withheld with a bounded reason and no entitlement. Later event replay or manual reapproval does not silently grant that withheld order; recovery requires a separately reviewed workflow. Any positive partial or full refund, or cancellation, blocks remaining downloads permanently for that order. Partial-refund access terms remain an owner decision; the current safe default revokes access.

Reports use explicit retrieved gross-payment evidence and the maximum cumulative refund per parent payment, including refund-first delivery. Parent payments are counted once. Component references contribute zero external revenue. Product test figures are isolated from live financial totals; recognized external revenue remains unavailable. No legal entity, tax treatment, accounting recognition policy or license duration is inferred.

## HTTP contract

All product routes require the separate sandbox mode, a recognized nonproduction context and verified isolated preview database. Production contexts are rejected.

| Route under `/api/commercial/products` | Access and behavior                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| POST `/free-download`                  | Trusted server proxy bearer; exact `{productId,version}`; approved free bytes only.                     |
| POST `/claim`                          | Trusted proxy bearer; exact `{token}`; ready grants only after confirmed server payment.                |
| POST `/download`                       | Trusted proxy bearer; exact `{token,productId,version}`; bound, unexpired, unrevoked capability.        |
| POST `/stripe-webhook`                 | Raw signed JSON, no browser Origin; provider retrieval remains hard-blocked in the default application. |
| POST `/versions`                       | Existing signed-in owner and same Origin; registers immutable metadata, never releases it.              |
| PUT `/private-upload`                  | Existing owner and same Origin; binary body plus UUID header; private staging only.                     |
| POST `/release`                        | Current owner, same Origin and review evidence; exact-version approval/revocation event.                |
| POST `/report`                         | Existing owner and same Origin; isolated test receipts only.                                            |

Public request bodies reject extra fields, URLs, storage keys and client price values. The website proxy accepts only same-origin POST actions. Successful downloads return bounded binary data, a quoted safe ASCII attachment filename, `Cache-Control:no-store`, `nosniff` and an approved MIME. Limit: 4 MiB. The supplied products are ZIP packages; CSV files remain inside those packages, not standalone CSV responses. A failed request never creates a success link.

## Required configuration

| Name                                        | Current safe value and purpose                                                                                |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `COMMERCIAL_PRODUCTS_MODE`                  | Unset/off. Only `sandbox` is supported, with trusted nonproduction deployment context.                        |
| `CRM_PREVIEW_DATABASE_APPROVED`             | Unset/false for disabled previews. True only after independently verifying a fresh synthetic database.        |
| `COMMERCIAL_INTAKE_TOKEN`                   | Existing server-only proxy bearer; never exposed to browser code.                                             |
| `COMMERCIAL_PRODUCTS_CAPABILITY_SECRET`     | Unset; 32 or more random bytes encoded as 43–128 base64url characters when an isolated rehearsal is approved. |
| `COMMERCIAL_PRODUCTS_STRIPE_TEST_KEY`       | Unset; only a future approved test key is accepted by the adapter.                                            |
| `COMMERCIAL_PRODUCTS_STRIPE_TEST_ACCOUNT`   | Unset; future verified test-account binding.                                                                  |
| `COMMERCIAL_PRODUCTS_STRIPE_WEBHOOK_SECRET` | Unset; future test webhook signing secret.                                                                    |
| Frontend `COMMERCIAL_CRM_PRODUCTS_URL`      | Exact approved preview CRM origin plus `/api/commercial/products`, server-side only; default disabled.        |

The provider adapter additionally requires an existing test Price mapping and order-to-session lookup. The default handler intentionally does not authorize provider calls or offer public checkout. Owner approval, a verified test connection, explicit code review and hosted acceptance are required before changing that block. Never place keys in source, frontend imports, screenshots or command history.

Deployment-specific storage is deliberately an isolated-preview boundary. A durable production storage/version mapping and retention/recovery policy require separate design and review; this implementation does not silently share production stores across deployments. No real files were staged and no `.netlify/blobs` upload directory was created.

## Verification

| Check                                                     | Observed result                                                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Full ESLint and TypeScript                                | Passed.                                                                                                    |
| Ordinary test suite                                       | 300 passed; 146 opt-in tests skipped by that command.                                                      |
| New product HTTP/SQL suite                                | 17 passed, zero failed or skipped. Actual website proxy → loopback HTTP → CRM handlers → fresh PostgreSQL. |
| Existing commercial HTTP/SQL suite against new schema     | 23 passed, zero failed or skipped.                                                                         |
| Stripe protocol unit fixtures                             | Nine passed within the ordinary suite; intercepted HTTP only.                                              |
| Client and SSR build                                      | Passed.                                                                                                    |
| New migration replay, RLS, PUBLIC grants and immutability | Passed in disposable local PostgreSQL.                                                                     |
| Production dependency audit                               | Zero findings.                                                                                             |
| Full development/build audit                              | Unchanged: 28 high, nine moderate; existing separate release gate retained.                                |

SQL cases cover private drafts, free anonymous delivery, role/owner revocation, exact source/version approval, pending-payment denial, wrong product/version and forged/expired tokens, concurrent redemption, storage/hash failures without consumption, duplicate/changed events, refund-first reporting, replay after refund, withdrawn-release receipts, original class/alias/free no-charge behavior, provider account/live-key/amount/currency mismatches and parent/component separation. Provider responses, Identity and file bytes are synthetic injected boundaries; the SQL database and production proxy/handler logic are real. These are **not actual Stripe sandbox transactions, Netlify Blobs acceptance tests or hosted Identity sessions**.

The SDK change promotes already locked `@netlify/blobs@11.1.4` to a direct runtime dependency: one manifest line and three importer-lock lines; no package resolution changed and no new paid dependency was introduced. `pnpm install --frozen-lockfile --ignore-scripts` passed supply-chain verification. The production audit was rerun after this classification change.

## Files and migration

Implementation: `db/schema.ts`; `netlify/functions/commercial-products.mts`; `netlify/functions/lib/commercial-product-{protocol,storage,store,stripe}.mts`; portable offer registry version/identifier update; `package.json`/`pnpm-lock.yaml`. Tests: `src/lib/commercial-product-stripe.test.ts`, `src/lib/commercial-products-postgres.test.ts`, and the isolated runner's additional suite/fingerprint entries. This report contains no original asset metadata.

Generated additive migration: `20261212211706_private_product_entitlements`, including its generated snapshot and reviewed repeat-safe SQL. It creates only the seven product tables, their indexes/foreign keys, RLS, PUBLIC revocation and immutable evidence triggers. Existing tables/records are not rewritten. No production migration has run.

## Reviewed release and compensation procedure

1. Pin and inspect the reviewed source commit and generated migration/snapshot; keep products, intake and newsletter switches off for a disabled draft preview.
2. Build locally with the installed lockfile. Confirm generated migration payloads and `.netlify/blobs` upload payloads are absent before any no-build draft upload. Preserve existing SSO and invite-only access. Do not use production deployment flags.
3. Provision a fresh synthetic database only after authorization; apply the reviewed additive migration in a transaction through approved secret management. Verify RLS/grants/foreign keys/triggers and replay safely. Do not substitute a production-derived database.
4. Reproduce local verification with `CRM_TEST_POSTGRES_BIN`, `CRM_TEST_EVIDENCE_ROOT`, and `node scripts/run-isolated-crm-integrations.mjs commercial-products-postgres commercial-postgres`. Tests create random loopback clusters and shut them down.
5. Keep all six source packages private until source and asset release approvals, accessibility review, terms and licensing decisions are recorded. A future approved rehearsal may stage only synthetic files first in its own deploy-specific store.
6. Actual provider testing remains blocked by owner instruction. A new request must precede test-account verification, webhook configuration, mapped existing test Prices and hosted payment/download acceptance. Production publication and live payments need separate reviewed implementation and authorization; current code rejects production product mode.

If a release needs correction, disable products, retain immutable financial/refund evidence, and build a reviewed correction/revert commit. Preserve product tables and audit history. Do not delete production tables, rewrite old entitlements/receipts, republish stale artifacts or copy production private stores into previews. Storage recovery, license renewal/reissue and withheld-payment fulfillment are separately approved procedures, not automatic actions in this release.
