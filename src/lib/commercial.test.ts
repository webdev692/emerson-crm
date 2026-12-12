// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { canReadCommercial, canWriteCommercial } from './commercial'
import {
  modeAvailable,
  normalizeAttribution,
  parseCapture,
  parseStage,
  readJson,
  verifyToken,
} from '../../netlify/functions/lib/commercial-protocol.mts'
const sample = (overrides = {}) => ({
  idempotencyKey: '10000000-0000-4000-8000-000000000001',
  rateKey: 'a'.repeat(64),
  kind: 'inquiry',
  brand: 'TEE',
  service: 'research-communication',
  name: 'Synthetic Reviewer',
  email: 'sample@example.invalid',
  organization: 'Synthetic organization',
  message: 'Request a research consultation.',
  newsletterConsent: false,
  contactConsent: true,
  privacyVersion: '2026-12-commercial-v1',
  attribution: {
    utm_source: 'linkedin',
    utm_campaign: '2027-launch',
    landing_path: '/professional-services',
  },
  ...overrides,
})
describe('commercial intake validation', () => {
  it('accepts a bounded inquiry and excludes the rate key from its payload fingerprint', () => {
    const first = parseCapture(sample())
    expect(first.email).toBe('sample@example.invalid')
    expect(first.payloadHash).toBe(
      parseCapture(sample({ rateKey: 'b'.repeat(64) })).payloadHash,
    )
  })
  it('requires explicit consent, known brands/services and separate inquiry data', () => {
    for (const patch of [
      { contactConsent: false },
      { privacyVersion: 'old' },
      { brand: 'HR' },
      { service: 'internship' },
      { resumeUrl: 'https://private.example' },
      { name: '' },
      { message: '' },
      { rateKey: '127.0.0.1' },
      { newsletterConsent: 'yes' },
    ])
      expect(() => parseCapture(sample(patch))).toThrow()
  })
  it('accepts newsletter email only while requiring opt-in and general service', () => {
    const lead = parseCapture(
      sample({
        kind: 'newsletter',
        contactConsent: false,
        service: 'general',
        name: undefined,
        message: undefined,
        newsletterConsent: true,
      }),
    )
    expect(lead.name).toBe('')
    expect(() =>
      parseCapture(sample({ kind: 'newsletter', service: 'general' })),
    ).toThrow()
  })
  it('rejects HTML, oversized content and email control characters', () => {
    for (const patch of [
      { message: '<script>alert(1)</script>' },
      { name: 'x'.repeat(101) },
      { email: 'test@example.invalid\r\nBcc:test@example.invalid' },
      { message: 'a'.repeat(2001) },
    ])
      expect(() => parseCapture(sample(patch))).toThrow()
  })
  it('rejects attribution carrying URLs, email addresses and query strings', () => {
    for (const value of [
      { utm_source: 'person@example.com' },
      { utm_campaign: 'https://example.com' },
      { landing_path: '/contact?email=a' },
      { gclid: 'unapproved' },
      { utm_source: 'x'.repeat(81) },
    ])
      expect(() => normalizeAttribution(value)).toThrow()
  })
  it('bounds streamed requests even without Content-Length', async () => {
    await expect(
      readJson(
        new Request('https://example.invalid', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'x'.repeat(16001) }),
        }),
      ),
    ).rejects.toMatchObject({ status: 413 })
  })
  it('requires configured strong bearer secrets', () => {
    expect(() => verifyToken(null, undefined)).toThrow()
    expect(() =>
      verifyToken('Bearer ' + 'b'.repeat(43), 'a'.repeat(43)),
    ).toThrow()
    expect(() =>
      verifyToken('Bearer ' + 'a'.repeat(43), 'a'.repeat(43)),
    ).not.toThrow()
  })
  it('keeps mode off by default and sandbox out of production', () => {
    const env = (mode: string) => (key: string) =>
      key === 'COMMERCIAL_MODE' ? mode : undefined
    expect(modeAvailable(env(''))).toBe(false)
    expect(
      modeAvailable(env('sandbox'), { context: 'production', published: true }),
    ).toBe(false)
    expect(
      modeAvailable(env('sandbox'), {
        context: 'deploy-preview',
        published: false,
      }),
    ).toBe(true)
    expect(
      modeAvailable(env('live'), { context: 'production', published: true }),
    ).toBe(false)
  })
})
describe('commercial staff authority', () => {
  it('does not turn HR or manager status into commercial permission', () => {
    expect(canReadCommercial({ role: 'manager', active: true })).toBe(false)
    expect(canReadCommercial({ role: 'owner', active: false })).toBe(false)
    expect(
      canWriteCommercial({
        role: 'contributor',
        commercial: true,
        active: true,
      }),
    ).toBe(false)
    expect(
      canReadCommercial({
        role: 'contributor',
        commercial: true,
        active: true,
      }),
    ).toBe(true)
    expect(
      canWriteCommercial({ role: 'manager', commercial: true, active: true }),
    ).toBe(true)
  })
  it('requires evidence and a real stage code without accepting caller authority', () => {
    expect(() =>
      parseStage({
        id: '10000000-0000-4000-8000-000000000001',
        revision: 1,
        stage: 'Qualified Lead',
        evidence: 'Internal reference A',
      }),
    ).not.toThrow()
    expect(() =>
      parseStage({
        id: '10000000-0000-4000-8000-000000000001',
        revision: 1,
        stage: 'Paid',
        evidence: 'Reference',
      }),
    ).toThrow()
    expect(() =>
      parseStage({
        id: '10000000-0000-4000-8000-000000000001',
        revision: 1,
        stage: 'Qualified Lead',
        evidence: 'Reference',
        actorId: 'owner',
      }),
    ).toThrow()
  })
})

it('accepts agreed Unicode and field-length boundaries through the transport envelope', async () => {
  const value = sample({
    name: '名'.repeat(100),
    message: '知'.repeat(2000),
    organization: '会'.repeat(160),
    attribution: {
      utm_source: 'linked~in',
      utm_campaign: 'a'.repeat(80),
      landing_path: '/' + 'a'.repeat(159),
    },
  })
  const parsed = await readJson(
    new Request('https://example.invalid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value),
    }),
  )
  expect(parseCapture(parsed).message).toHaveLength(2000)
  expect(() => parseCapture(sample({ message: 'Short request' }))).toThrow()
})
it('does not require or infer service consent for newsletter-only requests', () => {
  expect(
    parseCapture(
      sample({
        kind: 'newsletter',
        service: 'general',
        name: '',
        message: '',
        organization: '',
        contactConsent: false,
        newsletterConsent: true,
      }),
    ),
  ).toMatchObject({ contactConsent: false, newsletterConsent: true })
  expect(() =>
    parseCapture(
      sample({
        kind: 'newsletter',
        service: 'general',
        contactConsent: true,
        newsletterConsent: true,
      }),
    ),
  ).toThrow()
  expect(() =>
    normalizeAttribution({ utm_campaign: 'contains spaces' }),
  ).toThrow()
})
