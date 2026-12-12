import { createHash, timingSafeEqual } from 'node:crypto'
import {
  commercialServices,
  commercialStages,
  type CommercialStage,
} from '../../../src/lib/commercial'

export const PRIVACY_VERSION = '2026-12-commercial-v1'
export const MAX_BODY_BYTES = 16_000
export function requireValue(
  condition: unknown,
  message: string,
  status = 400,
): asserts condition {
  if (!condition) throw Object.assign(new Error(message), { status })
}
export function plainObject(
  value: unknown,
): asserts value is Record<string, unknown> {
  requireValue(
    value && typeof value === 'object' && !Array.isArray(value),
    'A JSON object is required.',
  )
}
export function cleanText(value: unknown, max: number, required = false) {
  if (value === undefined && !required) return ''
  requireValue(typeof value === 'string', 'Text fields must be strings.')
  const normalized = value.normalize('NFC').trim()
  requireValue(
    normalized.length <= max && (!required || normalized.length > 0),
    'A text field is missing or too long.',
  )
  requireValue(
    ![...normalized].some((character) => {
      const code = character.charCodeAt(0)
      return (
        (code < 32 && ![9, 10, 13].includes(code)) ||
        code === 127 ||
        character === '<' ||
        character === '>'
      )
    }),
    'Unsupported characters in a text field.',
  )
  return normalized
}
export function uuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
}
export function verifyToken(
  actual: string | null,
  expected: string | undefined,
) {
  requireValue(
    typeof expected === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(expected),
    'Commercial intake is unavailable.',
    503,
  )
  const supplied = actual?.replace(/^Bearer /, '') || ''
  requireValue(
    actual?.startsWith('Bearer ') &&
      Buffer.byteLength(supplied) === Buffer.byteLength(expected) &&
      timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)),
    'Access denied.',
    401,
  )
}
export function normalizeAttribution(value: unknown) {
  plainObject(value)
  const allowed = [
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_content',
    'utm_term',
    'utm_id',
    'placement_id',
    'content_id',
    'landing_path',
  ]
  requireValue(
    Object.keys(value).every((key) => allowed.includes(key)),
    'Unexpected attribution field.',
  )
  const clean: Record<string, string> = {}
  for (const key of allowed) {
    if (value[key] === undefined || value[key] === '') continue
    const item = cleanText(value[key], key === 'landing_path' ? 160 : 80)
    requireValue(
      key === 'landing_path'
        ? /^\/[a-zA-Z0-9/_-]*$/.test(item)
        : /^[A-Za-z0-9][A-Za-z0-9_.~-]{0,79}$/.test(item),
      'Invalid campaign attribution.',
    )
    clean[key] = item
  }
  return clean
}
export function parseCapture(value: unknown) {
  plainObject(value)
  const keys = [
    'idempotencyKey',
    'rateKey',
    'kind',
    'brand',
    'service',
    'name',
    'email',
    'organization',
    'message',
    'newsletterConsent',
    'contactConsent',
    'privacyVersion',
    'attribution',
    'offerId',
    'consultation',
    'preferences',
  ]
  requireValue(
    Object.keys(value).every((key) => keys.includes(key)),
    'Unexpected intake field.',
  )
  requireValue(
    uuid(value.idempotencyKey),
    'A valid request reference is required.',
  )
  requireValue(
    typeof value.rateKey === 'string' && /^[a-f0-9]{64}$/.test(value.rateKey),
    'Invalid request origin proof.',
  )
  requireValue(
    value.kind === 'inquiry' ||
      value.kind === 'newsletter' ||
      value.kind === 'consultation',
    'Invalid inquiry type.',
  )
  requireValue(
    ['TEE', 'TEA', 'EPDG'].includes(String(value.brand)),
    'Invalid brand.',
  )
  requireValue(
    commercialServices.some((service) => service === value.service),
    'Invalid service.',
  )
  requireValue(
    typeof value.newsletterConsent === 'boolean' &&
      typeof value.contactConsent === 'boolean' &&
      (value.kind !== 'newsletter'
        ? value.contactConsent === true
        : value.contactConsent === false) &&
      value.privacyVersion === PRIVACY_VERSION,
    'Current privacy acknowledgement is required.',
  )
  requireValue(
    value.kind !== 'newsletter' ||
      (value.newsletterConsent === true && value.service === 'general'),
    'Newsletter consent is required.',
  )
  const email = cleanText(value.email, 254, true).toLowerCase()
  requireValue(
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email),
    'A valid email address is required.',
  )
  const payload = {
    idempotencyKey: value.idempotencyKey.toLowerCase(),
    kind: value.kind,
    brand: value.brand as 'TEE' | 'TEA' | 'EPDG',
    service: value.service as (typeof commercialServices)[number],
    name: cleanText(value.name, 100, value.kind !== 'newsletter'),
    email,
    organization: cleanText(value.organization, 160),
    message: cleanText(value.message, 2000, value.kind !== 'newsletter'),
    newsletterConsent: value.newsletterConsent,
    contactConsent: value.contactConsent,
    privacyVersion: PRIVACY_VERSION,
    attribution: normalizeAttribution(value.attribution),
    offerId: cleanText(value.offerId, 80),
    consultation: parseConsultation(
      value.consultation,
      value.kind === 'consultation',
    ),
    preferences: parsePreferences(value.preferences, value.brand as string),
  }
  requireValue(
    payload.kind === 'newsletter' || payload.message.length >= 20,
    'Please describe your inquiry in at least 20 characters.',
  )
  return {
    ...payload,
    rateKey: value.rateKey,
    payloadHash: createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex'),
  }
}
export type Capture = ReturnType<typeof parseCapture>
export function parseStage(value: unknown) {
  plainObject(value)
  requireValue(
    Object.keys(value).every((key) =>
      ['id', 'revision', 'stage', 'evidence', 'opportunityId'].includes(key),
    ),
    'Unexpected stage field.',
  )
  requireValue(
    uuid(value.id) &&
      Number.isSafeInteger(value.revision) &&
      Number(value.revision) > 0,
    'A lead reference and current revision are required.',
  )
  requireValue(
    commercialStages.some((stage) => stage === value.stage),
    'Unknown commercial stage.',
  )
  return {
    id: value.id,
    revision: value.revision as number,
    stage: value.stage as CommercialStage,
    evidence: cleanText(value.evidence, 1000, true),
    opportunityId:
      value.opportunityId === undefined
        ? undefined
        : cleanText(value.opportunityId, 36, true),
  }
}
export async function readJson(req: Request) {
  requireValue(
    req.headers.get('content-type')?.split(';')[0] === 'application/json',
    'JSON is required.',
    415,
  )
  const reader = req.body?.getReader()
  requireValue(reader, 'Request body is required.')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      requireValue(size <= MAX_BODY_BYTES, 'Request body is too large.', 413)
      parts.push(part.value)
    }
  } catch (error) {
    await reader.cancel()
    throw error
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown
  } catch {
    requireValue(false, 'Invalid JSON.')
  }
}
export function modeAvailable(
  env: (key: string) => string | undefined,
  deployment?: { context: string; published: boolean },
) {
  const mode = env('COMMERCIAL_MODE')
  if (mode === 'sandbox')
    return (
      !deployment ||
      (['dev', 'deploy-preview', 'branch-deploy'].includes(
        deployment.context,
      ) &&
        !deployment.published)
    )
  return (
    mode === 'live' &&
    deployment?.context === 'production' &&
    deployment.published === true &&
    env('COMMERCIAL_LIVE_APPROVED') === 'true'
  )
}

export function parsePreferences(value: unknown, defaultBrand = 'TEE') {
  if (value === undefined)
    return { brands: [defaultBrand], topics: ['general'] }
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) => ['brands', 'topics'].includes(k)),
    'Unexpected newsletter preference.',
  )
  requireValue(
    Array.isArray(value.brands) &&
      value.brands.length > 0 &&
      value.brands.length <= 5 &&
      value.brands.every((x) =>
        ['helena', 'darin', 'TEE', 'TEA', 'EPDG'].includes(String(x)),
      ),
    'Select valid brand preferences.',
  )
  requireValue(
    Array.isArray(value.topics) &&
      value.topics.length > 0 &&
      value.topics.length <= 8 &&
      value.topics.every((x) =>
        commercialServices.includes(x as (typeof commercialServices)[number]),
      ),
    'Select valid topic preferences.',
  )
  return {
    brands: [...new Set(value.brands as string[])].sort(),
    topics: [...new Set(value.topics as string[])].sort(),
  }
}
export function parseConsultation(value: unknown, required: boolean) {
  if (!required) {
    requireValue(
      value === undefined,
      'Consultation details belong to consultation requests only.',
    )
    return {} as Record<string, string>
  }
  plainObject(value)
  requireValue(
    Object.keys(value).every((k) =>
      ['type', 'timeZone', 'preferredWindow'].includes(k),
    ),
    'Unexpected consultation field.',
  )
  requireValue(
    ['helena', 'darin', 'partnership', 'training', 'general'].includes(
      String(value.type),
    ),
    'Unknown consultation type.',
  )
  const timeZone = cleanText(value.timeZone, 80, true)
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date())
  } catch {
    requireValue(false, 'A valid IANA time zone is required.')
  }
  return {
    type: String(value.type),
    timeZone,
    preferredWindow: cleanText(value.preferredWindow, 300, true),
    status: 'requested-not-booked',
  }
}
