export const commercialStages = [
  'New Prospect',
  'Qualified Lead',
  'Contacted',
  'Engaged',
  'Discovery Scheduled',
  'Proposal Submitted',
  'Negotiation',
  'Closed Won',
  'Payment Collected',
  'Delivered',
  'Renewal or Referral',
] as const
export type CommercialStage = (typeof commercialStages)[number]
export const commercialServices = [
  'research-communication',
  'operations-sports',
  'institutional-training',
  'educational-resources',
  'partnership',
  'sponsorship',
  'digital-resources',
  'general',
] as const
export type CommercialLead = {
  id: string
  kind: 'inquiry' | 'newsletter' | 'consultation'
  brand: 'TEE' | 'TEA' | 'EPDG'
  service: string
  name: string
  email: string
  organization: string
  message: string
  stage: CommercialStage
  newsletterStatus:
    | 'not-requested'
    | 'pending-confirmation'
    | 'suppressed'
    | 'confirmed'
    | 'unsubscribed'
  contactPermission:
    'Service follow-up only' | 'Newsletter confirmation only' | 'Do not contact'
  offerId?: string
  offerSnapshot?: Record<string, unknown>
  consultation?: Record<string, string>
  assignedOwnerId?: string | null
  opportunityId?: string | null
  attribution: Record<string, string>
  revision: number
  createdAt: string
  updatedAt: string
}
// Owner decision: capacity pending. Keep institutional scheduling closed until
// approved instructor/host capacity has an authoritative verification workflow.
// Inquiry, review and requested rescheduling do not establish availability.
export const institutionalSchedulingPaused = (lead: {
  service: string
  consultation?: Record<string, string>
  offerSnapshot?: Record<string, unknown>
}) =>
  lead.service === 'institutional-training' ||
  lead.consultation?.type === 'training' ||
  lead.offerSnapshot?.serviceId === 'institutional-training'

export const canReadCommercial = (member: {
  active: boolean
  role: string
  commercial?: boolean
}) => member.active && (member.role === 'owner' || member.commercial === true)
export const canWriteCommercial = (member: {
  active: boolean
  role: string
  commercial?: boolean
}) =>
  member.active &&
  (member.role === 'owner' ||
    (member.role === 'manager' && member.commercial === true))

export type CommercialEligibility = {
  currentStage: string
  nextStage: CommercialStage | null
  canAdvance: boolean
  hasLinkedOpportunity: boolean
  currentEvidenceValid: boolean
  newCommitmentHold: string | null
  holds: string[]
  missing: string[]
  requirements: Array<{
    stage: CommercialStage
    met: boolean
    missing: string[]
  }>
  mode: string
}
