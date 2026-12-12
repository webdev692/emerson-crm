import { previewDatabaseAllowed } from './lib/preview-database-gate.mts'
import { getUser } from '@netlify/identity'
import type { Config, Context } from '@netlify/functions'
import {
  captureCommercial,
  commercialMember,
  listCommercial,
  updateCommercial,
  getCommercialEligibility,
} from './lib/commercial-store.mts'
import {
  modeAvailable,
  parseCapture,
  parseStage,
  readJson,
  requireValue,
  verifyToken,
} from './lib/commercial-protocol.mts'

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}
export default async function commercial(req: Request, context?: Context) {
  try {
    const env = (key: string) => Netlify.env.get(key)
    requireValue(
      previewDatabaseAllowed(env, context?.deploy),
      'Preview database access is disabled.',
      503,
    )
    requireValue(
      modeAvailable(env, context?.deploy),
      'Commercial workspace is not configured.',
      503,
    )
    const path = new URL(req.url).pathname
    if (path === '/api/commercial/intake') {
      requireValue(req.method === 'POST', 'Method not allowed.', 405)
      // Server-to-server only. Public websites validate their own Origin and CSRF boundary.
      requireValue(
        !req.headers.has('origin'),
        'Server integration required.',
        403,
      )
      verifyToken(
        req.headers.get('authorization'),
        env('COMMERCIAL_INTAKE_TOKEN'),
      )
      const payload = parseCapture(await readJson(req))
      if (env('COMMERCIAL_MODE') === 'sandbox')
        requireValue(
          payload.email.endsWith('.invalid'),
          'Sandbox accepts synthetic .invalid addresses only.',
        )
      return Response.json(
        await captureCommercial(payload, env('COMMERCIAL_MODE') === 'sandbox'),
        {
          status: 202,
          headers,
        },
      )
    }
    const user = await getUser()
    requireValue(user, 'Sign in to access Emerson CRM.', 401)
    const member = await commercialMember(user.id)
    if (path === '/api/commercial/eligibility') {
      requireValue(req.method === 'GET', 'Method not allowed.', 405)
      return Response.json(
        await getCommercialEligibility(
          member,
          new URL(req.url).searchParams.get('leadId') || '',
          env('COMMERCIAL_MODE') === 'sandbox',
        ),
        { headers },
      )
    }
    if (path === '/api/commercial/pipeline') {
      requireValue(req.method === 'GET', 'Method not allowed.', 405)
      return Response.json(await listCommercial(member), { headers })
    }
    requireValue(
      path === '/api/commercial/stage',
      'Unknown commercial route.',
      404,
    )
    requireValue(req.method === 'POST', 'Method not allowed.', 405)
    requireValue(
      req.headers.get('origin') === new URL(req.url).origin,
      'Same-origin requests required.',
      403,
    )
    return Response.json(
      await updateCommercial(
        member,
        parseStage(await readJson(req)),
        env('COMMERCIAL_MODE') === 'sandbox',
      ),
      { headers },
    )
  } catch (error) {
    const status =
      error &&
      typeof error === 'object' &&
      'status' in error &&
      typeof error.status === 'number'
        ? error.status
        : 503
    return Response.json(
      {
        error:
          status < 500 && error instanceof Error
            ? error.message
            : 'Commercial service is unavailable. Please try again later.',
      },
      {
        status,
        headers: {
          ...headers,
          ...(status === 429 ? { 'Retry-After': '3600' } : {}),
        },
      },
    )
  }
}
export const config: Config = {
  path: [
    '/api/commercial/intake',
    '/api/commercial/pipeline',
    '/api/commercial/eligibility',
    '/api/commercial/stage',
  ],
}
