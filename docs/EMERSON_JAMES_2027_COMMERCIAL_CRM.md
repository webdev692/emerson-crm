# Emerson–James 2027: commercial CRM implementation

Status: implemented on a development branch and uploaded to a protected, API-disabled draft preview; not published to production or connected to real intake. No production database migration, site-level provider setting, payment, outbound email or staff grant was made by this work. The draft has deployment-only disabling overrides as recorded below.

## Final protected draft receipt

Tested/deployed code revision: `7b29af412438ee2dc84bb52cf13828c4ce2955ba`. Draft deployment: `6b1da05901782f08e622dd06`, available at https://6b1da05901782f08e622dd06--emerson-crm.netlify.app and alias https://emerson-james-2027--emerson-crm.netlify.app. Provider readback records ready / deploy-preview, `published_at: null`, no database branch, migrations, snapshots or source zip. The no-build upload explicitly disabled commercial intake and preview database access and cleared the deploy-only database URL and intake token. Existing site settings were not changed.

Anonymous requests to `/`, `/api/crm` and `/api/commercial/pipeline` returned 401, confirming the existing hosting SSO boundary. This does not prove authenticated API/database integration. Production remains deployment `6ae7ce5e81c5dbaee8745b0d`. Full local validation and the synthetic browser limits are detailed below. This later documentation-only receipt does not change or rebuild the tested application.

## Authoritative repository and existing architecture

Repository: https://github.com/webdev692/emerson-crm. Development branch: `codex/emerson-james-commercial-2027`, based on public `main` commit `7ec3ceb`. The inspected production deploy remains commit `65d1463318397076cdbe21a04b7f3b744e424fab`, deploy `6ae7ce5e81c5dbaee8745b0d`, at https://emerson-crm.netlify.app. Current main already contains later Project Studio preparation; that baseline difference must be reviewed before production promotion.

Existing stack: React 19, TypeScript, TanStack Start, Vite, Netlify Functions, invite-only Netlify Identity, Drizzle and Netlify Database. Existing records, staff grants, shared directory, restricted HR workflows, synthetic education bridge and guarded S1–S9 sales process remain intact. Netlify SSO protects nonproduction CRM deployments. No paid dependency was added and the dependency lockfile is unchanged.

## Implemented functionality

- Dedicated commercial capture, events and short-lived rate-limit tables. Intake never creates/merges a person, student, applicant, résumé, education entitlement or HR record.
- `POST /api/commercial/intake`: server-to-server bearer authorization, JSON/size/shape validation, strict company/service vocabulary, bounded text, campaign allowlist, consent version, idempotency fingerprint and persisted five-request/hour origin quota. Exact retries return the existing reference. A changed payload reusing a reference returns 409. Raw IPs are never accepted or stored; rate keys are proxy-generated HMAC digests.
- Existing canonical no-contact records, including organization suppression linked through existing contact identities, are checked under the shared transaction lock before consent or sales transitions. Protected reads also resolve current restrictions so later suppression is displayed accurately. No-contact status is never upgraded by a new inquiry.
- `GET /api/commercial/pipeline`: current active Identity membership plus explicit commercial permission (or owner). Response contains commercial records only, newest 200; counts are explicitly counts of that loaded batch, not total visitors, conversion rates or revenue.
- `POST /api/commercial/stage`: same-origin request, current owner or commercial manager, fresh revision, sequential stages and mandatory evidence. Each transition appends a staff-stamped audit event.
- Exact requested stages: New Prospect → Qualified Lead → Contacted → Engaged → Discovery Scheduled → Proposal Submitted → Negotiation → Closed Won → Payment Collected → Delivered → Renewal or Referral.
- Proposal Submitted and later require the existing accessible sales opportunity for the same email, an approved current proposal revision and its recorded send event. Closed Won also requires existing written acceptance, confirmed capacity and a matching work order. This reports existing commercial authority without bypassing the authoritative S1–S9 approval flow.
- Payment Collected requires independently verified payment reconciliation. Delivered and Renewal or Referral are explicitly blocked until verified fulfillment is implemented; an internal S9 handoff establishes responsibility, not completed client delivery. There is no API for changing `payment_status` to confirmed in this release. Closed Won never establishes payment or revenue.
- Newsletter opt-ins persist as `pending-confirmation` (or `suppressed` when no-contact applies); no newsletter is sent and no person is described as subscribed. Newsletter-only requests permit confirmation only, not general service follow-up.
- Authenticated workspace adds Commercial inquiries, responsive filters/details, stage and company/source counts, labels, keyboard focus styles, empty/error states and accurate unavailable counts on failed reads.
- Both existing CRM and commercial handlers default-deny database access for all unpublished or unknown hosted contexts unless an isolated synthetic database has explicitly been verified. Production behavior is unchanged.

## Endpoint contract

Intake body: `idempotencyKey` UUIDv4; `rateKey` 64 lowercase hex characters from an HMAC of the client IP computed in the trusted website proxy; `kind` inquiry/newsletter; `brand` TEE/TEA/EPDG; service from `src/lib/commercial.ts`; name required for inquiries; email; optional organization; message of 20–2,000 characters required for inquiries; boolean newsletterConsent; contactConsent true for inquiries and false for newsletter-only requests; privacyVersion `2026-12-commercial-v1`; attribution object.

Allowed services: research-communication, operations-sports, institutional-training, educational-resources, partnership, sponsorship, digital-resources, general. Newsletter uses general. Body maximum is 16,000 bytes; name maximum 100 characters, organization 160, email 254, landing path 160. Campaign values match `[A-Za-z0-9][A-Za-z0-9_.~-]{0,79}`. Allowed attribution: utm_source, utm_medium, utm_campaign, utm_content, utm_term and landing_path. URLs, email-address syntax and query strings are rejected in attribution. Do not put personal data in campaign labels.

Successful capture: HTTP 202 `{ "ok": true, "reference": "<commercial record UUID>" }`. This means persisted request, not subscription activation, booking, proposal acceptance or payment. Failures never include database detail or private records. No CORS permission is exposed; the website uses its same-origin trusted proxy.

Stage body: id, revision, stage, evidence; opportunityId is required for proposal and later tracking. The server selects the acting member; no client-supplied actor or approver is accepted.

## Required configuration

Set runtime values using approved Netlify Functions-scoped secret management, never frontend-prefixed variables or TOML values. This work did not set any value.

| Name                               | Purpose                                                                                                                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| COMMERCIAL_MODE                    | Unset means disabled. `sandbox` is nonproduction/local only and accepts `.invalid` addresses. `live` additionally requires a published production deployment and separate approval flag. |
| COMMERCIAL_INTAKE_TOKEN            | 43–128 base64url characters; at least 32 random bytes. Shared only with the trusted server proxy. Set as secret in the correct context.                                                  |
| CRM_PREVIEW_DATABASE_APPROVED      | Exact `true` only after verifying a fresh synthetic database in that preview. Leave unset for UI-only previews.                                                                          |
| COMMERCIAL_LIVE_APPROVED           | Exact `true` only after separate reviewed production activation; never set in this implementation run.                                                                                   |
| NETLIFY_DB_URL / NETLIFY_DB_DRIVER | Existing provider-managed database adapter inputs. Do not copy production connection strings into previews or public logs.                                                               |

Existing CRM_OWNER_ID and existing invite-only Identity membership continue to control staff access. Reading commercial records requires an active owner or explicit commercial grant. Changing stages requires owner, or active manager plus commercial grant. HR permission alone does not grant commercial access, and commercial permission does not grant HR access.

Inspected CRM site-level environment variable names on December 12, 2026: CRM_OWNER_ID, CRM_EDUCATION_ENVIRONMENT, CRM_HOSTED_EDUCATION_ENABLED, CRM_WEBSITE_INTAKE_HMAC_KEY, CRM_WEBSITE_INTAKE_MODE, CRM_WEBSITE_INTAKE_PREVIEW_ORIGIN, EPDG_HOSTED_PRACTICE_HANDOFF_ENABLED and EPDG_HOSTED_PRACTICE_HANDOFF_KEY. No payment-provider variables were found at this site level. Team-shared variables were not inspected, so provider absence across the entire account is not asserted. No values were logged.

## Payment, invoicing and marketplace architecture (proposed; not active)

No payment provider implementation or usable sandbox configuration was found in this CRM. No checkout, charge, invoice or webhook is claimed as working. Do not add a new paid provider or activate live mode without approval.

1. Use the approved existing provider's hosted checkout and hosted invoices so card data never reaches Emerson forms, logs, browser storage or CRM. Backend secrets must be Functions-scoped; test keys and webhook secrets must be separated from live contexts.
2. A server-side, versioned product/price catalog maps approved resource IDs to provider price IDs, currency, deliverable revision and fulfillment policy. The client can send only a catalog ID and request UUID, never an authoritative amount, account, discount or payment URL. Draft/unreviewed resources must not be purchasable.
3. An authenticated server adapter creates a checkout session or invoice with provider idempotency keyed to an immutable approved quote/version. Secure response allowlists only the approved provider's HTTPS hosted destination. Apply access restrictions to invoice creation and record only provider IDs, amount/currency and state.
4. A separate webhook handler reads exact raw bytes, verifies the provider's signature and bounded timestamp against the configured endpoint secret, and deduplicates provider event IDs transactionally. Reject mismatched mode/account/currency/amount/quote; retrieve the event/payment from the provider before marking paid. The browser return page is never payment evidence.
5. Add append-only invoice/payment/refund events and authorized reconciliation. Only verified paid/settled events may update commercial payment state. Partial, pending, failed, refunded and disputed amounts stay distinct; Closed Won and invoices issued are not revenue collected.
6. Fulfillment requires an approved deliverable, paid entitlement (or explicitly approved free access), and completed security/review gates. Digital downloads use expiring authorized links; do not expose storage keys publicly. Refund/cancellation and withdrawal events revoke applicable future access while retaining audit evidence.
7. Before release, test successful payment, decline, abandoned session, invalid/replayed webhook, duplicate delivery, amount mismatch, refund and unauthorized invoice/fulfillment access using provider sandbox only. Confirm reconciliation and financial reporting with the owner. Until then, the payment stages stay gated.

Newsletter production also needs a reviewed provider confirmation workflow, signed single-use confirmation tokens, consent evidence, unsubscribe handling and suppression synchronization. Pending opt-in is not authority to send a campaign. Privacy notice text and retention/erasure procedures require approval; this implementation stores only necessary inquiry fields, has no uploads and no automatic lead deletion. Expired nonidentifying rate-limit windows are purged during capture after 24 hours.

## Migration application, verification and compensation

Generated schema migration: `netlify/database/migrations/20261212185303_commercial_lead_pipeline/migration.sql` and matching Drizzle snapshot. Creates three new tables, two foreign keys and a chronological index; enables RLS and revokes PUBLIC access. It is forward-only and guarded for repeat execution. No production migration was executed.

Review SQL and take the provider-supported database snapshot before any approved application. First apply to a fresh synthetic database. Never point the test harness at a hosted/production URL. The service database role must be the authorized server owner (or a separately reviewed service role); no anonymous/public RLS policy is supplied. Confirm this policy against the actual Netlify role before activation.

Provider migration deployment must include exactly the reviewed generated migration at the reviewed commit. For an administrator-controlled SQL rehearsal, execute the file within a transaction using the isolated database connection managed outside shell history. Do not paste a connection string into commands or chat. Run the migration twice in the synthetic database to verify idempotency. Check:

```sql
SELECT tablename, rowsecurity FROM pg_tables
WHERE schemaname = 'public' AND tablename LIKE 'crm_commercial_%';
SELECT conname, convalidated FROM pg_constraint
WHERE conrelid = 'crm_commercial_events'::regclass;
SELECT grantee, privilege_type FROM information_schema.role_table_grants
WHERE table_name LIKE 'crm_commercial_%' AND grantee = 'PUBLIC';
SELECT to_regclass('public.crm_commercial_leads_created_idx');
```

Expected: all three tables have RLS enabled; both event foreign keys validate; no PUBLIC grants; chronological index exists. Use synthetic API tests for duplicate requests, changed idempotency payloads, sixth request quota rejection, unauthorized roles, suppression, stale updates, proposal authority and payment-stage denial. Verify existing HR/student table counts are unchanged; do not return row contents in evidence.

Compensation is to disable COMMERCIAL_MODE, remove the preview approval flag if applicable, and fix forward: prepare a reviewed revert/correction commit and deploy freshly built artifacts from that commit. Do not republish an older artifact whose schema or configuration may no longer match. Retain additive tables and audit history for controlled review; do not drop tables, rewrite events, or delete production records as a rollback. Provider restore is a separately reviewed disaster-recovery operation, not an automatic reversal.

## Exact release sequence

1. Review complete branch diff, this migration, privacy/content approvals, existing main-versus-production differences and test results. Record final commit SHA.
2. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` using the existing supported Node range. Keep the lockfile unchanged.
3. UI-only preview: explicitly override COMMERCIAL_MODE=off, CRM_PREVIEW_DATABASE_APPROVED=false and clear the database URL/intake token for that draft as described below. Preserve Netlify nonproduction SSO. Upload locally built artifacts to a draft deploy, with no build/migration/provisioning step; inspect the deployment tool behavior first. Verify both `/api/crm` and `/api/commercial/pipeline` return the explicit disabled response before any database access. Do not use `--prod`.
4. Functional preview: independently provision/verify a fresh synthetic-only database, apply/verify the additive migration there, use invited test staff, then scope sandbox mode, token and preview database approval only to that preview. Use `.invalid` addresses and never real applicant/student data. Record actual remote end-to-end evidence and preview URLs.
5. Obtain review of the concrete pinned preview and separately authorize production publication/migration/configuration. Do not merge or publish unreviewed changes. Payment/newsletter sending remains a separate gated delivery.
6. After authorization, snapshot the production DB, apply the reviewed additive migration using provider controls, verify RLS/grants with the authorized server role, and deploy the exact reviewed commit to the existing CRM site. Scope live commercial flags/token only after privacy and intake approval. Confirm active owner/limited staff permissions and non-sensitive synthetic smoke requests. Keep previous production deploy and DB snapshot IDs in release evidence for diagnosis and separately reviewed recovery.
7. Monitor only aggregate errors/quotas and conversion counts. Do not log form contents, email addresses, tokens or raw IPs. If verification fails, disable intake and publish a reviewed fix-forward/revert commit from fresh artifacts; do not weaken SSO, Identity or data permissions.

## Verification and limitations

Verification results are updated in the final check record below. Unit/API/persistence tests use mocked Identity and an in-memory database adapter. These verify contracts and branches, not actual PostgreSQL concurrency, hosted Identity behavior, RLS execution or production integration. No local PostgreSQL binaries were available in the inspected Codex work directories, so migration execution remains outstanding. No payment sandbox call was available. Local component browser checks are recorded below; full hosted Identity, site-shell and database checks remain separate requirements.

There is no pagination beyond the newest 200 captures yet, and no revenue calculation. No email confirmation/unsubscribe provider, checkout adapter, payment webhook, refund reconciliation or digital fulfillment is active. Commercial newsletter pending status and unverified payment guards prevent overstating completion.

## Final local check record — December 12, 2026

- Locked dependency installation succeeded with pnpm 11.25.0 and Node 24.22.3 (within this repository's existing supported Node range). No manifest/lockfile update.
- TypeScript typecheck: passed.
- ESLint: passed.
- Full Vitest suite: **278 passed, 106 skipped**; 28 test files passed and 7 opt-in integration files skipped. Skips are not counted as successful database/hosted verification.
- Final Vite client/SSR production build: passed (local artifacts only; not a production deployment).
- Generated snapshot comparison: all preexisting schema definitions unchanged; only commercial definitions added.
- Migration static check: three guarded CREATE TABLE statements, two guarded foreign keys, RLS on all three tables, no PUBLIC grants, no DROP/TRUNCATE/data mutation statements.
- Independent security review found two issues (stale displayed no-contact state and unverified delivery tracking); both were fixed and covered by regression tests. Final source review reported no remaining substantive finding.
- No hosted CRM submission, database migration execution, payment sandbox transaction, newsletter send or live staff-role test was performed. No preview URL is claimed by this subtask.

Modified existing files: db/schema.ts; netlify/functions/crm.mts; src/workspace.tsx; src/lib/crm-api.test.ts.

Added files: netlify/functions/commercial.mts; netlify/functions/lib/commercial-protocol.mts; commercial-store.mts; commercial-milestone.mts; commercial-suppression.mts; preview-database-gate.mts; src/lib/commercial.ts; src/components/commercial-workspace.tsx; commercial-workspace.css; commercial-workspace.test.tsx; src/lib/commercial.test.ts; commercial-api.test.ts; commercial-store.test.ts; commercial-milestone.test.ts; commercial-migration.test.ts; preview-database-gate.test.ts; the generated migration.sql/snapshot.json pair; and this report. Paths in each grouped list retain their stated directory prefix.

- Additional cross-repository local check: six actual frontend proxy output → CRM validator cases passed (TEE/TEA/EPDG × inquiry/newsletter, including Unicode and maximum field bounds). These used no network or database and are separate from the 278-test CRM suite.

## UI-only draft deployment inspection — December 12, 2026

Netlify CLI 27.13.0 was inspected from the existing local installation. This is a deployment procedure, not a claim that a draft was uploaded by this subtask.

- `dist/commands/deploy/deploy.js`, `handleBuild`: `--no-build` returns before `runBuild`, so the database build plugin/provisioning step does not run. User Functions and the existing framework server wrapper are still bundled for upload.
- `dist/commands/deploy/index.js`: `--draft` is supported and deliberately hidden from help (`hideHelp(true)`). It conflicts with both production flags. `--context` is explicitly incompatible with `--no-build`.
- `dist/utils/deploy/deploy-site.js` and `process-files.js`: no-build can still upload previously generated `.netlify/internal/db/migrations`. This directory must be absent before UI-only upload. Source `netlify/database/migrations` is not automatically included by this path.
- Both `.netlify/internal/db/migrations` and `dist/client/.netlify/internal/db/migrations` were absent. Both `.netlify/deploy-config` and `dist/client/.netlify/deploy-config` were absent. The only framework artifact under `.netlify` was `v1/functions/server.mjs`, importing the locally built SSR server.
- Deploy-only `--env` overrides, including empty strings, are preserved by this CLI. They do not update site-level settings. Clearing the database URL provides a second fail-closed boundary alongside the unpublished-deployment guard.

From the clean CRM worktree, after rebuilding the reviewed commit and rechecking those artifact paths, use the already installed CLI:

```powershell
node 'C:\Users\lhele\Documents\ChatGPT\The Emerson Empire Project\.tools\netlify\node_modules\netlify-cli\bin\run.js' deploy `
  --no-build --draft `
  --site c83673f3-4449-4ede-b336-33bb3d816de8 `
  --dir dist/client --functions netlify/functions --skip-functions-cache `
  --env 'COMMERCIAL_MODE=off' `
  --env 'CRM_PREVIEW_DATABASE_APPROVED=false' `
  --env 'NETLIFY_DB_URL=' `
  --env 'COMMERCIAL_INTAKE_TOKEN=' `
  --json --message 'Emerson-James CRM UI review REVIEWED_SHA'
```

Replace REVIEWED_SHA with the recorded clean commit. Do not add `--context`, `--prod`, `--prod-if-unlocked`, `--trigger` or `--upload-source-zip`. Do not invoke a remote build. Preserve the site's existing SSO and invite-only Identity settings.

After upload, record the draft URL/deploy ID, verify the published production deployment is unchanged and inspect migration metadata for absence. With an authorized reviewer, verify both CRM APIs fail closed in the draft before database access; a platform SSO response is a protection boundary, not API functional evidence. The UI-only preview cannot demonstrate persisted leads, staff roles or production database behavior. Do not set the preview approval flag merely to make the UI work.

## Local browser component check

A temporary localhost-only Vite harness rendered the actual CommercialWorkspace component with synthetic `.invalid` records. All API calls were intercepted in the browser, external requests were blocked, and no Identity session or database was used. The harness used existing Playwright, Chrome and axe installations; no dependency was added. It is outside published artifacts and removed after verification.

- Viewports 1366×900, 390×844 and 320×740: no horizontal overflow; zero automated axe violations in each rendered view. Manually inspected the mobile screenshot, including a 160-character unbroken organization name.
- Controls: existing sales opportunity input and selects have 44px minimum height, inherited font and visible keyboard focus. Keyboard Tab reaches the evidence field with a 3px outline.
- Mocked stage submission recorded the expected ID, revision, stage and evidence once. Company/stage filters, empty captures, unavailable counts and error state passed; zero page errors.
- These are component checks with mocked responses, not hosted authentication, real form persistence or full CRM-shell accessibility certification. Screenshots and JSON evidence remain under the local ignored `node_modules/.cache/commercial-browser` directory.
