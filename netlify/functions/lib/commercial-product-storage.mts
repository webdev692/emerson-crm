import { getDeployStore } from '@netlify/blobs'
import { requireValue } from './commercial-protocol.mts'
export interface ProductStorage {
  scope: string
  get(key: string): Promise<Uint8Array | null>
  put(key: string, bytes: Uint8Array): Promise<void>
}
// Never use a site-wide store: previews must not read or mutate production data.
export function privateProductStorage(scope: string): ProductStorage {
  requireValue(
    /^[A-Za-z0-9_-]{1,100}$/.test(scope),
    'Private deployment storage unavailable.',
    503,
  )
  const store = getDeployStore({
    name: 'commercial-private-products',
    consistency: 'strong',
  })
  return {
    scope,
    async get(key) {
      const value = await store.get(key, {
        type: 'arrayBuffer',
        consistency: 'strong',
      })
      return value === null ? null : new Uint8Array(value)
    },
    async put(key, bytes) {
      const result = await store.set(key, Uint8Array.from(bytes).buffer, {
        onlyIfNew: true,
      })
      // Idempotent existing content is checked by the caller; never overwrite.
      if (!result.modified) return
    },
  }
}
