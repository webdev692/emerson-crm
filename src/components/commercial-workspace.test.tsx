import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CommercialWorkspace } from './commercial-workspace'
const lead = {
  id: '10000000-0000-4000-8000-000000000001',
  kind: 'inquiry',
  brand: 'TEE',
  service: 'general',
  name: 'Synthetic reviewer',
  email: 'test@example.invalid',
  organization: 'Synthetic institution',
  message: 'A synthetic professional inquiry.',
  stage: 'New Prospect',
  opportunityId: '40000000-0000-4000-8000-000000000001',
  newsletterStatus: 'pending-confirmation',
  contactPermission: 'Service follow-up only',
  attribution: { utm_source: 'linkedin' },
  revision: 1,
  createdAt: '2026-12-12T12:00:00Z',
  updatedAt: '2026-12-12T12:00:00Z',
}
const fetcher = vi.fn()
function mockWorkspace(canWrite: boolean, canAdvance = canWrite) {
  fetcher.mockImplementation(async (path: string) => ({
    ok: true,
    json: async () => {
      if (path.includes('/eligibility?'))
        return {
          currentStage: lead.stage,
          nextStage: 'Qualified Lead',
          canAdvance,
          currentEvidenceValid: true,
          newCommitmentHold: null,
          holds: [],
          missing: canAdvance
            ? []
            : ['Review confirmed need and its evidence.'],
          requirements: [],
          hasLinkedOpportunity: true,
          mode: 'synthetic-sandbox',
        }
      if (path.includes('/details?'))
        return {
          lead: {
            ...lead,
            consultation: {},
            offerId: '',
            assignedOwnerId: null,
          },
          canWrite,
          staff: [],
          followups: [],
          events: [],
          orders: [],
        }
      if (path === '/api/commercial/pipeline')
        return { leads: [lead], canWrite }
      if (path === '/api/commercial/stage') return { ok: true }
      throw new Error('Unexpected synthetic request')
    },
  }))
}
beforeEach(() => {
  fetcher.mockReset()
  vi.stubGlobal('fetch', fetcher)
})
it('shows unavailable rather than false zero counts when configuration or authorization fails', async () => {
  fetcher.mockResolvedValue({
    ok: false,
    json: async () => ({ error: 'Commercial workspace is not configured.' }),
  })
  render(<CommercialWorkspace />)
  expect(await screen.findByRole('alert')).toHaveTextContent('not configured')
  expect(
    screen.getByText('Commercial counts are unavailable.'),
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: /New Prospect/ }),
  ).not.toBeInTheDocument()
})
it('shows consent and attributed inquiry counts separately from revenue', async () => {
  mockWorkspace(false)
  render(<CommercialWorkspace />)
  await screen.findByText('TEE / linkedin: 1')
  await userEvent.click(
    screen.getByRole('button', { name: /Synthetic reviewer/ }),
  )
  expect(
    screen.getByText('Confirmation required; not subscribed'),
  ).toBeInTheDocument()
  expect(
    screen.getByText(/not unique visitors, conversion rates or revenue/),
  ).toBeInTheDocument()
  expect(
    screen.queryByLabelText('Evidence or reference supporting this stage'),
  ).not.toBeInTheDocument()
})
it('submits a bounded stage reference and current revision from the selected lead', async () => {
  mockWorkspace(true)
  render(<CommercialWorkspace />)
  await userEvent.click(
    await screen.findByRole('button', { name: /Synthetic reviewer/ }),
  )
  await screen.findByText('Required evidence is present for the next stage.')
  await userEvent.type(
    screen.getByLabelText('Evidence or reference supporting this stage'),
    'Reviewed needs reference A',
  )
  await userEvent.click(
    screen.getByRole('button', { name: 'Record Qualified Lead' }),
  )
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/commercial/stage',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          id: lead.id,
          revision: 1,
          stage: 'Qualified Lead',
          evidence: 'Reviewed needs reference A',
          opportunityId: lead.opportunityId,
        }),
      }),
    ),
  )
})

it('keeps stage submission disabled when shared evidence is missing', async () => {
  mockWorkspace(true, false)
  render(<CommercialWorkspace />)
  await userEvent.click(
    await screen.findByRole('button', { name: /Synthetic reviewer/ }),
  )
  await screen.findByText('Review confirmed need and its evidence.')
  expect(
    screen.getByRole('button', { name: 'Record Qualified Lead' }),
  ).toBeDisabled()
  expect(
    fetcher.mock.calls.some(([path]) => path === '/api/commercial/stage'),
  ).toBe(false)
})
