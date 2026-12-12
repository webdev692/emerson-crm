# CRM Batch E institutional capacity appendix

Date: December 12, 2026. This appendix supersedes only the earlier Phase II registry-count and institutional-capacity statements. The prior implementation/report evidence remains historical. Base CRM revision: e00229aa7a620994ea8e12d0ba9d8913c1412567.

## Owner decision and operating boundary

The owner confirmed: “Capacity pending; keep scheduling gated.” The existing 31.5-hour weekly class baseline is preserved. It is not treated as remaining capacity, instructor availability or permission to add sessions. No schedule, Eventbrite registration, fee waiver, existing class price, student record or internship workflow is changed.

Institutional service inquiries and training-type consultation requests can be received, reviewed, assigned and followed up manually. Qualification can advance through Engaged. The server rejects Discovery Scheduled and later institutional commercial stages with HTTP 409 while capacity is pending, before any lead/event mutation and under the existing authority/transaction lock. The same rule covers the canonical offer snapshot's institutional service. There is no environment switch or new staff permission that bypasses this gate. The CRM hides the blocked scheduling control and explains the pending capacity. Existing consultation states remain requested, reviewed, cancelled or reschedule-requested; none confirms an appointment. Client-supplied scheduled/confirmed/booked fields are rejected.

## Registry compatibility and original routing

Batch E adds 24 P offers to H24/D24/E20/A24, for 116 unique source offer/reference IDs. All remain draft and checkout-disabled. P identifiers fit the existing validated identifier shape; compatibility tests use P-TEST-001, a clearly synthetic fixture, never a private source offer. New public/preview offer projection remains empty. Three Batch E entries reference existing class tiers with non-proposed source prices; this does not authorize adding them to the new commercial catalog. Existing public registration entries are excluded from projection and their original routing remains authoritative.

The new order guard also rejects snapshots marked existingPublicCatalog, existing_registration, non_revenue, alias or free-price. It prevents repurposing original class registrations and free resources as new commercial orders. Historical receipts, snapshots, allocations, confirmed subscriptions and original source registries are not rewritten. This remains a local synthetic payment adapter, with no provider or live-payment activation.

## Proposed normalization diagnostic

The supplied legacy H/D-to-P normalization map remains a proposal requiring owner approval. It is not an alias override, migration, receipt correction or pricing instruction. CRM lookup continues to resolve only explicitly validated canonical relationships in the approved portable registry contract. No proposed cross-registry normalization is applied to lead IDs, immutable offer snapshots, historical orders, external-revenue totals or source originals. Before any future approved normalization, review identifier resolution, scope/price equivalence, duplicate billing risk and historical attribution; preserve the original IDs and evidence rather than rewriting receipts.

## Evidence and limits

Focused unit tests verify synthetic P compatibility/draft denial, manual-only institutional intake, all three institutional identity paths, unchanged early qualification, HTTP-409 scheduling denial without mutation, and original registration/non-revenue order rejection. Browser review at 1366, 390 and 320 pixels uses intercepted synthetic responses only: capacity notice visible, Discovery Scheduled control absent, zero axe violations or horizontal overflow, and assignment/follow-up still functional. Screenshots/results are retained in crm-batch-e-browser-evidence/. This does not claim hosted Identity or real calendar acceptance.

No schema migration, dependency change, original registry edit, production database action, class-price update or live booking occurred. Instructor/host capacity approval and a separately reviewed authoritative scheduling workflow remain required before opening institutional scheduling.
The synchronized runtime registry version is `v1-a529067317e89b6648c0296d`; it contains zero published offers. Portable JSON SHA-256: `6f0e5136e97f0bd56747f708728a8d3e08b7aae73c33bd7ad5031fba2382768b`. The source-audit workstream independently passed 18 registry tests and the full 116-source import validation. The CRM copy adds only its existing lint header to the portable JavaScript; canonical source values and mappings are unchanged.
Final ordinary CRM verification for this appendix: `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` passed. The ordinary suite executed 291 passing tests and skipped 129 opt-in cases; this is separate from the dedicated SQL evidence. No migration files or dependency files changed in Batch E.

Independent review additionally found that a pre-existing institutional lead already at Closed Won could bypass a stage-only pause through new sandbox order creation. The order transaction now applies the same capacity guard before any new order. Exact idempotent readback of previously created orders remains available; historical order/receipt evidence is not changed.

The final dedicated Batch E HTTP/PostgreSQL suite passed 23 of 23 cases with zero failures or skips, including the pre-existing Closed Won order path, original registration/free/alias denials, manual rescheduling and unchanged stage/revision/event assertions. Evidence is retained under batch-e/crm-integration/. Final test-source lint and TypeScript also passed. No test cluster remains running.
