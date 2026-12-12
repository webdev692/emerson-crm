import {
  CommercialLifecyclePanel,
  CommercialReporting,
} from './commercial-lifecycle'
import { useCallback, useEffect, useState } from 'react'
import {
  commercialStages,
  institutionalSchedulingPaused,
  type CommercialLead,
  type CommercialEligibility,
} from '../lib/commercial'
import './commercial-workspace.css'

async function request(path: string, body?: unknown) {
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
    throw new Error(
      typeof result.error === 'string'
        ? result.error
        : 'Commercial service unavailable.',
    )
  return result
}
export function CommercialWorkspace() {
  const [leads, setLeads] = useState<CommercialLead[]>([])
  const [canWrite, setCanWrite] = useState(false)
  const [stage, setStage] = useState('')
  const [brand, setBrand] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState('')
  const [evidence, setEvidence] = useState('')
  const [eligibility, setEligibility] = useState<CommercialEligibility | null>(
    null,
  )
  const [eligibilityError, setEligibilityError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    setEligibility(null)
    setEligibilityError('')
    try {
      const result = await request('pipeline')
      setError('')
      setLeads(result.leads)
      setCanWrite(result.canWrite === true)
    } catch (error) {
      setLeads([])
      setCanWrite(false)
      setError(
        error instanceof Error
          ? error.message
          : 'Unable to load commercial inquiries.',
      )
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => {
    let active = true
    request('pipeline')
      .then((result) => {
        if (active) {
          setLeads(result.leads)
          setCanWrite(result.canWrite === true)
          setLoading(false)
        }
      })
      .catch((error) => {
        if (active) {
          setError(
            error instanceof Error
              ? error.message
              : 'Commercial data unavailable.',
          )
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [])
  const selected = leads.find((lead) => lead.id === selectedId)
  useEffect(() => {
    let active = true
    if (!selectedId || loading) return
    void request('eligibility?leadId=' + encodeURIComponent(selectedId))
      .then((result) => {
        if (active) setEligibility(result)
      })
      .catch((error) => {
        if (active)
          setEligibilityError(
            error instanceof Error
              ? error.message
              : 'Sales evidence unavailable.',
          )
      })
    return () => {
      active = false
    }
  }, [selectedId, selected?.revision, loading])
  const nextStage = selected
    ? commercialStages[commercialStages.indexOf(selected.stage) + 1]
    : undefined
  const inquiries = leads.filter((lead) => lead.kind !== 'newsletter')
  const results = inquiries.filter(
    (lead) =>
      (!stage || lead.stage === stage) && (!brand || lead.brand === brand),
  )
  const newsletters = leads.filter((lead) => lead.kind === 'newsletter')
  const advance = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !nextStage) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await request('stage', {
        id: selected.id,
        revision: selected.revision,
        stage: nextStage,
        evidence,
        ...(selected.opportunityId
          ? { opportunityId: selected.opportunityId }
          : {}),
      })
      setEvidence('')
      setNotice(`Stage updated to ${nextStage}.`)
      await reload()
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Unable to update stage.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="commercial-workspace" aria-label="Commercial inquiries">
      <p>
        Commercial requests have a separate pipeline. Internship applications,
        résumés and student records remain in their existing restricted
        workflows.
      </p>
      <div className="commercial-toolbar">
        <label>
          Stage
          <select
            value={stage}
            onChange={(event) => setStage(event.target.value)}
          >
            <option value="">All stages</option>
            {commercialStages.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Company
          <select
            value={brand}
            onChange={(event) => setBrand(event.target.value)}
          >
            <option value="">All companies</option>
            {['TEE', 'TEA', 'EPDG'].map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => void reload()} disabled={loading}>
          Refresh inquiries
        </button>
      </div>
      {error && (
        <p role="alert" className="commercial-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <p role="status">
        {error
          ? 'Commercial counts are unavailable.'
          : loading
            ? 'Loading commercial inquiries…'
            : `${results.length} matching inquiries in the most recent ${leads.length} captures (up to 200).`}
      </p>
      {!error && !loading && (
        <div className="commercial-stages" aria-label="Pipeline counts">
          {commercialStages.map((item) => (
            <button
              type="button"
              key={item}
              aria-pressed={stage === item}
              onClick={() => setStage(stage === item ? '' : item)}
            >
              {item}
              <strong>
                {inquiries.filter((lead) => lead.stage === item).length}
              </strong>
            </button>
          ))}
        </div>
      )}
      {!loading && !error && results.length === 0 && (
        <p>No inquiries match this view.</p>
      )}
      {!error && !loading && (
        <section
          className="commercial-attribution"
          aria-label="Inquiry attribution"
        >
          <h2>Inquiry sources in this loaded batch</h2>
          <ul>
            {[
              ...new Set(
                inquiries.map(
                  (lead) =>
                    `${lead.brand} / ${lead.attribution.utm_source || 'Not supplied'}`,
                ),
              ),
            ].map((source) => (
              <li key={source}>
                {source}:{' '}
                {
                  inquiries.filter(
                    (lead) =>
                      `${lead.brand} / ${lead.attribution.utm_source || 'Not supplied'}` ===
                      source,
                  ).length
                }
              </li>
            ))}
          </ul>
          <p>
            These are captured inquiry counts, not unique visitors, conversion
            rates or revenue.
          </p>
        </section>
      )}
      <CommercialReporting />
      <div className="commercial-layout">
        <ul className="commercial-list">
          {results.map((lead) => (
            <li key={lead.id}>
              <button
                type="button"
                className="commercial-lead"
                aria-pressed={selectedId === lead.id}
                onClick={() => {
                  setSelectedId(lead.id)
                  setEvidence('')
                  setEligibility(null)
                  setEligibilityError('')
                }}
              >
                <strong>{lead.name || 'Newsletter request'}</strong>
                <span>
                  {lead.organization || lead.brand} · {lead.service}
                </span>
                <span>{lead.stage}</span>
                <small>
                  {new Date(lead.createdAt).toLocaleDateString()} ·{' '}
                  {lead.attribution.utm_source || 'Source not supplied'}
                </small>
              </button>
            </li>
          ))}
        </ul>
        {selected && (
          <section className="commercial-detail" aria-label="Selected inquiry">
            <h2>{selected.name || 'Newsletter request'}</h2>
            <dl>
              <dt>Email</dt>
              <dd>{selected.email}</dd>
              <dt>Company and service</dt>
              <dd>
                {selected.brand} · {selected.service}
              </dd>
              <dt>Contact permission</dt>
              <dd>{selected.contactPermission}</dd>
              <dt>Newsletter</dt>
              <dd>
                {selected.newsletterStatus === 'pending-confirmation'
                  ? 'Confirmation required; not subscribed'
                  : selected.newsletterStatus === 'suppressed'
                    ? 'Suppressed by no-contact restriction'
                    : selected.newsletterStatus === 'confirmed'
                      ? 'Confirmed subscription'
                      : selected.newsletterStatus === 'unsubscribed'
                        ? 'Unsubscribed'
                        : 'Not requested'}
              </dd>
              <dt>Request</dt>
              <dd className="commercial-message">{selected.message}</dd>
              <dt>Campaign</dt>
              <dd>
                {Object.entries(selected.attribution).map(([key, value]) => (
                  <div key={key}>
                    {key}: {value}
                  </div>
                ))}
              </dd>
            </dl>
            {institutionalSchedulingPaused(selected) && (
              <p className="commercial-note">
                Instructor capacity is pending. Institutional training remains a
                manual request; no session or discovery appointment can be
                scheduled or confirmed. Follow-up and requested rescheduling do
                not establish availability.
              </p>
            )}
            <section aria-label="Sales evidence" className="commercial-note">
              <h3>Sales evidence</h3>
              <p>
                Current authority is checked again when saving. Historical
                stages are retained when proof changes.
              </p>
              {eligibilityError ? (
                <p role="alert">
                  Sales evidence unavailable: {eligibilityError}
                </p>
              ) : !eligibility ? (
                <p role="status">Checking current sales evidence…</p>
              ) : (
                <>
                  {eligibility.newCommitmentHold && (
                    <p>{eligibility.newCommitmentHold}</p>
                  )}
                  {!eligibility.currentEvidenceValid && (
                    <>
                      <h4>Current review holds</h4>
                      <ul>
                        {eligibility.holds.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <p role="status">
                    {eligibility.nextStage
                      ? eligibility.canAdvance
                        ? 'Required evidence is present for the next stage.'
                        : eligibility.missing.length
                          ? 'More evidence is required before the next stage.'
                          : 'Your current role can review evidence; commercial management access is required to advance.'
                      : 'The recorded pipeline is complete; ongoing reviews remain separate.'}
                  </p>
                  {!!eligibility.missing.length && (
                    <>
                      <h4>Required for {eligibility.nextStage}</h4>
                      <ul>
                        {eligibility.missing.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </section>
            {canWrite &&
              nextStage &&
              (!institutionalSchedulingPaused(selected) ||
                commercialStages.indexOf(nextStage) <
                  commercialStages.indexOf('Discovery Scheduled')) &&
              selected.contactPermission !== 'Do not contact' && (
                <form onSubmit={(event) => void advance(event)}>
                  <h3>Move to {nextStage}</h3>
                  <p>
                    Uses the inquiry’s stored sales opportunity. Link or review
                    it in Follow-up and delivery below.
                  </p>{' '}
                  <label htmlFor="commercial-evidence">
                    Evidence or reference supporting this stage
                  </label>
                  <textarea
                    id="commercial-evidence"
                    required
                    minLength={1}
                    maxLength={1000}
                    value={evidence}
                    onChange={(event) => setEvidence(event.target.value)}
                    aria-describedby="commercial-evidence-help"
                  />
                  <p id="commercial-evidence-help">
                    Use an internal reference. Do not paste payment details,
                    private documents or student information. Stage changes are
                    recorded with your staff identity.
                  </p>
                  <button
                    type="submit"
                    disabled={
                      busy || !evidence.trim() || !eligibility?.canAdvance
                    }
                  >
                    {busy ? 'Saving…' : `Record ${nextStage}`}
                  </button>
                </form>
              )}
            <CommercialLifecyclePanel
              key={selected.id}
              leadId={selected.id}
              onUpdated={() => void reload()}
            />
            <p className="commercial-note">
              Closed Won records acceptance, not revenue. Payment Collected and
              later stages require verified payment reconciliation; payment
              processing is not enabled here.
            </p>
          </section>
        )}
      </div>
      {!error && !loading && (
        <section className="commercial-newsletters">
          <h2>Newsletter requests</h2>
          <p>
            {newsletters.length} requests in this loaded batch. Requested
            consent is recorded separately from service follow-up. A
            confirmation workflow and unsubscribe mechanism must be configured
            before sending newsletters.
          </p>
        </section>
      )}
    </section>
  )
}
