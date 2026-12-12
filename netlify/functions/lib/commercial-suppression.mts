import type { RecordData } from '../../../src/lib/crm-types'
import { normalize } from '../../../src/lib/rules'
type Contact = { organizationId: string | null; data: RecordData }
type Suppression = { organizationId: string | null; data: RecordData }
// Existing contact identities may be attached to a permanently suppressed organization.
// This lookup does not merge, update or disclose any shared or HR record.
export function hasCommercialSuppression(
  email: string,
  suppressions: Suppression[],
  contacts: Contact[],
) {
  const matching = contacts.filter(
    (contact) => normalize(contact.data.email || '') === normalize(email),
  )
  const organizations = new Set(
    matching.map((contact) => contact.organizationId).filter(Boolean),
  )
  return (
    matching.some(
      (contact) =>
        contact.data.contactPermission === 'Do not contact' ||
        contact.data.suppressed === true,
    ) ||
    suppressions.some(
      (row) =>
        normalize(row.data.identity || '') === normalize(email) ||
        (!!row.organizationId && organizations.has(row.organizationId)),
    )
  )
}
