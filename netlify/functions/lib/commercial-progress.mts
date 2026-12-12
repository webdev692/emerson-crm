import { eq } from 'drizzle-orm'
import {
  commercialOrders,
  commercialLedger,
  commercialLifecycleEvents,
  records,
} from '../../../db/schema'
import { reconcileCommercialLedger } from './commercial-ledger.mts'
import type { CommercialTx } from './commercial-newsletter.mts'
export async function sandboxProgress(
  tx: CommercialTx,
  leadId: string,
  opportunityId: string | undefined,
) {
  const orders = await tx
    .select()
    .from(commercialOrders)
    .where(eq(commercialOrders.leadId, leadId))
  if (orders.length !== 1 || !opportunityId)
    return { paid: false, delivered: false, renewal: false }
  const order = orders[0],
    rows = await tx.select().from(records),
    opportunity = rows.find((x) => x.id === opportunityId),
    proposal = rows.find((x) => x.id === opportunity?.data.proposalId)
  if (
    order.proposalId !== proposal?.id ||
    order.proposalRevision !== proposal.revision
  )
    return { paid: false, delivered: false, renewal: false }
  const ledger = await tx
      .select()
      .from(commercialLedger)
      .where(eq(commercialLedger.orderId, order.id)),
    events = await tx
      .select()
      .from(commercialLifecycleEvents)
      .where(eq(commercialLifecycleEvents.leadId, leadId))
  const paid =
    !ledger.some((x) => x.kind === 'cancel') &&
    reconcileCommercialLedger(ledger)[0]?.netExternalReceiptsMinor ===
      order.amountMinor
  const matches = (kind: string) =>
    events.some(
      (x) =>
        x.kind === kind &&
        x.payload.orderId === order.id &&
        x.payload.proposalId === order.proposalId &&
        x.payload.proposalRevision === order.proposalRevision,
    )
  return {
    paid,
    delivered: paid && matches('delivery-recorded'),
    renewal:
      paid && (matches('renewal-recorded') || matches('referral-recorded')),
  }
}
