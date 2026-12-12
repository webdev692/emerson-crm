import { useCallback, useEffect, useState } from 'react'
type Details = {
  lead: {
    revision: number
    assignedOwnerId: string | null
    kind: string
    consultation: Record<string, string>
    offerId: string
    opportunityId: string | null
  }
  staff: Array<{ id: string; name: string }>
  canWrite: boolean
  followups: Array<{ id: string; title: string; dueAt: string; status: string }>
  events: Array<{ id: string; kind: string; createdAt: string }>
  orders: Array<{
    id: string
    amountMinor: number
    currency: string
    invoiceReference: string
  }>
}
async function call(path: string, body?: unknown) {
  const response = await fetch(
    `/api/commercial/${path}`,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  const result = await response.json()
  if (!response.ok)
    throw new Error(result.error || 'Commercial details unavailable.')
  return result
}
export function CommercialLifecyclePanel({
  leadId,
  onUpdated,
}: {
  leadId: string
  onUpdated: () => void
}) {
  const [details, setDetails] = useState<Details | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [owner, setOwner] = useState(''),
    [title, setTitle] = useState(''),
    [due, setDue] = useState(''),
    [opportunity, setOpportunity] = useState(''),
    [evidence, setEvidence] = useState(''),
    [confirmedNeed, setConfirmedNeed] = useState(''),
    [buyerRole, setBuyerRole] = useState(''),
    [qualificationEvidence, setQualificationEvidence] = useState('')
  const load = useCallback(async () => {
    try {
      const result = await call(`details?leadId=${encodeURIComponent(leadId)}`)
      if (!result.lead) throw new Error('Commercial details unavailable.')
      setError('')
      setDetails(result)
      setOwner(result.lead.assignedOwnerId || '')
      setOpportunity(result.lead.opportunityId || '')
    } catch (e) {
      setDetails(null)
      setError(e instanceof Error ? e.message : 'Details unavailable.')
    }
  }, [leadId])
  useEffect(() => {
    let active = true
    void call(`details?leadId=${encodeURIComponent(leadId)}`)
      .then((result) => {
        if (!active) return
        if (!result.lead) throw new Error('Commercial details unavailable.')
        setDetails(result)
        setOwner(result.lead.assignedOwnerId || '')
        setOpportunity(result.lead.opportunityId || '')
        setError('')
      })
      .catch((error) => {
        if (active) {
          setDetails(null)
          setError(
            error instanceof Error ? error.message : 'Details unavailable.',
          )
        }
      })
    return () => {
      active = false
    }
  }, [leadId])
  async function mutate(action: string, fields: Record<string, unknown>) {
    if (!details) return
    setBusy(true)
    setError('')
    try {
      await call('lifecycle', {
        idempotencyKey: crypto.randomUUID(),
        leadId,
        revision: details.lead.revision,
        action,
        ...fields,
      })
      setNotice('Commercial record saved.')
      await load()
      onUpdated()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label="Commercial follow-up and delivery"
      className="commercial-lifecycle"
    >
      <h3>Follow-up and delivery</h3>
      {error && (
        <p role="alert" className="commercial-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {details && (
        <>
          <p>
            Offer: {details.lead.offerId || 'General inquiry'} · This review
            environment records synthetic activity only.
          </p>
          {details.lead.kind === 'consultation' && (
            <p>
              Consultation request: {details.lead.consultation.type},{' '}
              {details.lead.consultation.preferredWindow} (
              {details.lead.consultation.timeZone}). Status:{' '}
              {details.lead.consultation.status}. No appointment is confirmed.
            </p>
          )}
          {details.canWrite && (
            <fieldset disabled={busy}>
              <legend>Assigned follow-up</legend>
              <label>
                Responsible staff member
                <select
                  value={owner}
                  onChange={(e) => setOwner(e.target.value)}
                >
                  <option value="">Select staff</option>
                  {details.staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={!owner}
                onClick={() => void mutate('assign', { ownerId: owner })}
              >
                Assign owner
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void mutate('followup-create', {
                    ownerId: owner,
                    title,
                    dueAt: new Date(due).toISOString(),
                  })
                }}
              >
                <label>
                  Follow-up task
                  <input
                    value={title}
                    maxLength={160}
                    required
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  Due date and time (your device time zone)
                  <input
                    type="datetime-local"
                    value={due}
                    required
                    onChange={(e) => setDue(e.target.value)}
                  />
                </label>
                <button disabled={!owner} type="submit">
                  Create follow-up
                </button>
              </form>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void mutate('link-proposal', { opportunityId: opportunity })
                }}
              >
                <label>
                  Existing sales opportunity
                  <input
                    value={opportunity}
                    maxLength={36}
                    required
                    onChange={(e) => setOpportunity(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={!opportunity}
                  onClick={() =>
                    void mutate('link-opportunity', {
                      opportunityId: opportunity,
                    })
                  }
                >
                  Link sales opportunity
                </button>
                <button type="submit">Link approved proposal</button>
                <p>
                  Use the same stored opportunity throughout this inquiry.
                  Linking does not approve a stage or send a proposal.
                </p>
              </form>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void mutate('qualification-review', {
                    opportunityId: details.lead.opportunityId,
                    confirmedNeed,
                    buyerRole,
                    evidence: qualificationEvidence,
                  })
                }}
              >
                <h4>Prequalification review</h4>
                <p>
                  Record actual evidence of need and a plausible buyer role.
                  Formal S5 discovery approval remains separate. Add the
                  verified business source to the linked opportunity first.
                </p>
                <label>
                  Confirmed need
                  <textarea
                    required
                    maxLength={1000}
                    value={confirmedNeed}
                    onChange={(e) => setConfirmedNeed(e.target.value)}
                  />
                </label>
                <label>
                  Buyer role and basis
                  <input
                    required
                    maxLength={300}
                    value={buyerRole}
                    onChange={(e) => setBuyerRole(e.target.value)}
                  />
                </label>
                <label>
                  Qualification evidence URL
                  <input
                    required
                    type="url"
                    maxLength={1000}
                    value={qualificationEvidence}
                    onChange={(e) => setQualificationEvidence(e.target.value)}
                  />
                </label>
                <button type="submit" disabled={!details.lead.opportunityId}>
                  Record prequalification review
                </button>
              </form>
              <label>
                Completion or request evidence
                <input
                  value={evidence}
                  maxLength={1000}
                  onChange={(e) => setEvidence(e.target.value)}
                />
              </label>
              {details.lead.kind === 'consultation' && (
                <div>
                  <button
                    type="button"
                    disabled={!evidence}
                    onClick={() =>
                      void mutate('consultation-update', {
                        status: 'reviewed',
                        evidence,
                      })
                    }
                  >
                    Record request reviewed
                  </button>
                  <button
                    type="button"
                    disabled={!evidence}
                    onClick={() =>
                      void mutate('consultation-update', {
                        status: 'cancelled',
                        evidence,
                      })
                    }
                  >
                    Cancel consultation request
                  </button>
                  <button
                    type="button"
                    disabled={!evidence}
                    onClick={() =>
                      void mutate('consultation-update', {
                        status: 'reschedule-requested',
                        evidence,
                      })
                    }
                  >
                    Request another time
                  </button>
                </div>
              )}
            </fieldset>
          )}
          <h4>Follow-up tasks</h4>
          {!details.followups.length && <p>No follow-up tasks recorded.</p>}
          <ul>
            {details.followups.map((task) => (
              <li key={task.id}>
                {task.title} · {new Date(task.dueAt).toLocaleString()} ·{' '}
                {task.status}
                {details.canWrite && task.status === 'open' && (
                  <button
                    type="button"
                    disabled={busy || !evidence}
                    onClick={() =>
                      void mutate('followup-complete', {
                        followupId: task.id,
                        evidence,
                      })
                    }
                  >
                    Complete {task.title}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <h4>Order references</h4>
          <ul>
            {details.orders.map((order) => (
              <li key={order.id}>
                {order.invoiceReference}: {order.currency}{' '}
                {(order.amountMinor / 100).toFixed(2)} (synthetic; no invoice
                sent)
              </li>
            ))}
          </ul>
          <h4>Recorded activity</h4>
          <ul>
            {details.events.map((event) => (
              <li key={event.id}>
                {event.kind} · {new Date(event.createdAt).toLocaleString()}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
export function CommercialReporting() {
  const [report, setReport] = useState<{
      totals: Array<{
        currency: string
        grossExternalReceiptsMinor: number
        refundsMinor: number
        netExternalReceiptsMinor: number
        processingFeesMinor: number
        directCostsMinor: number
        laborCompensationMinor: number
        internalTransfersMinor: number
      }>
      consultationRequests: number
      proposalLinks: number
    } | null>(null),
    [error, setError] = useState('')
  return (
    <section
      className="commercial-newsletters"
      aria-label="Commercial reconciliation"
    >
      <h2>Commercial reconciliation</h2>
      <p>
        Synthetic receipts and allocations are separate from recognized revenue.
        A recognition policy has not been configured.
      </p>
      <button
        type="button"
        onClick={() => {
          setReport(null)
          setError('')
          void call('report')
            .then(setReport)
            .catch((e) => setError(e.message))
        }}
      >
        Load reconciliation report
      </button>
      {error && <p role="alert">Report unavailable: {error}</p>}
      {report && (
        <>
          <p>
            {report.consultationRequests} consultation requests;{' '}
            {report.proposalLinks} approved proposal links.
          </p>
          {!report.totals.length && (
            <p>No synthetic ledger transactions recorded.</p>
          )}
          {report.totals.map((t) => (
            <dl key={t.currency}>
              <dt>Currency</dt>
              <dd>{t.currency}</dd>
              <dt>Gross external receipts</dt>
              <dd>{(t.grossExternalReceiptsMinor / 100).toFixed(2)}</dd>
              <dt>Refunds</dt>
              <dd>{(t.refundsMinor / 100).toFixed(2)}</dd>
              <dt>Net external receipts</dt>
              <dd>{(t.netExternalReceiptsMinor / 100).toFixed(2)}</dd>
              <dt>
                Processing fees / direct costs / labor / internal transfers
              </dt>
              <dd>
                {[
                  t.processingFeesMinor,
                  t.directCostsMinor,
                  t.laborCompensationMinor,
                  t.internalTransfersMinor,
                ]
                  .map((x) => (x / 100).toFixed(2))
                  .join(' / ')}
              </dd>
              <dt>Recognized external revenue</dt>
              <dd>Unavailable: approved policy required</dd>
            </dl>
          ))}
        </>
      )}
    </section>
  )
}
