import { URL } from 'node:url'
/* Synthetic browser review only: no Identity or database. All API responses are intercepted. */
/* global window, document */
import process from 'node:process'
import console from 'node:console'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'
const require = createRequire(import.meta.url),
  root = process.cwd(),
  out = resolve(
    process.env.CRM_BROWSER_EVIDENCE_ROOT ||
      resolve(root, 'node_modules/.cache/phase-ii-browser'),
  )
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const axe = readFileSync(
  require.resolve(process.env.AXE_MODULE || 'axe-core/axe.min.js'),
  'utf8',
)
const html =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CRM Phase II synthetic review</title><style>*{box-sizing:border-box}body{font:16px/1.5 Arial,sans-serif;margin:0;padding:20px;background:#f5f7f5;color:#202522}main{max-width:1400px;margin:auto}@media(max-width:500px){body{padding:16px}}</style></head><body><main><h1>Commercial inquiries</h1><p>Local synthetic review only.</p><div id="root"></div></main><script type="module" src="/__phase_two.tsx"></script></body></html>'
const server = await createServer({
  configFile: false,
  root,
  logLevel: 'error',
  plugins: [
    react(),
    {
      name: 'synthetic-fixture',
      resolveId(id) {
        if (id === '/__phase_two.tsx')
          return resolve(root, '__phase_two.tsx').replaceAll('\\', '/')
      },
      load(id) {
        if (id.endsWith('/__phase_two.tsx'))
          return "import React from 'react';import{createRoot}from'react-dom/client';import{CommercialWorkspace}from'/src/components/commercial-workspace.tsx';createRoot(document.getElementById('root')).render(<CommercialWorkspace/>);"
      },
      configureServer(s) {
        s.middlewares.use(async (req, res, next) => {
          if (req.url !== '/') return next()
          res.setHeader('Content-Type', 'text/html')
          res.end(await s.transformIndexHtml('/', html))
        })
      },
    },
  ],
  server: { host: '127.0.0.1', port: 0 },
})
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const lead = {
  id: '10000000-0000-4000-8000-000000000001',
  kind: 'consultation',
  brand: 'EPDG',
  service: 'institutional-training',
  name: 'Synthetic institutional reviewer',
  email: 'reviewer@example.invalid',
  organization: 'Synthetic school',
  message: 'Request a synthetic training consultation.',
  stage: 'Engaged',
  newsletterStatus: 'pending-confirmation',
  contactPermission: 'Service follow-up only',
  attribution: { utm_source: 'synthetic', utm_campaign: 'phase_ii' },
  revision: 1,
  createdAt: '2026-12-12T12:00:00Z',
  updatedAt: '2026-12-12T12:00:00Z',
  consultation: {
    type: 'training',
    timeZone: 'America/New_York',
    preferredWindow: 'Tuesday afternoon',
    status: 'requested-not-booked',
  },
  offerId: '',
  assignedOwnerId: null,
  opportunityId: null,
}
const details = {
  lead,
  canWrite: true,
  staff: [
    { id: '20000000-0000-4000-8000-000000000001', name: 'Synthetic owner' },
  ],
  followups: [],
  events: [],
  orders: [],
}
const observed = [],
  errors = [],
  mutations = []
let unavailable = false
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_EXECUTABLE,
})
try {
  const context = await browser.newContext()
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1')
      throw Error('Unexpected external connection')
    if (!url.pathname.startsWith('/api/')) return route.continue()
    let result
    if (unavailable)
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Synthetic backend unavailable.' }),
      })
    if (url.pathname.endsWith('/pipeline'))
      result = { leads: [lead], canWrite: true }
    else if (url.pathname.endsWith('/eligibility'))
      result = {
        currentStage: lead.stage,
        nextStage: 'Discovery Scheduled',
        canAdvance: false,
        currentEvidenceValid: true,
        newCommitmentHold:
          'New proposal and order commitments require the current server-approved canonical offer, unchanged terms and matching registry revision. Historical receipts remain visible.',
        holds: [],
        missing: [
          'Instructor capacity is pending; institutional scheduling remains closed.',
          'Record verified discovery booking evidence or a completed meeting note; a request alone is insufficient.',
        ],
        hasLinkedOpportunity: false,
        requirements: [],
        mode: 'synthetic-sandbox',
      }
    else if (url.pathname.endsWith('/details')) result = details
    else if (url.pathname.endsWith('/report'))
      result = {
        totals: [
          {
            currency: 'USD',
            grossExternalReceiptsMinor: 39900,
            refundsMinor: 9900,
            netExternalReceiptsMinor: 30000,
            processingFeesMinor: 1000,
            directCostsMinor: 3000,
            laborCompensationMinor: 15000,
            internalTransfersMinor: 2000,
          },
        ],
        consultationRequests: 1,
        proposalLinks: 0,
      }
    else if (url.pathname.endsWith('/lifecycle')) {
      const input = route.request().postDataJSON()
      assert.equal(input.leadId, lead.id)
      assert.equal(input.revision, lead.revision)
      mutations.push(input.action)
      lead.revision++
      if (input.action === 'assign') lead.assignedOwnerId = input.ownerId
      if (input.action === 'followup-create')
        details.followups.push({
          id: '30000000-0000-4000-8000-000000000001',
          title: input.title,
          dueAt: input.dueAt,
          status: 'open',
        })
      details.events.push({
        id: randomUUID(),
        kind: input.action,
        createdAt: new Date().toISOString(),
      })
      result = { ok: true, revision: lead.revision }
    } else throw Error('Unexpected API route')
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(result),
    })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  for (const [name, width, height] of [
    ['desktop', 1366, 900],
    ['mobile', 390, 844],
    ['narrow', 320, 740],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto(origin)
    await page
      .getByRole('button', { name: /Synthetic institutional reviewer/ })
      .click()
    await page
      .getByRole('button', { name: 'Assign owner', exact: true })
      .waitFor()
    await page
      .getByRole('button', { name: 'Load reconciliation report' })
      .click()
    await page
      .getByText('Unavailable: approved policy required', { exact: true })
      .waitFor()
    await page.getByText(/Instructor capacity is pending\./).waitFor()
    await page.getByText(/New proposal and order commitments require/).waitFor()
    await page
      .getByRole('heading', { name: 'Sales evidence', exact: true })
      .waitFor()
    await page
      .getByText('More evidence is required before the next stage.', {
        exact: true,
      })
      .waitFor()
    await page
      .getByRole('button', {
        name: 'Record prequalification review',
        exact: true,
      })
      .waitFor()
    assert.equal(
      await page
        .getByRole('button', {
          name: 'Record Discovery Scheduled',
          exact: true,
        })
        .count(),
      0,
    )
    await page.addScriptTag({ content: axe })
    const scan = await page.evaluate(async () => ({
      width: document.documentElement.scrollWidth,
      violations: (await window.axe.run()).violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        targets: v.nodes.map((n) => n.target),
      })),
    }))
    assert.equal(scan.width <= width, true)
    assert.deepEqual(scan.violations, [])
    observed.push({
      name,
      width,
      institutionalSchedulingBlocked: true,
      ...scan,
    })
    await page.screenshot({ path: resolve(out, name + '.png'), fullPage: true })
  }
  await page
    .getByLabel('Responsible staff member')
    .selectOption(details.staff[0].id)
  await page.getByRole('button', { name: 'Assign owner', exact: true }).click()
  await page.getByText('Commercial record saved.', { exact: true }).waitFor()
  await page
    .getByLabel('Follow-up task', { exact: true })
    .fill('Review synthetic consultation request')
  await page
    .getByLabel('Due date and time (your device time zone)', { exact: true })
    .fill('2027-01-01T10:00')
  await page
    .getByRole('button', { name: 'Create follow-up', exact: true })
    .click()
  await page
    .getByRole('button', {
      name: 'Complete Review synthetic consultation request',
      exact: true,
    })
    .waitFor()
  assert.deepEqual(mutations, ['assign', 'followup-create'])
  unavailable = true
  await page.getByRole('button', { name: 'Load reconciliation report' }).click()
  await page.getByText(/Report unavailable:/).waitFor()
  assert.equal(await page.getByText('300.00', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  observed.push({
    interactions: mutations,
    unavailableRemovesStaleRevenue: true,
    pageErrors: errors,
    backend: 'synthetic browser responses only; no Identity or database',
  })
  writeFileSync(resolve(out, 'results.json'), JSON.stringify(observed, null, 2))
  console.log(JSON.stringify(observed, null, 2))
  await context.close()
} finally {
  await browser.close()
  await server.close()
}
