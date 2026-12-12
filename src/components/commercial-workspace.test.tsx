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
  newsletterStatus: 'pending-confirmation',
  contactPermission: 'Service follow-up only',
  attribution: { utm_source: 'linkedin' },
  revision: 1,
  createdAt: '2026-12-12T12:00:00Z',
  updatedAt: '2026-12-12T12:00:00Z',
}
const fetcher = vi.fn()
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
  fetcher.mockResolvedValue({
    ok: true,
    json: async () => ({ leads: [lead], canWrite: false }),
  })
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
  fetcher.mockResolvedValue({
    ok: true,
    json: async () => ({ leads: [lead], canWrite: true }),
  })
  render(<CommercialWorkspace />)
  await userEvent.click(
    await screen.findByRole('button', { name: /Synthetic reviewer/ }),
  )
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
        }),
      }),
    ),
  )
})
