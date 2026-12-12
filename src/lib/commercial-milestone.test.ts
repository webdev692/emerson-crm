// @vitest-environment node
import { expect, it } from 'vitest'
import { verifyCommercialMilestone } from '../../netlify/functions/lib/commercial-milestone.mts'
import type { FoundationRecord } from './foundation'
const actor = {
  name: 'Synthetic owner',
  id: 'owner',
  active: true,
  role: 'owner',
  commercial: true,
}
const opportunity = '10000000-0000-4000-8000-000000000001'
const record = (
  id: string,
  kind: string,
  data: FoundationRecord['data'],
  parentId: string | null = null,
): FoundationRecord => ({
  id,
  kind,
  title: 'Synthetic record',
  revision: 1,
  ownerId: 'owner',
  parentId,
  organizationId: null,
  access: 'record',
  createdAt: '2026-12-01T00:00:00.000Z',
  data,
})
const rows = () => [
  record(opportunity, 'opportunity', {
    email: 'lead@example.invalid',
    stage: 'S7',
    proposalId: 'proposal',
  }),
  record('proposal', 'proposal', { validUntil: '2099-12-31' }, opportunity),
  record(
    'approval',
    'approval',
    { targetRevision: 1, decision: 'approved' },
    'proposal',
  ),
  record(
    'sent',
    'activity',
    { activityType: 'Proposal sent', proposalId: 'proposal' },
    opportunity,
  ),
]
it('requires existing commercial approval before proposal tracking', () => {
  expect(() =>
    verifyCommercialMilestone(
      actor,
      rows(),
      'lead@example.invalid',
      'Proposal Submitted',
      opportunity,
    ),
  ).not.toThrow()
  expect(() =>
    verifyCommercialMilestone(
      actor,
      rows(),
      'lead@example.invalid',
      'Proposal Submitted',
      undefined,
    ),
  ).toThrow()
  const rejected = rows()
  rejected[2].data.decision = 'rejected'
  expect(() =>
    verifyCommercialMilestone(
      actor,
      rejected,
      'lead@example.invalid',
      'Proposal Submitted',
      opportunity,
    ),
  ).toThrow()
})
it('rejects mismatched commercial identity and private HR references', () => {
  expect(() =>
    verifyCommercialMilestone(
      actor,
      rows(),
      'other@example.invalid',
      'Proposal Submitted',
      opportunity,
    ),
  ).toThrow()
  const privateRows = rows()
  privateRows[0].access = 'hr'
  expect(() =>
    verifyCommercialMilestone(
      actor,
      privateRows,
      'lead@example.invalid',
      'Proposal Submitted',
      opportunity,
    ),
  ).toThrow()
})
it('requires written acceptance, capacity and work order for Closed Won', () => {
  expect(() =>
    verifyCommercialMilestone(
      actor,
      rows(),
      'lead@example.invalid',
      'Closed Won',
      opportunity,
    ),
  ).toThrow()
  const ready = rows()
  Object.assign(ready[0].data, {
    stage: 'S8',
    writtenAcceptance: 'https://internal.example.invalid/acceptance',
    capacityStatus: 'Confirmed',
  })
  ready.push(
    record('order', 'workorder', { proposalId: 'proposal' }, opportunity),
  )
  expect(() =>
    verifyCommercialMilestone(
      actor,
      ready,
      'lead@example.invalid',
      'Closed Won',
      opportunity,
    ),
  ).not.toThrow()
})
it('does not require a sales opportunity for initial qualification', () => {
  expect(() =>
    verifyCommercialMilestone(
      actor,
      [],
      'lead@example.invalid',
      'Qualified Lead',
      undefined,
    ),
  ).not.toThrow()
})
