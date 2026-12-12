import registry from './commercial-offer-registry.json'
import {
  getInquiryOffer,
  type CommercialOfferRegistry,
} from './commercial-offer-registry.mjs'
import { requireValue } from './commercial-protocol.mts'
export function resolveCommercialOffer(
  id: string,
  service: string,
  preview = false,
) {
  if (!id) return {}
  const offer = getInquiryOffer(registry as CommercialOfferRegistry, id, {
    preview,
  })
  requireValue(
    offer && offer.serviceId === service,
    'This offer is not available for this inquiry.',
    400,
  )
  return { registryVersion: registry.registryVersion, ...offer }
}

// Existing public registrations and non-revenue resources retain their own
// routes. Their snapshots cannot be repurposed as a new commercial order.
export function requireCommercialOrderOffer(snapshot: Record<string, unknown>) {
  const price = snapshot.price
  requireValue(
    snapshot.existingPublicCatalog !== true &&
      !['existing_registration', 'non_revenue', 'alias'].includes(
        String(snapshot.revenueType),
      ) &&
      !(
        price &&
        typeof price === 'object' &&
        'kind' in price &&
        price.kind === 'free'
      ),
    'Existing registrations and non-revenue resources cannot create a commercial order.',
    409,
  )
}
