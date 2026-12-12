// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  commercialEvidence,
  linkedCommercialOpportunity,
} from '../../netlify/functions/lib/commercial-evidence.mts'
import type { FoundationRecord } from './foundation'
const actor = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Synthetic manager',
  role: 'manager',
  commercial: true,
  active: true,
}
const opportunityId = '20000000-0000-4000-8000-000000000001'
const now = Date.parse('2026-12-12T12:00:00Z')
function input() {
  const opportunity: FoundationRecord = {
    id: opportunityId,
    kind: 'opportunity',
    title: 'Synthetic opportunity',
    ownerId: actor.id,
    parentId: null,
    organizationId: null,
    revision: 1,
    data: {
      email: 'buyer@example.invalid',
      stage: 'S1',
      sourceCategory: 'Inbound inquiry',
      sourceEvidence: 'https://source.example.invalid/business',
    },
  }
  return {
    actor,
    lead: {
      id: '30000000-0000-4000-8000-000000000001',
      kind: 'inquiry',
      stage: 'New Prospect',
      email: 'buyer@example.invalid',
      service: 'general',
      contactPermission: 'Service follow-up only',
      opportunityId,
      offerId: '',
      offerSnapshot: {},
      consultation: {},
    },
    rows: [opportunity],
    events: [
      {
        kind: 'qualification-reviewed',
        payload: {
          opportunityId,
          sourceCategory: 'Inbound inquiry',
          sourceEvidence: 'https://source.example.invalid/business',
          confirmedNeed: 'Verified synthetic need',
          buyerRole: 'Synthetic buyer hypothesis',
          evidence: 'https://evidence.example.invalid/review',
        },
      },
    ],
    orders: [],
    ledger: [],
    sandbox: true,
    now,
  }
}
function activity(
  type: string,
  patch: Record<string, unknown> = {},
): FoundationRecord {
  return {
    id: '40000000-0000-4000-8000-000000000001',
    kind: 'activity',
    title: 'Synthetic actual event',
    ownerId: actor.id,
    parentId: opportunityId,
    organizationId: null,
    revision: 1,
    data: {
      activityType: type,
      contactEvent: true,
      occurredAt: '2026-12-12T11:00:00Z',
      evidence: 'https://evidence.example.invalid/event',
      ...patch,
    },
  }
}
describe('current commercial sales evidence', () => {
  it('requires a stored link and reviewed proof rather than an overlay stage label', () => {
    const value = input()
    value.lead.opportunityId = ''
    value.events = []
    expect(commercialEvidence(value)).toMatchObject({
      canAdvance: false,
      hasLinkedOpportunity: false,
    })
    expect(() =>
      linkedCommercialOpportunity(actor, value.lead, value.rows),
    ).toThrow()
  })
  it('treats evidenced prequalification as distinct from formal discovery/proposal authority', () => {
    const result = commercialEvidence(input())
    expect(result.canAdvance).toBe(true)
    expect(
      result.requirements.find((row) => row.stage === 'Proposal Submitted')
        ?.met,
    ).toBe(false)
    expect(
      result.requirements
        .find((row) => row.stage === 'Proposal Submitted')
        ?.missing.join(' '),
    ).toContain('S5')
  })
  it('allows commercial readers to inspect proof without granting stage write authority', () => {
    const value = input()
    value.actor = { ...actor, role: 'viewer' }
    expect(commercialEvidence(value)).toMatchObject({
      canAdvance: false,
      currentEvidenceValid: true,
    })
  })
  it('requires an actual reply or conversation beyond an outbound message', () => {
    const value = input()
    value.lead.stage = 'Qualified Lead'
    value.rows.push(activity('Contact'))
    const result = commercialEvidence(value)
    expect(result.canAdvance).toBe(true)
    expect(
      result.requirements.find((row) => row.stage === 'Engaged')?.met,
    ).toBe(false)
  })
  it('rejects future events and booking requests as completed contact or verified booking', () => {
    const value = input()
    value.lead.stage = 'Qualified Lead'
    value.rows.push(activity('Contact', { occurredAt: '2026-12-13T11:00:00Z' }))
    expect(commercialEvidence(value).canAdvance).toBe(false)
    value.lead.consultation = { status: 'requested-not-booked' }
    expect(
      commercialEvidence(value).requirements.find(
        (row) => row.stage === 'Discovery Scheduled',
      )?.met,
    ).toBe(false)
  })
  it('invalidates a qualification review when its verified source changes', () => {
    const value = input()
    value.rows[0].data.sourceEvidence =
      'https://source.example.invalid/replaced'
    expect(commercialEvidence(value).canAdvance).toBe(false)
  })
  it('keeps restricted records and their identifiers out of the evidence readout', () => {
    const value = input()
    value.rows[0].access = 'hr'
    value.rows[0].title = 'SECRET HR PERSON'
    const result = commercialEvidence(value),
      encoded = JSON.stringify(result)
    expect(result.hasLinkedOpportunity).toBe(false)
    expect(encoded).not.toContain('SECRET HR PERSON')
    expect(encoded).not.toContain(opportunityId)
    expect(encoded).not.toContain('buyer@example.invalid')
  })
  it('does not let a foreign same-email opportunity replace the stored chain', () => {
    const value = input()
    expect(() =>
      linkedCommercialOpportunity(
        actor,
        value.lead,
        value.rows,
        '50000000-0000-4000-8000-000000000001',
      ),
    ).toThrow(/stored/)
  })
  it('does not reuse an older S5 when the latest completed discovery is unqualified', () => {
    const value = input()
    for (const [id, heldAt, result] of [
      ['old', '2026-12-12T09:00:00Z', 'S5'],
      ['new', '2026-12-12T10:00:00Z', 'H2'],
    ])
      value.rows.push({
        ...activity('Note'),
        id,
        kind: 'discovery',
        data: { heldAt, result },
        createdAt: heldAt,
        updatedAt: heldAt,
      })
    const result = commercialEvidence(value)
    expect(
      result.requirements
        .find((row) => row.stage === 'Proposal Submitted')
        ?.missing.join(' '),
    ).toContain('S5')
  })
})
