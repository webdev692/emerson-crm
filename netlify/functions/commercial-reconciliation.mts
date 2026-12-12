import { getUser } from '@netlify/identity'
import { recordFinance, financeReport } from './lib/commercial-finance.mts'
import type { Config, Context } from '@netlify/functions'
import { previewDatabaseAllowed } from './lib/preview-database-gate.mts'
import {
  readJson,
  requireValue,
  plainObject,
} from './lib/commercial-protocol.mts'
import {
  privateProductStorage,
  type ProductStorage,
} from './lib/commercial-product-storage.mts'
import {
  recordThirdPartyReconciliation,
  thirdPartyReconciliationReport,
  recordSponsorFulfillment,
  sponsorFulfillmentReport,
  recordProductLicense,
  issueProductLicenseCapability,
} from './lib/commercial-reconciliation-store.mts'
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
type Deployment = { context: string; published: boolean; id?: string }
export function createCommercialReconciliationHandler(
  overrides: Partial<{
    env: (key: string) => string | undefined
    user: () => Promise<{ id: string } | null>
    storage: (scope: string) => ProductStorage
    now: () => number
  }> = {},
) {
  const env = overrides.env || ((key: string) => Netlify.env.get(key))
  const user = overrides.user || getUser
  const storage = overrides.storage || privateProductStorage
  const now = overrides.now || Date.now
  return async (request: Request, context?: { deploy: Deployment }) => {
    try {
      const deploy = context?.deploy
      requireValue(
        env('COMMERCIAL_RECONCILIATION_MODE') === 'sandbox' &&
          deploy &&
          ['dev', 'deploy-preview', 'branch-deploy'].includes(deploy.context) &&
          deploy.published !== true &&
          previewDatabaseAllowed(env, deploy),
        'Reconciliation sandbox is disabled.',
        503,
      )
      const url = new URL(request.url)
      requireValue(
        !url.search && request.method === 'POST',
        'POST without query parameters required.',
        405,
      )
      const actor = await user()
      requireValue(actor, 'Sign in required.', 401)
      requireValue(
        request.headers.get('origin') === url.origin,
        'Same-origin request required.',
        403,
      )
      const body = await readJson(request),
        scope =
          deploy.id || (deploy.context === 'dev' ? 'local-development' : '')
      if (
        [
          '/api/commercial/reconciliation/finance-report',
          '/api/commercial/reconciliation/report',
          '/api/commercial/reconciliation/sponsor-report',
        ].includes(url.pathname)
      ) {
        plainObject(body)
        requireValue(
          Object.keys(body).length === 0,
          'This report requires an empty body; period filters are not supported.',
        )
      }
      let result: unknown
      switch (url.pathname) {
        case '/api/commercial/reconciliation/finance-record':
          result = await recordFinance(actor.id, body)
          break
        case '/api/commercial/reconciliation/finance-report':
          result = await financeReport(actor.id)
          break
        case '/api/commercial/reconciliation/entries':
          result = await recordThirdPartyReconciliation(actor.id, body)
          break
        case '/api/commercial/reconciliation/report':
          result = await thirdPartyReconciliationReport(actor.id)
          break
        case '/api/commercial/reconciliation/sponsor':
          result = await recordSponsorFulfillment(actor.id, body)
          break
        case '/api/commercial/reconciliation/sponsor-report':
          result = await sponsorFulfillmentReport(actor.id)
          break
        case '/api/commercial/reconciliation/license':
        case '/api/commercial/reconciliation/license-capability':
          requireValue(
            env('COMMERCIAL_PRODUCTS_MODE') === 'sandbox' && scope,
            'Private product sandbox is disabled.',
            503,
          )
          result = url.pathname.endsWith('/license')
            ? await recordProductLicense(actor.id, body, storage(scope))
            : await issueProductLicenseCapability(
                actor.id,
                body,
                storage(scope),
                env('COMMERCIAL_PRODUCTS_CAPABILITY_SECRET'),
                now(),
              )
          break
        default:
          requireValue(false, 'Unknown reconciliation route.', 404)
      }
      return Response.json(result, { headers })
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
              : 'Reconciliation unavailable. No external action occurred.',
        },
        { status, headers },
      )
    }
  }
}
export default async function reconciliation(
  request: Request,
  context: Context,
) {
  return createCommercialReconciliationHandler()(request, context)
}
export const config: Config = {
  path: [
    '/api/commercial/reconciliation/finance-record',
    '/api/commercial/reconciliation/finance-report',
    '/api/commercial/reconciliation/entries',
    '/api/commercial/reconciliation/report',
    '/api/commercial/reconciliation/sponsor',
    '/api/commercial/reconciliation/sponsor-report',
    '/api/commercial/reconciliation/license',
    '/api/commercial/reconciliation/license-capability',
  ],
}
