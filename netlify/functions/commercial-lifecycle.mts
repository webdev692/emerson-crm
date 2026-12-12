import { getUser } from '@netlify/identity'
import type { Config, Context } from '@netlify/functions'
import { previewDatabaseAllowed } from './lib/preview-database-gate.mts'
import {
  modeAvailable,
  readJson,
  requireValue,
  verifyToken,
} from './lib/commercial-protocol.mts'
import {
  commercialDetails,
  changeCommercialLifecycle,
  commercialLifecycleReport,
  newsletterReview,
} from './lib/commercial-lifecycle-store.mts'
import {
  actOnNewsletter,
  issueNewsletterToken,
} from './lib/commercial-newsletter.mts'
import {
  createSandboxOrder,
  recordSandboxEvent,
  verifySandboxWebhook,
  parseSandboxEvent,
} from './lib/commercial-ledger.mts'
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
export default async function lifecycle(req: Request, context?: Context) {
  try {
    const env = (key: string) => Netlify.env.get(key),
      url = new URL(req.url),
      path = url.pathname
    requireValue(
      previewDatabaseAllowed(env, context?.deploy),
      'Preview database access is disabled.',
      503,
    )
    if (path === '/api/commercial/newsletter-action') {
      // Unsubscribe remains independent of the enrollment/intake switch. Default remains off.
      const mode = env('COMMERCIAL_NEWSLETTER_ACTIONS_MODE')
      const actionsEnv = (key: string) =>
        key === 'COMMERCIAL_MODE' ? mode : env(key)
      requireValue(
        modeAvailable(actionsEnv, context?.deploy),
        'Newsletter actions are unavailable.',
        503,
      )
      requireValue(
        req.method === 'POST' && !req.headers.has('origin'),
        'Server integration required.',
        403,
      )
      verifyToken(
        req.headers.get('authorization'),
        env('COMMERCIAL_INTAKE_TOKEN'),
      )
      return Response.json(await actOnNewsletter(await readJson(req)), {
        headers,
      })
    }
    requireValue(
      env('COMMERCIAL_MODE') === 'sandbox' &&
        modeAvailable(env, context?.deploy),
      'Synthetic commercial lifecycle is disabled.',
      503,
    )
    if (path === '/api/commercial/sandbox/webhook') {
      requireValue(
        req.method === 'POST' && !req.headers.has('origin'),
        'Server integration required.',
        403,
      )
      requireValue(
        req.headers.get('content-type')?.split(';')[0] === 'application/json',
        'JSON required.',
        415,
      )
      const reader = req.body?.getReader()
      requireValue(reader, 'Request body required.')
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        while (true) {
          const part = await reader.read()
          if (part.done) break
          size += part.value.length
          requireValue(size <= 16000, 'Request body too large.', 413)
          chunks.push(part.value)
        }
      } catch (error) {
        await reader.cancel()
        throw error
      }
      const raw = Buffer.concat(chunks).toString('utf8')
      verifySandboxWebhook(
        raw,
        req.headers.get('x-emerson-sandbox-signature'),
        env('COMMERCIAL_SANDBOX_WEBHOOK_SECRET'),
      )
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        requireValue(false, 'Invalid JSON.')
      }
      return Response.json(
        await recordSandboxEvent(parseSandboxEvent(parsed)),
        { headers },
      )
    }
    const user = await getUser()
    requireValue(user, 'Sign in to access Emerson CRM.', 401)
    if (req.method === 'GET') {
      if (path === '/api/commercial/details')
        return Response.json(
          await commercialDetails(
            user.id,
            url.searchParams.get('leadId') || '',
          ),
          { headers },
        )
      if (path === '/api/commercial/report') {
        requireValue(
          !url.search,
          'This report does not accept period or query filters.',
        )
        return Response.json(await commercialLifecycleReport(user.id), {
          headers,
        })
      }
      if (path === '/api/commercial/newsletter-review')
        return Response.json(await newsletterReview(user.id), { headers })
    }
    requireValue(req.method === 'POST', 'Method not allowed.', 405)
    requireValue(
      req.headers.get('origin') === url.origin,
      'Same-origin request required.',
      403,
    )
    const body = await readJson(req)
    if (path === '/api/commercial/lifecycle')
      return Response.json(await changeCommercialLifecycle(user.id, body), {
        headers,
      })
    if (path === '/api/commercial/newsletter-token')
      return Response.json(await issueNewsletterToken(user.id, body), {
        headers,
      })
    if (path === '/api/commercial/sandbox/order')
      return Response.json(
        await createSandboxOrder(
          user.id,
          body,
          env('COMMERCIAL_SANDBOX_ENTITY_CONFIG'),
        ),
        { headers, status: 201 },
      )
    requireValue(false, 'Unknown commercial lifecycle route.', 404)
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
            : 'Commercial lifecycle is unavailable. Please try again later.',
      },
      { status, headers },
    )
  }
}
export const config: Config = {
  path: [
    '/api/commercial/lifecycle',
    '/api/commercial/details',
    '/api/commercial/report',
    '/api/commercial/newsletter-review',
    '/api/commercial/newsletter-token',
    '/api/commercial/newsletter-action',
    '/api/commercial/sandbox/order',
    '/api/commercial/sandbox/webhook',
  ],
}
