import { getUser } from '@netlify/identity'
import type { Config, Context } from '@netlify/functions'
import { previewDatabaseAllowed } from './lib/preview-database-gate.mts'
import {
  readJson,
  requireValue,
  verifyToken,
} from './lib/commercial-protocol.mts'
import {
  privateProductStorage,
  type ProductStorage,
} from './lib/commercial-product-storage.mts'
import {
  productMaximumBytes,
  productFields,
} from './lib/commercial-product-protocol.mts'
import {
  registerProductVersion,
  uploadProductVersion,
  releaseProductVersion,
  claimProductDownloads,
  redeemProductDownload,
  freeProductDownload,
  recordVerifiedProductPayment,
  productSessionForOrder,
  productPaymentReport,
} from './lib/commercial-product-store.mts'
import {
  createProductStripeTestAdapter,
  verifyProductStripeEvent,
} from './lib/commercial-product-stripe.mts'
const headers = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
type Deployment = { context: string; published: boolean; id?: string }
type ProductDependencies = {
  env: (key: string) => string | undefined
  user: () => Promise<{ id: string } | null>
  storage: (scope: string) => ProductStorage
  stripe: () => ReturnType<typeof createProductStripeTestAdapter>
  now: () => number
}
async function rawBody(request: Request, maximum: number) {
  const reader = request.body?.getReader()
  requireValue(reader, 'Request body required.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      requireValue(size <= maximum, 'Request too large.', 413)
      chunks.push(next.value)
    }
  } catch (error) {
    await reader.cancel()
    throw error
  }
  return Buffer.concat(chunks)
}
function attachment(file: {
  bytes: Uint8Array
  filename: string
  mimeType: string
}) {
  return new Response(Uint8Array.from(file.bytes).buffer, {
    headers: {
      ...headers,
      'Content-Type': file.mimeType,
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'Content-Length': String(file.bytes.length),
    },
  })
}
export function createCommercialProductHandler(
  overrides: Partial<ProductDependencies> = {},
) {
  const env = overrides.env || ((key: string) => Netlify.env.get(key))
  const dependencies: ProductDependencies = {
    env,
    user: async () => getUser(),
    storage: privateProductStorage,
    now: Date.now,
    stripe: () =>
      createProductStripeTestAdapter({
        secretKey: env('COMMERCIAL_PRODUCTS_STRIPE_TEST_KEY'),
        accountId: env('COMMERCIAL_PRODUCTS_STRIPE_TEST_ACCOUNT'),
        // Owner decision: actual provider testing remains blocked. No env bypass.
        providerCallsApproved: false,
        lookupSessionForOrder: productSessionForOrder,
      }),
    ...overrides,
  }
  return async (request: Request, context?: { deploy: Deployment }) => {
    try {
      const deployment = context?.deploy
      requireValue(
        env('COMMERCIAL_PRODUCTS_MODE') === 'sandbox' &&
          deployment &&
          ['dev', 'deploy-preview', 'branch-deploy'].includes(
            deployment.context,
          ) &&
          deployment.published !== true &&
          previewDatabaseAllowed(env, deployment),
        'Private product sandbox is disabled.',
        503,
      )
      const url = new URL(request.url),
        path = url.pathname
      requireValue(
        !url.search,
        'Product requests do not accept query parameters.',
      )
      requireValue(
        request.method === 'POST' ||
          (request.method === 'PUT' && path.endsWith('/private-upload')),
        'Method not allowed.',
        405,
      )
      const scope =
        deployment.id ||
        (deployment.context === 'dev' ? 'local-development' : '')
      requireValue(scope, 'Verified isolated deployment required.', 503)
      const storage = () => dependencies.storage(scope)
      if (path === '/api/commercial/products/stripe-webhook') {
        requireValue(
          !request.headers.has('origin') &&
            request.headers.get('content-type')?.split(';')[0] ===
              'application/json',
          'Server webhook required.',
          403,
        )
        const raw = (await rawBody(request, 65536)).toString('utf8')
        const event = verifyProductStripeEvent(
          raw,
          request.headers.get('stripe-signature'),
          env('COMMERCIAL_PRODUCTS_STRIPE_WEBHOOK_SECRET'),
          dependencies.now(),
        )
        const receipt = await dependencies.stripe().retrieveEvent(event)
        return Response.json(
          await recordVerifiedProductPayment(receipt, storage()),
          { headers },
        )
      }
      if (
        [
          '/api/commercial/products/free-download',
          '/api/commercial/products/claim',
          '/api/commercial/products/download',
        ].includes(path)
      ) {
        requireValue(
          !request.headers.has('origin'),
          'Server proxy required.',
          403,
        )
        verifyToken(
          request.headers.get('authorization'),
          env('COMMERCIAL_INTAKE_TOKEN'),
        )
        const body = await readJson(request)
        if (path.endsWith('/claim'))
          return Response.json(
            await claimProductDownloads(
              body,
              storage(),
              env('COMMERCIAL_PRODUCTS_CAPABILITY_SECRET'),
              dependencies.now(),
            ),
            { headers },
          )
        return attachment(
          path.endsWith('/free-download')
            ? await freeProductDownload(body, storage())
            : await redeemProductDownload(body, storage(), dependencies.now()),
        )
      }
      const user = await dependencies.user()
      requireValue(user, 'Sign in required.', 401)
      requireValue(
        request.headers.get('origin') === url.origin,
        'Same-origin request required.',
        403,
      )
      if (path === '/api/commercial/products/private-upload') {
        requireValue(
          request.method === 'PUT' &&
            request.headers.get('content-type')?.split(';')[0] ===
              'application/octet-stream',
          'Private binary upload required.',
          415,
        )
        return Response.json(
          await uploadProductVersion(
            user.id,
            request.headers.get('x-emerson-product-version') || '',
            await rawBody(request, productMaximumBytes),
            storage(),
          ),
          { headers },
        )
      }
      if (path === '/api/commercial/products/versions')
        return Response.json(
          await registerProductVersion(
            user.id,
            await readJson(request),
            storage(),
          ),
          { headers },
        )
      if (path === '/api/commercial/products/release')
        return Response.json(
          await releaseProductVersion(
            user.id,
            await readJson(request),
            storage(),
          ),
          { headers },
        )
      if (path === '/api/commercial/products/report') {
        productFields(await readJson(request), [])
        requireValue(
          url.search === '',
          'Product report filters are not supported.',
        )
        return Response.json(await productPaymentReport(user.id), { headers })
      }
      requireValue(false, 'Unknown product route.', 404)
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
              : 'Product delivery unavailable. No download was authorized.',
        },
        { status, headers },
      )
    }
  }
}
export default async function products(request: Request, context: Context) {
  return createCommercialProductHandler()(request, context)
}
export const config: Config = {
  path: [
    '/api/commercial/products/free-download',
    '/api/commercial/products/claim',
    '/api/commercial/products/download',
    '/api/commercial/products/stripe-webhook',
    '/api/commercial/products/versions',
    '/api/commercial/products/private-upload',
    '/api/commercial/products/release',
    '/api/commercial/products/report',
  ],
}
