import type {
  FoundationMember,
  FoundationRecord,
} from '../../../src/lib/foundation'
import { createFoundationRead } from './foundation.mts'
import { normalize } from '../../../src/lib/rules'
import {
  commercialStages,
  type CommercialStage,
} from '../../../src/lib/commercial'
import { requireValue, uuid } from './commercial-protocol.mts'

// This pipeline reports existing sales authority; it does not approve offers.
export function verifyCommercialMilestone(
  actor: FoundationMember,
  rows: FoundationRecord[],
  email: string,
  stage: CommercialStage,
  opportunityId: string | undefined,
) {
  if (
    commercialStages.indexOf(stage) <
    commercialStages.indexOf('Proposal Submitted')
  )
    return
  requireValue(
    uuid(opportunityId),
    'Link the existing approved sales opportunity before proposal stages.',
    409,
  )
  const canRead = createFoundationRead(actor, rows)
  const opportunity = rows.find(
    (row) =>
      row.id === opportunityId &&
      row.kind === 'opportunity' &&
      row.access !== 'hr' &&
      canRead(row),
  )
  requireValue(
    opportunity && normalize(opportunity.data.email || '') === normalize(email),
    'An accessible opportunity for this commercial email is required.',
    409,
  )
  requireValue(
    ['S7', 'S8', 'S9'].includes(opportunity.data.stage || '') &&
      opportunity.data.suppressed !== true,
    'The existing opportunity has not passed proposal authority.',
    409,
  )
  const proposal = rows.find(
    (row) =>
      row.kind === 'proposal' &&
      row.id === opportunity.data.proposalId &&
      row.parentId === opportunity.id &&
      canRead(row),
  )
  requireValue(proposal, 'An accessible proposal version is required.', 409)
  const approvals = rows
    .filter(
      (row) =>
        row.kind === 'approval' &&
        row.parentId === proposal.id &&
        row.data.targetRevision === proposal.revision,
    )
    .sort(
      (a, b) =>
        new Date(String(b.createdAt)).getTime() -
        new Date(String(a.createdAt)).getTime(),
    )
  requireValue(
    approvals[0]?.data.decision === 'approved' &&
      (!proposal.data.validUntil ||
        proposal.data.validUntil >= new Date().toISOString().slice(0, 10)),
    'Current approval of the exact proposal revision is required.',
    409,
  )
  requireValue(
    rows.some(
      (row) =>
        row.kind === 'activity' &&
        row.parentId === opportunity.id &&
        row.data.activityType === 'Proposal sent' &&
        row.data.proposalId === proposal.id,
    ),
    'The matching proposal must have a recorded send event.',
    409,
  )
  if (
    commercialStages.indexOf(stage) >= commercialStages.indexOf('Closed Won')
  ) {
    requireValue(
      ['S8', 'S9'].includes(opportunity.data.stage || '') &&
        /^https:\/\/[^\s]+$/.test(opportunity.data.writtenAcceptance || '') &&
        opportunity.data.capacityStatus === 'Confirmed' &&
        rows.some(
          (row) =>
            row.kind === 'workorder' &&
            row.parentId === opportunity.id &&
            row.data.proposalId === proposal.id,
        ),
      'Written acceptance, confirmed capacity and a matching work order are required.',
      409,
    )
  }
}
