// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
const fixture = vi.hoisted(() => ({
  env: {} as Record<string, string>,
  user: null as null | { id: string },
  member: vi.fn(),
  capture: vi.fn(),
  list: vi.fn(),
  update: vi.fn(),
}))
vi.mock('@netlify/identity', () => ({ getUser: async () => fixture.user }))
vi.mock('../../netlify/functions/lib/commercial-store.mts', () => ({
  commercialMember: fixture.member,
  captureCommercial: fixture.capture,
  listCommercial: fixture.list,
  updateCommercial: fixture.update,
}))
import handler from '../../netlify/functions/commercial.mts'
beforeEach(() => {
  vi.clearAllMocks()
  fixture.env = {
    COMMERCIAL_MODE: 'sandbox',
    COMMERCIAL_INTAKE_TOKEN: 'a'.repeat(43),
  }
  fixture.user = null
  vi.stubGlobal('Netlify', { env: { get: (key: string) => fixture.env[key] } })
  fixture.capture.mockResolvedValue({
    ok: true,
    reference: '10000000-0000-4000-8000-000000000001',
  })
  fixture.member.mockResolvedValue({ id: 'staff', active: true, role: 'owner' })
  fixture.list.mockResolvedValue({ leads: [], canWrite: true })
})
const capture = (email = 'sample@example.invalid') => ({
  idempotencyKey: '10000000-0000-4000-8000-000000000001',
  rateKey: 'b'.repeat(64),
  kind: 'inquiry',
  brand: 'TEE',
  service: 'general',
  name: 'Synthetic user',
  email,
  message: 'Synthetic request for service review',
  newsletterConsent: false,
  contactConsent: true,
  privacyVersion: '2026-12-commercial-v1',
  attribution: {},
})
const post = (
  path = 'intake',
  body: unknown = capture(),
  headers: Record<string, string> = {},
) =>
  new Request(`https://crm.example.invalid/api/commercial/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + 'a'.repeat(43),
      ...headers,
    },
    body: JSON.stringify(body),
  })
it('does not touch storage when disabled, unauthenticated or public-browser intake is attempted', async () => {
  fixture.env = {}
  expect((await handler(post())).status).toBe(503)
  fixture.env = {
    COMMERCIAL_MODE: 'sandbox',
    COMMERCIAL_INTAKE_TOKEN: 'a'.repeat(43),
  }
  expect(
    (
      await handler(
        post('intake', capture(), { Authorization: 'Bearer wrong' }),
      )
    ).status,
  ).toBe(401)
  expect(
    (
      await handler(
        post('intake', capture(), {
          Origin: 'https://website.example.invalid',
        }),
      )
    ).status,
  ).toBe(403)
  expect(fixture.capture).not.toHaveBeenCalled()
})
it('accepts synthetic authorized capture but refuses real addresses in sandbox', async () => {
  const response = await handler(post())
  expect(response.status).toBe(202)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(
    (await handler(post('intake', capture('person@example.com')))).status,
  ).toBe(400)
  expect(fixture.capture).toHaveBeenCalledTimes(1)
})
it('requires Identity and commercial membership before pipeline reads', async () => {
  expect(
    (
      await handler(
        new Request('https://crm.example.invalid/api/commercial/pipeline'),
      )
    ).status,
  ).toBe(401)
  fixture.user = { id: 'staff' }
  fixture.member.mockRejectedValue(
    Object.assign(new Error('Commercial access required'), { status: 403 }),
  )
  expect(
    (
      await handler(
        new Request('https://crm.example.invalid/api/commercial/pipeline'),
      )
    ).status,
  ).toBe(403)
  expect(fixture.list).not.toHaveBeenCalled()
})
it('rejects cross-origin private stage writes', async () => {
  fixture.user = { id: 'staff' }
  expect(
    (
      await handler(
        post('stage', {}, { Origin: 'https://evil.example.invalid' }),
      )
    ).status,
  ).toBe(403)
  expect(fixture.update).not.toHaveBeenCalled()
})
it('redacts internal database errors', async () => {
  fixture.capture.mockRejectedValue(
    new Error('postgres password SECRET private row'),
  )
  const response = await handler(post())
  expect(response.status).toBe(503)
  expect(await response.text()).not.toMatch(/SECRET|postgres|private row/)
})

it('blocks preview database access before Identity or persistence lookup', async () => {
  const context = {
    deploy: { context: 'deploy-preview', published: false },
  } as Parameters<typeof handler>[1]
  const response = await handler(post(), context)
  expect(response.status).toBe(503)
  expect(fixture.capture).not.toHaveBeenCalled()
  expect(fixture.member).not.toHaveBeenCalled()
})
