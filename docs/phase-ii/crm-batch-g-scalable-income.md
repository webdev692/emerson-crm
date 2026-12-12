# Batch G — Synthetic reconciliation, sponsor evidence and finite licenses

December 12, 2026. Base CRM revision: 2f8aa074578f2273e208a2d8df4eedc6bded1ef0. This appendix supersedes only the Batch F statement that license renewal/reissue is unimplemented. Earlier test counts remain historical evidence.

## Source and operational status

The separate Batch G planning registry adds no offers. The commercial registry remains 119 unique source offer/reference IDs, revision v1-e2ae1151aa7d3780c5c8f901, with an empty runtime projection. Planning channels, affiliate candidates, publishing concepts, editorial plans and scenario assumptions are not products or financial records. No source prices, alias mappings, original files or publishing account details were placed in Git.

All actual offers and asset packages remain drafts. Affiliate accounts/links, publication listings and memberships remain unapproved. Membership subscriptions, recurring billing, affiliate enrollment, ISBN acquisition, scheduled editorial posts, marketing sends and sponsorship publication are not activated. The owner's instruction to keep provider testing blocked remains effective. No Stripe or other provider request, account change, original file upload, production database write, email, post, permission change or production deployment occurred.

The instructor capacity decision remains “Capacity pending; keep scheduling gated.” This batch does not change institutional scheduling, the existing 31.5-hour weekly class baseline, registration routes or the proposal/acceptance authorities.

## Implemented third-party reconciliation

Owner-only sandbox APIs accept explicitly synthetic affiliate commission or publishing royalty observations. Provider account and transaction identifiers must use the test_ namespace. HTTPS review evidence and a statement SHA-256 accompany each event; the API records supplied evidence and does not claim to have authenticated an external statement or retrieved a provider balance.

Economic identity is provider plus account plus transaction, independent of brand, channel or import ID. Identical cross-brand imports return the original economic entry. A separate append-only import receipt binds each accepted idempotency key to its exact request hash, including equivalent duplicate imports. Reusing either economic identity with changed amount/currency/type/stream or an import identity with changed request content fails with conflict.

Accrual and statement-line observations are reported separately from cash. A payout records cash only once. Reversals reference the original payout under the same provider, account, currency and stream; aggregate reversal amounts cannot exceed that payout. Per-currency reports expose gross cash, reversals, net cash and payout count without currency conversion. Recognized revenue is explicitly unavailable. Third-party reports exclude product/Stripe test receipts. No allocation to shared brands, aliases or bundle components creates another external receipt.

This is a local synthetic reconciliation capability, not a connected affiliate/publisher accounting integration, tax computation or approved recognition policy. Actual source statements and credentials are not imported.

## Implemented sponsor fulfillment evidence

A sponsor task must reference this commercial lead's explicitly linked existing opportunity, a current approved canonical Empire sponsorship offer, and the stored matching canonical offer snapshot. Same-email accepted opportunities cannot be borrowed from another lead. Current suppression and owner authority are checked under the shared transaction lock.

The existing proposal revision approval, send evidence, accepted opportunity, capacity confirmation and matching work order remain authoritative. A task progresses from draft to reviewed approval to completed evidence, with immutable revision events. Approved deliverable scope and due date cannot be silently changed. Stale revisions, held/draft/alias offers, missing links and superseded proposal approval fail closed. Completion records reviewed evidence only; the API does not publish a sponsor acknowledgement, send a message or assert delivery by an external platform.

All mutations and reports currently require an active existing owner. No new staff permission is inferred or granted. There are no corresponding new CRM admin forms/report panels in this batch; the protected APIs and database logic are implemented and locally verified. Operational UI and hosted owner acceptance remain pending.

## Implemented finite institutional license access

The original immutable order's license classification and the current canonical offer classification both trigger the license gate. Reclassifying a current catalog item cannot erase a license restriction attached to an earlier order. Ordinary personal paid products retain the Batch F behavior; no arbitrary expiration policy is imposed on them.

An institutional license requires explicit owner-approved terms, an exact paid entitlement/asset version, a terms version, evidence and finite UTC validFrom/validUntil timestamps. No missing term defaults to perpetual access. New terms cannot be backdated beyond one minute of request/clock tolerance. Current source/release approval, original payment, customer/order/version scope and all refund/cancellation barriers remain required.

Renewals reference the latest approved exact-version term, determined by greatest end time with deterministic tie handling. They must start at or after that term ends. New term events preserve history; equal creation timestamps cannot fork a renewal. Renewal creates no new invoice, charge, subscription, external receipt or standalone component license. A new asset version is not implicitly included.

Owner-issued license capabilities expire after at most 15 minutes and never after their exact approved term. They allow at most three successful downloads, store only a hash, and cannot be replayed to reset the expiry/count. The existing public fragment-to-memory claim/download flow accepts these capabilities without a new public UI route. Claim returns ready metadata only after rechecking the exact term and does not consume or reset a use. Redemption validates the exact product/version, current approval, active term and revocation; exact bytes/hash/type are checked before use consumption. Concurrent requests serialize under the same database lock.

An expired old token cannot borrow a later renewal term. Future terms cannot be used early. Any license revocation or order refund/cancellation denies further access and cannot be silently renewed or restored. Partial refunds retain the Batch F default of revoking all remaining access, pending approved business terms. Current defaults are fail-closed controls, not invented contractual license durations or usage rights.

## Protected API and configuration

All routes below are POST under /api/commercial/reconciliation, require existing Identity, same Origin, active owner authority and no query parameters. Requests use bounded strict JSON; unknown fields and enum arrays are rejected.

| Suffix             | Implemented behavior                                                                  |
| ------------------ | ------------------------------------------------------------------------------------- |
| entries            | Record a synthetic statement/accrual/payout/reversal with durable import idempotency. |
| report             | Separate per-currency third-party reconciliation totals, no recognized revenue claim. |
| sponsor            | Append a revisioned draft/approval/completion/cancellation evidence event.            |
| sponsor-report     | Latest owner-visible task states; publishedOrSent is false.                           |
| license            | Append explicit finite approval/renewal or permanent access revocation.               |
| license-capability | Return one bounded exact-term capability in the response body.                        |

COMMERCIAL_RECONCILIATION_MODE is unset/off by default; only sandbox is accepted, in a trusted dev/deploy-preview/branch-deploy context that is not published production. A hosted preview additionally requires CRM_PREVIEW_DATABASE_APPROVED=true only after verifying an independently provisioned synthetic database. Production context is rejected even if flags are accidentally set.

License operations also require COMMERCIAL_PRODUCTS_MODE=sandbox, the existing server-only capability secret and deploy-scoped private storage binding. Disabled previews must set both mode flags off, CRM_PREVIEW_DATABASE_APPROVED=false, and clear product/Stripe capability keys and public proxy destinations. No new secret or paid dependency was added. All actual provider calls remain hard-blocked in the product handler.

## Database and security changes

Five new tables have RLS and no PUBLIC grants: crm_third_party_entries, crm_third_party_imports, crm_sponsor_fulfillment_events, crm_product_license_events and crm_license_download_tokens. Four evidence tables reject UPDATE/DELETE; the token table permits only application-controlled bounded use counters. Existing production table definitions/data are not changed by these migrations.

Generated migrations and snapshots:

- 20261212214259_third_party_sponsor_license_controls
- 20261212215534_third_party_import_receipts

SQL uses guarded additive table/index/constraint creation, repeat-safe trigger installation and explicit PUBLIC revocation. Migrations were exercised twice in disposable PostgreSQL. No production migration has run. All authorization and financial/download decisions occur under the existing advisory transaction lock 7031926, with current membership read after acquiring it. Sales or reconciliation authority never grants HR access. No student/internship records or contact data enter product capabilities.

Strict sourceStatus and release-decision string validation additionally closes array-coercion acceptance in the existing product parser. The product regression suite updates its table inventory to include the additive license table.

## Verification and limits

Final observed test counts and exact source/artifact hashes are recorded in the private batch-g/crm-commit-and-artifact-manifest.json. The first full HTTP/SQL verification passed 17 scalable-income tests, 17 product tests and 23 existing commercial tests. Final verification repeats the scalable suite after improving the lock-wait fixture's TypeScript client declaration and explicitly observing the advisory wait. No production logic changed for that fixture correction.

The tests use actual production handlers, actual website product proxy logic, loopback HTTP and fresh isolated PostgreSQL. Identity, approved catalog fixtures, asset bytes and the prerequisite paid-license receipt are synthetic. Batch F independently verifies the signed provider protocol with intercepted local responses. None of these results represent actual provider sandbox transactions, hosted Identity acceptance, uploaded Netlify Blobs, real licensed content delivery or production revenue.

Cases cover cross-brand concurrent deduplication, alternate import key replay, changed economic semantics, currency separation, bounded reversals, default-off/production/Origin/role denial, explicit sponsor opportunity binding, proposal revision approval, immutable sponsor scope, absent/future/expired license terms, timestamp-tie renewal ordering, original order classification, refunded/revoked access, public renewal claim/download, wrong product/version, byte-integrity failure without consumption, concurrent redemption, current owner revocation after a real lock wait, strict enum arrays, migration replay and append-only/RLS/grant checks.

No UI component changed in this backend batch. Public claim/download compatibility is verified through the existing frontend proxy. Admin form usability, hosted SSO, operational owner approvals, real provider statement imports, durable production private storage/retention, legal/license terms and actual publishing/sponsorship execution remain separate reviewed work.

## Deployment, verification and compensation procedure

1. Pin the reviewed commit and inspect both generated snapshots and migration SQL. Keep all commercial, newsletter, product and reconciliation flags off for an API-disabled draft. Preserve existing SSO and invite-only settings.
2. Build locally from the installed lockfile. Confirm dist/client and the generated SSR functions contain no migration or Blob upload payload. Parent coordination uses the default nonproduction draft deployment with --no-build, never production flags. Exact artifact paths/hashes belong to the private manifest.
3. A separately authorized isolated rehearsal must use a fresh synthetic PostgreSQL database, never a production copy. Through approved secret handling, apply the pending reviewed additive migrations in order inside transactions. Verify five RLS tables, no PUBLIC grants, foreign keys, immutable evidence triggers and bounded counters. Replay the guarded migrations and confirm no historical row changes.
4. Reproduce local verification with CRM_TEST_POSTGRES_BIN, CRM_TEST_EVIDENCE_ROOT and node scripts/run-isolated-crm-integrations.mjs commercial-scalable-postgres commercial-products-postgres commercial-postgres. The runner strips inherited connection URLs and starts/stops fresh random loopback clusters.
5. Only an independently approved isolated rehearsal may enable sandbox mode and synthetic fixtures. The committed runtime catalog is empty. Actual source approval, commercial terms, hosted access validation and product release remain required separately.
6. No production activation procedure is authorized by this batch: the new handlers explicitly reject production. A future production release requires reviewed code for the durable storage/operational data boundary, owner authorization and acceptance tests. Provider testing remains blocked until a new owner request.

If verification fails, keep modes off, retain immutable evidence, and build a reviewed correction or revert commit. Do not delete production tables, rewrite receipts/licenses, recreate aliases as sales, restore revoked entitlements, republish old artifacts or remove SSO. Additive migration compensation preserves the new tables and audit history; it disables routes and fixes forward. No destructive down migration is supplied.
