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
