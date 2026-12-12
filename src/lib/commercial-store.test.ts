// @vitest-environment node
// Persistence contract tests use an in-memory adapter, not a hosted database.
import { beforeEach, expect, it, vi } from 'vitest'
type Row = Record<string, unknown>
type Predicate = (row: Row) => boolean
type Table = { table: string }
const fixture = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  factory: vi.fn(),
  locks: 0,
}))
vi.mock('../../db/schema', () =>
  Object.fromEntries(
    [
      'commercialLeads',
      'commercialEvents',
      'commercialRateLimits',
      'commercialSubscriptions',
      'commercialTokens',
      'commercialLifecycleEvents',
      'commercialFollowups',
      'commercialOrders',
      'commercialLedger',
      'members',
      'records',
    ].map((table) => [
      table,
      Object.fromEntries([
        ['table', table],
        ...[
          'id',
          'idempotencyKey',
          'leadId',
          'payloadHash',
          'key',
          'windowStarted',
          'count',
          'kind',
          'identity',
          'stage',
          'revision',
          'createdAt',
          'brand',
          'service',
          'name',
          'email',
          'organization',
          'message',
          'newsletterStatus',
          'contactPermission',
          'attribution',
          'updatedAt',
          'offerId',
          'offerSnapshot',
          'consultation',
          'assignedOwnerId',
          'opportunityId',
          'status',
          'preferences',
          'privacyVersion',
        ].map((field) => [field, field]),
      ]),
    ]),
  ),
)
vi.mock('drizzle-orm', () => ({
  eq: (key: string, value: unknown) => (row: Row) => row[key] === value,
  and:
    (...filters: Predicate[]) =>
    (row: Row) =>
      filters.every((filter) => filter(row)),
  lt: (key: string, value: Date) => (row: Row) => (row[key] as Date) < value,
  sql: () => ({}),
}))
vi.mock('../../db/index', () => ({ database: fixture.factory }))
import {
  captureCommercial,
  commercialMember,
  listCommercial,
  updateCommercial,
} from '../../netlify/functions/lib/commercial-store.mts'
import {
  parseCapture,
  parseStage,
} from '../../netlify/functions/lib/commercial-protocol.mts'
const owner = {
  id: '10000000-0000-4000-8000-000000000001',
  email: 'owner@example.invalid',
  name: 'Synthetic owner',
  role: 'owner',
  active: true,
  commercial: true,
  hr: false,
  createdAt: new Date(),
}
const sample = (overrides = {}) =>
  parseCapture({
    idempotencyKey: '20000000-0000-4000-8000-000000000001',
    rateKey: 'a'.repeat(64),
    kind: 'inquiry',
    brand: 'TEE',
    service: 'general',
    name: 'Synthetic lead',
    email: 'lead@example.invalid',
    message: 'Review my service request.',
    newsletterConsent: true,
    contactConsent: true,
    privacyVersion: '2026-12-commercial-v1',
    attribution: { utm_source: 'linkedin' },
    ...overrides,
  })
const database = () => {
  const project = (row: Row, selection?: Record<string, string>) =>
    selection
      ? Object.fromEntries(
          Object.entries(selection).map(([key, field]) => [key, row[field]]),
        )
      : { ...row }
  const query = (table: Table, selection?: Record<string, string>) => {
    let predicate: Predicate = () => true
    let maximum = Infinity
    const run = () =>
      Promise.resolve(
        fixture.rows[table.table]
          .filter(predicate)
          .slice(0, maximum)
          .map((row) => project(row, selection)),
      )
    const chain = {
      where(filter: Predicate) {
        predicate = filter
        return chain
      },
      orderBy() {
        return chain
      },
      limit(max: number) {
        maximum = max
        return chain
      },
      then: ((yes, no) => run().then(yes, no)) as Promise<Row[]>['then'],
    }
    return chain
  }
  return {
    select: (selection?: Record<string, string>) => ({
      from: (table: Table) => query(table, selection),
    }),
    transaction: async <T>(work: (tx: unknown) => Promise<T>) =>
      work(database()),
    execute: async () => {
      fixture.locks += 1
    },
    delete: (table: Table) => ({
      where: async (predicate: Predicate) => {
        fixture.rows[table.table] = fixture.rows[table.table].filter(
          (row) => !predicate(row),
        )
      },
    }),
    insert: (table: Table) => ({
      values: (input: Row) => {
        const row = {
          id:
            '30000000-0000-4000-8000-' +
            String(fixture.rows[table.table].length + 1).padStart(12, '0'),
          stage: 'New Prospect',
          revision: 1,
          paymentStatus: 'unverified',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...input,
        }
        const add = () => {
          fixture.rows[table.table].push(row)
          return [row]
        }
        return {
          returning: async (selection?: Record<string, string>) =>
            add().map((item) => project(item, selection)),
          onConflictDoUpdate: async ({ set }: { set: Row }) => {
            const previous = fixture.rows[table.table].find(
              (item) => item.key === input.key,
            )
            if (previous) Object.assign(previous, set)
            else add()
          },
          then: ((yes, no) => Promise.resolve(add()).then(yes, no)) as Promise<
            Row[]
          >['then'],
        }
      },
    }),
    update: (table: Table) => ({
      set: (values: Row) => ({
        where: async (predicate: Predicate) => {
          fixture.rows[table.table]
            .filter(predicate)
            .forEach((row) => Object.assign(row, values))
        },
      }),
    }),
  }
}
beforeEach(() => {
  fixture.rows = {
    commercialLeads: [],
    commercialEvents: [],
    commercialRateLimits: [],
    commercialSubscriptions: [],
    commercialTokens: [],
    commercialLifecycleEvents: [],
    commercialFollowups: [],
    commercialOrders: [],
    commercialLedger: [],
    members: [{ ...owner }],
    records: [
      {
        id: 'private-applicant',
        kind: 'application',
        access: 'hr',
        data: { email: 'student@example.invalid', resume: 'PRIVATE' },
      },
    ],
  }
  fixture.locks = 0
  fixture.factory.mockImplementation(database)
})
it('stores commercial leads separately and keeps marketing consent pending', async () => {
  const result = await captureCommercial(sample())
  expect(result.ok).toBe(true)
  expect(fixture.rows.commercialLeads[0]).toMatchObject({
    newsletterStatus: 'pending-confirmation',
    contactPermission: 'Service follow-up only',
    stage: 'New Prospect',
  })
  expect(fixture.rows.records).toHaveLength(1)
  expect(JSON.stringify(await listCommercial(owner))).not.toMatch(
    /PRIVATE|student|applicant|payloadHash|rateKey/,
  )
  expect(fixture.locks).toBe(2)
})
it('returns the same reference for retries and rejects changed payloads', async () => {
  const one = await captureCommercial(sample())
  const two = await captureCommercial(sample({ rateKey: 'b'.repeat(64) }))
  expect(two).toEqual(one)
  expect(fixture.rows.commercialLeads).toHaveLength(1)
  await expect(
    captureCommercial(
      sample({ message: 'Changed request for professional services' }),
    ),
  ).rejects.toMatchObject({ status: 409 })
})
it('persists a five-per-hour quota and permits exact retries at the limit', async () => {
  for (let i = 1; i <= 5; i++)
    await captureCommercial(
      sample({
        idempotencyKey: `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      }),
    )
  await expect(
    captureCommercial(
      sample({ idempotencyKey: '20000000-0000-4000-8000-000000000006' }),
    ),
  ).rejects.toMatchObject({ status: 429 })
  expect((await captureCommercial(sample())).ok).toBe(true)
  expect(fixture.rows.commercialLeads).toHaveLength(5)
})
it('never upgrades a suppressed email through intake', async () => {
  fixture.rows.records.push({
    kind: 'suppression',
    data: { identity: 'lead@example.invalid' },
  })
  await captureCommercial(sample())
  expect(fixture.rows.commercialLeads[0]).toMatchObject({
    contactPermission: 'Do not contact',
    newsletterStatus: 'suppressed',
  })
  const id = String(fixture.rows.commercialLeads[0].id)
  await expect(
    updateCommercial(
      owner,
      parseStage({
        id,
        revision: 1,
        stage: 'Qualified Lead',
        evidence: 'Review',
      }),
    ),
  ).rejects.toMatchObject({ status: 403 })
})
it('rechecks revoked membership and requires commercial permission', async () => {
  fixture.rows.members[0].active = false
  await expect(commercialMember(owner.id)).rejects.toMatchObject({
    status: 403,
  })
  fixture.rows.members[0] = { ...owner, role: 'manager', commercial: false }
  await expect(commercialMember(owner.id)).rejects.toMatchObject({
    status: 403,
  })
})
function seedEarlySalesEvidence(lead: Row) {
  const opportunityId = '40000000-0000-4000-8000-000000000001'
  const sourceEvidence = 'https://evidence.example.invalid/source'
  lead.opportunityId = opportunityId
  fixture.rows.records.push({
    id: opportunityId,
    kind: 'opportunity',
    access: 'record',
    ownerId: owner.id,
    data: {
      email: lead.email,
      stage: 'S1',
      sourceEvidence,
      sourceCategory: 'Verified business website',
    },
  })
  for (const [index, activityType] of [
    'Contact',
    'Client initiated contact',
  ].entries())
    fixture.rows.records.push({
      id: 'synthetic-activity-' + index,
      kind: 'activity',
      access: 'record',
      ownerId: owner.id,
      parentId: opportunityId,
      data: {
        activityType,
        contactEvent: true,
        occurredAt: '2026-01-01T12:00:00.000Z',
        evidence: 'https://evidence.example.invalid/contact',
      },
    })
  fixture.rows.commercialLifecycleEvents.push({
    leadId: lead.id,
    kind: 'qualification-reviewed',
    payload: {
      opportunityId,
      sourceEvidence,
      sourceCategory: 'Verified business website',
      confirmedNeed: 'Synthetic service need',
      buyerRole: 'Synthetic budget owner',
      evidence: 'https://evidence.example.invalid/qualification',
    },
  })
}
it('records sequential stage evidence and rejects stale revision and stage skipping', async () => {
  await captureCommercial(sample())
  seedEarlySalesEvidence(fixture.rows.commercialLeads[0])
  const id = String(fixture.rows.commercialLeads[0].id)
  const input = parseStage({
    id,
    revision: 1,
    stage: 'Qualified Lead',
    evidence: 'Needs fit reviewed',
  })
  await updateCommercial(owner, input)
  expect(fixture.rows.commercialEvents[0]).toMatchObject({
    actorId: owner.id,
    fromStage: 'New Prospect',
    toStage: 'Qualified Lead',
  })
  await expect(updateCommercial(owner, input)).rejects.toMatchObject({
    status: 409,
  })
  await expect(
    updateCommercial(
      owner,
      parseStage({
        id,
        revision: 2,
        stage: 'Closed Won',
        evidence: 'Cannot skip',
      }),
    ),
  ).rejects.toMatchObject({ status: 409 })
})
it('does not convert won stage into payment or revenue', async () => {
  await captureCommercial(sample())
  Object.assign(fixture.rows.commercialLeads[0], { stage: 'Closed Won' })
  const id = String(fixture.rows.commercialLeads[0].id)
  await expect(
    updateCommercial(
      owner,
      parseStage({
        id,
        revision: 1,
        stage: 'Payment Collected',
        evidence: 'No provider evidence',
      }),
    ),
  ).rejects.toMatchObject({ status: 409 })
  expect(fixture.rows.commercialLeads[0].stage).toBe('Closed Won')
})

it('honors permanent organization suppression through an existing matching contact without merging data', async () => {
  fixture.rows.records.push({
    kind: 'contact',
    organizationId: 'suppressed-organization',
    data: { email: 'lead@example.invalid' },
  })
  fixture.rows.records.push({
    kind: 'suppression',
    organizationId: 'suppressed-organization',
    data: { identity: 'organization.example.invalid' },
  })
  await captureCommercial(sample())
  expect(fixture.rows.commercialLeads[0]).toMatchObject({
    contactPermission: 'Do not contact',
    newsletterStatus: 'suppressed',
  })
  expect(fixture.rows.records).toHaveLength(3)
})
it('records newsletter-only consent without service follow-up authority', async () => {
  await captureCommercial(
    sample({
      kind: 'newsletter',
      name: '',
      message: '',
      contactConsent: false,
      newsletterConsent: true,
    }),
  )
  expect(fixture.rows.commercialLeads[0]).toMatchObject({
    contactPermission: 'Newsletter confirmation only',
    newsletterStatus: 'pending-confirmation',
  })
})

it('overlays later permanent no-contact restrictions without disclosing matching records', async () => {
  await captureCommercial(sample())
  fixture.rows.records.push({
    kind: 'suppression',
    organizationId: null,
    data: { identity: 'lead@example.invalid', privateNotes: 'NEVER RETURN' },
  })
  const result = await listCommercial(owner)
  expect(result.leads[0]).toMatchObject({
    contactPermission: 'Do not contact',
    newsletterStatus: 'suppressed',
  })
  expect(JSON.stringify(result)).not.toContain('NEVER RETURN')
})
it('does not equate payment or internal handoff with completed fulfillment', async () => {
  await captureCommercial(sample())
  Object.assign(fixture.rows.commercialLeads[0], {
    stage: 'Payment Collected',
    paymentStatus: 'confirmed',
  })
  await expect(
    updateCommercial(
      owner,
      parseStage({
        id: String(fixture.rows.commercialLeads[0].id),
        revision: 1,
        stage: 'Delivered',
        evidence: 'No verified fulfillment',
      }),
    ),
  ).rejects.toMatchObject({ status: 409 })
})

it.each([
  { service: 'institutional-training' },
  { service: 'general', consultation: { type: 'training' } },
  {
    service: 'general',
    offerSnapshot: { serviceId: 'institutional-training' },
  },
])(
  'permits institutional qualification but rejects scheduling while capacity is pending: %j',
  async (identity) => {
    await captureCommercial(sample())
    const lead = fixture.rows.commercialLeads[0]
    Object.assign(lead, identity)
    seedEarlySalesEvidence(lead)
    const id = String(lead.id)
    for (const [index, stage] of [
      'Qualified Lead',
      'Contacted',
      'Engaged',
    ].entries()) {
      await updateCommercial(
        owner,
        parseStage({
          id,
          revision: index + 1,
          stage,
          evidence: 'Synthetic manual qualification',
        }),
      )
    }
    const before = JSON.stringify(lead)
    const events = fixture.rows.commercialEvents.length
    await expect(
      updateCommercial(
        owner,
        parseStage({
          id,
          revision: 4,
          stage: 'Discovery Scheduled',
          evidence: 'Client claims capacity approval',
        }),
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(JSON.stringify(lead)).toBe(before)
    expect(fixture.rows.commercialEvents).toHaveLength(events)
    expect(lead.stage).toBe('Engaged')
  },
)
