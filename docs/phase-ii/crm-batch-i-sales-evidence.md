# Batch I — Sales evidence and existing CRM authority

Date: December 12, 2026. Baseline: 8b21d4fee10ea842d08838e93f6136cac379b4d8. Development branch: codex/emerson-james-commercial-2027. This is a bounded implementation within the existing CRM, not approval to advance real accounts or send collateral.

## Source and mapping decision

The private original Sales Enablement Handbook section 8 proposes eleven commercial labels and minimum proof. It explicitly requests mapping to existing S1–S9; it does not approve a new authority model. The Sales Integration Registry is metadata-only, owner-review version 0.9.0: 119 existing offer/reference IDs and no new IDs. The runtime catalog remains empty. Source prices, alias relationships, held routes, public class registrations and private collateral remain unchanged.

The commercial overlay retains its existing eleven labels. The following is an implementation mapping for evidence review, not a renaming or replacement of S1–S9. The two sequences are not one-to-one: early prequalification does not certify S5, and the overlay may document events already recorded in the underlying opportunity.

| Commercial overlay  | Existing authority and required evidence                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New Prospect        | Captured unreviewed inquiry. S1 remains the underlying initial opportunity; attribution is not a verified business source.                                                                                |
| Qualified Lead      | Stored accessible opportunity, verified business source/category and append-only review of confirmed need, plausible buyer role and evidence. This prequalification is explicitly not formal S5 approval. |
| Contacted           | Actual authorized contact activity on the stored opportunity, with past event time and HTTPS evidence. Relevant S2 acknowledgment/contact records remain authoritative.                                   |
| Engaged             | Actual buyer-initiated reply/conversation evidence or completed discovery note. An outbound message alone does not qualify.                                                                               |
| Discovery Scheduled | S3 verified booking evidence plus confirmed discovery date, or an actual completed S4 meeting note. A consultation request alone never qualifies. Institutional capacity remains paused.                  |
| Proposal Submitted  | Latest completed discovery result S5, current exact approved proposal revision, current server-approved canonical terms/revision, explicit proposal link and actual delivery evidence under S7.           |
| Negotiation         | All proposal proof plus actual buyer questions after proposal delivery and recorded next steps/remaining approvals. No discount or change-order authority is inferred.                                    |
| Closed Won          | Existing S8 written acceptance, confirmed capacity and matching work order, with current proposal approval. Acceptance is not payment or revenue.                                                         |
| Payment Collected   | Matching service order/proposal revision/canonical parent, fully reconciled synthetic payment and no refund/cancellation. Product receipts, third-party payouts and internal transfers cannot substitute. |
| Delivered           | Current authorized S9 handoff, payment, completion evidence and separate completion-acceptance evidence. Internal handoff alone is not customer completion acceptance.                                    |
| Renewal or Referral | Valid paid/delivered chain plus explicit consent evidence and actual follow-up opportunity evidence. No automatic outreach, renewal billing or license extension.                                         |

Current opportunity hold/closure, suppression, stale approval, changed source proof, unmatched canonical proposal, missing payment and refunds produce review holds. Discovery eligibility uses the latest valid completed assessment, ordered by held time with deterministic update/creation/ID tie breakers; an old S5 result cannot override a later held result. Historical stage/revision records are retained; eligibility does not silently move records backward or repair evidence.

## Implemented behavior

A shared server evaluator, commercial-evidence.mts, powers both protected eligibility readout and stage/order/delivery/renewal guards. It uses the existing source records and append-only lifecycle events. The actor's current commercial permissions and all stage writes remain checked under advisory transaction lock 7031926. Optimistic revisions and one-step advancement remain enforced.

GET /api/commercial/eligibility?leadId=<UUID> returns stage requirements, missing proof, current holds and whether the next stage is eligible. It returns reason text rather than source record IDs, private names, email addresses or document contents. Restricted and inaccessible records cannot satisfy proof. Suppression contributes only an effective restriction. A query failure produces unavailable state, not a successful or empty proof checklist.

Two actions reuse /api/commercial/lifecycle and the existing event table:

- link-opportunity links an accessible, matching active opportunity without approving a proposal or stage. The stored link cannot be replaced by a same-email alternative, including after a proposal/order exists. Correcting an erroneous link requires a separately reviewed correction workflow.
- qualification-review requires confirmedNeed, buyerRole, an HTTPS evidence reference and a verified source/category on that linked opportunity. The event retains the source identity and formalS5Approval:false. A later source change invalidates that review until new evidence is recorded.

Existing link-proposal now requires this stored opportunity and the inquiry's canonical offer. Existing stage transitions, new synthetic orders and delivery/renewal/referral actions use that exact chain. Existing orders remain globally unique by proposal/revision; aliases, components and brand labels do not create extra orders or cash.

New Proposal Submitted, Negotiation, Closed Won and new-order commitments additionally require a current server-approved canonical offer, the captured registry revision and an exact digest of contractual scope, exclusions, price, turnaround, entity, components and classification. Missing, withdrawn or changed terms fail closed. The server registry is deployed configuration, never a browser-supplied approval list. Preview inquiry eligibility is separate from public publication and checkout approval; none is enabled by this implementation. All 119 actual offers remain unavailable in the empty runtime projection. Tests inject a synthetic approved registry only through Vitest module mocking.

A separate newCommitmentHold remains visible on historical records. Verified existing receipts and payment/delivery obligations can still be recorded against their immutable chain when this new-commitment gate changes; no history, order, receipt or stage is rewritten. Existing refunds, suppression and stale proposal approval continue to block unsafe progression.

Delivery actions additionally require acceptanceEvidence. Renewal/referral actions require consentEvidence and opportunityEvidence in addition to their existing completion/follow-up reference. These are manually reviewed evidence references, not a claim that the system independently authenticated an external agreement or contacted a buyer. Evidence URLs cannot contain credentials, query capabilities or fragments. Touched lifecycle action/status and allocation-brand enums reject arrays rather than coercing them to strings.

No schema, migration, dependency, secret, provider or production configuration changed. Existing G exact-version license terms/capabilities and H financial classification stay separate from this service sales pipeline.

## CRM experience

CommercialWorkspace displays the selected inquiry's current holds and requirements for its next stage. Advancement stays disabled while the readout is loading/unavailable or proof is missing; server validation repeats on save. The opportunity used for advancement comes from the stored inquiry link, removing the previous editable per-stage substitute ID.

The existing follow-up panel includes explicit opportunity linking and a small prequalification review form. It states that no linking/review action sends a proposal, books a consultation or grants formal S5 approval. Existing assignment, follow-up, commercial reporting, newsletter separation and institutional capacity notices remain.

The eligibility UI uses semantic headings/lists, live status/error messages, existing labels/styles and mobile layouts. Missing proof is not represented as zero financial activity. No draft sales brochure, proposal/discovery template, internal master catalog or other private source is attached to a public route.

## Verification and boundaries

- Targeted evidence/protocol/milestone tests: 25 passed, zero failed or skipped.
- Actual commercial HTTP-to-PostgreSQL suite: 29 passed, zero failed or skipped. It retains the prior 23 scenarios and adds privacy/missing-proof, actual activity proof/strict enums, foreign opportunity chain, refund/stale-approval holds, latest discovery reassessment and current canonical withdrawal/changed terms/revision cases. The withdrawal case preserves the existing receipt and paid stage.
- Full TypeScript check, touched-file ESLint and git diff whitespace check passed on the final source.
- Mocked local browser review: desktop 1366 px, mobile 390 px and narrow 320 px passed with no axe violations, horizontal overflow or page errors. Current proof, capacity and new-commitment hold messages were visible. Existing assignment/follow-up interactions and unavailable financial state passed.
- Browser data is explicitly mocked. HTTP/SQL tests use actual handlers and a fresh disposable loopback database with fictional Identity/source records. They are not hosted SSO, real customer activity, actual payment-provider transactions or verified source-document acceptance.

The integration runner recursively fingerprints netlify/functions, db, migrations, src/lib and frontend proxy contracts. The new server evaluator is included automatically. New proof fields are synthetic fixture evidence only; no real financial ledger or applicant/student information is imported.

Parent coordination owns final full-suite/build verification, exact source/artifact binding, review, commit and any API-disabled draft deployment. This implementation does not commit, push, deploy, migrate production, enable live modes or perform provider actions.

## Remaining release gates

All commercial/product/reconciliation/newsletter modes remain off in reviewed previews. Existing SSO and invitation-only Identity remain unchanged. Before any actual use, record owner approval of the exact offer, customer-safe collateral, recipient/sender, seller, capacity and source version, then review hosted access and operational evidence workflows. No actual message, booking, price change, invoice, signature request, recurring billing or live payment is authorized by these changes.

No automatic account import or stage advancement is provided. Admin corrections to wrong opportunity links, independent authentication of externally supplied evidence, actual provider reconciliation and operational delivery acceptance remain reviewed processes. A future production rollout must use the parent's reviewed deployment procedure and preserve existing data/immutable history. If proof checks fail, keep routes off and make a reviewed forward correction; do not remove evidence, downgrade access or silently bypass the existing authorities.
