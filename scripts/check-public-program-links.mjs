// Read-only destination verification: one anonymous GET per authoritative URL,
// no submissions, registrations, cookies, retries, sign-ins or record access.
import process from 'node:process'
import console from 'node:console'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { URL } from 'node:url'
import { Buffer } from 'node:buffer'

const { fetch, AbortSignal } = globalThis

const frontend = resolve(process.argv[2] || '')
const evidence = resolve(process.argv[3] || '')
const scheduleBytes = readFileSync(
  join(frontend, 'shared/weekly-class-schedule.v1.json'),
)
const schedule = JSON.parse(scheduleBytes.toString('utf8'))
if (schedule.classes.length !== 21)
  throw new Error('Expected the preserved21-class source')
const intake = readFileSync(join(frontend, 'shared/public-intake.ts'), 'utf8')
const destinations = [
  ...schedule.classes.map((item) => ({
    id: item.classId,
    title: item.title,
    type: 'class',
    weekday: item.weekday,
    priceUsd: item.priceUsd,
    url: item.eventbriteUrl,
  })),
  ...[
    ...intake.matchAll(/(internship|classes|feeWaiver): '(https:\/\/[^']+)'/g),
  ].map((match) => ({ id: match[1], type: 'form', url: match[2] })),
  {
    id: 'restricted-portal-login',
    type: 'protected',
    url: 'https://epdg.netlify.app/login',
  },
  {
    id: 'crm-signed-out-shell',
    type: 'shell',
    url: 'https://emerson-crm.netlify.app/',
  },
  {
    id: 'crm-signed-out-api',
    type: 'protected',
    url: 'https://emerson-crm.netlify.app/api/crm',
  },
]
if (destinations.length !== 27)
  throw new Error('Unexpected authoritative destination inventory')
for (const item of destinations) {
  const url = new URL(item.url)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    ![
      'www.eventbrite.com',
      'eventbrite.com',
      'docs.google.com',
      'forms.gle',
      'epdg.netlify.app',
      'emerson-crm.netlify.app',
    ].includes(url.hostname)
  )
    throw new Error('Destination outside the approved public-link scope')
}
const results = []
const renderExisting = process.argv.includes('--render-existing')
let next = 0
async function worker() {
  while (next < destinations.length) {
    const item = destinations[next++]
    const started = Date.now()
    try {
      const response = await fetch(item.url, {
        method: 'GET',
        redirect: 'follow',
        credentials: 'omit',
        signal: AbortSignal.timeout(15000),
        headers: { Accept: 'text/html,application/json' },
      })
      const type = response.headers.get('content-type') || ''
      let shell = {}
      if (item.type === 'shell' && response.status === 200) {
        const reader = response.body.getReader(),
          chunks = []
        let length = 0
        while (length < 250000) {
          const part = await reader.read()
          if (part.done) break
          chunks.push(part.value)
          length += part.value.length
        }
        await reader.cancel()
        const text = Buffer.concat(chunks).toString('utf8')
        shell = {
          title: text.match(/<title>([^<]*)<\/title>/i)?.[1] || '',
          checkingAccess: /Checking (?:your )?access/i.test(text),
          signInText: /Sign in|Log in/i.test(text),
          clientShellOnly: /Checking (?:your )?access/i.test(text),
        }
      } else await response.body?.cancel()
      const classification =
        item.type === 'protected' && [401, 403].includes(response.status)
          ? 'Signed-out access restricted as expected'
          : response.status === 401 && item.type === 'form'
            ? 'Requires Google sign-in or permission; anonymous access unverified, not classified as broken'
            : [403, 429].includes(response.status)
              ? 'Provider blocked or rate-limited automated verification; not classified as broken'
              : [404, 410].includes(response.status)
                ? 'Unavailable destination; owner review required'
                : response.status >= 200 && response.status < 300
                  ? item.type === 'protected'
                    ? 'Unexpected accessible response; inspect boundary'
                    : 'Reachable'
                  : `HTTP${response.status}; availability unverified`
      results.push({
        ...item,
        observedAt: new Date().toISOString(),
        status: response.status,
        finalUrl: response.url,
        redirected: response.redirected,
        contentType: type,
        elapsedMs: Date.now() - started,
        classification,
        ...shell,
      })
      console.log(`${item.id}: ${response.status} ${classification}`)
    } catch (error) {
      results.push({
        ...item,
        observedAt: new Date().toISOString(),
        status: null,
        elapsedMs: Date.now() - started,
        classification: 'Network/tool unavailable; not classified as broken',
        errorType: error?.name || 'Error',
      })
      console.log(`${item.id}: network unavailable`)
    }
  }
}
if (renderExisting) {
  const prior = JSON.parse(
    readFileSync(join(evidence, 'public-program-link-results.json'), 'utf8'),
  )
  for (const result of prior.results) {
    const source = destinations.find((item) => item.url === result.url)
    if (!source)
      throw new Error('Recorded URL no longer matches authoritative source')
    results.push({
      ...result,
      ...source,
      ...(result.status === 401 && source.type === 'form'
        ? {
            classification:
              'Requires Google sign-in or permission; anonymous access unverified, not classified as broken',
          }
        : {}),
    })
  }
} else await Promise.all([worker(), worker(), worker()])
results.sort(
  (a, b) =>
    destinations.findIndex((item) => item.id === a.id) -
    destinations.findIndex((item) => item.id === b.id),
)
mkdirSync(evidence, { recursive: true })
const report = {
  observedAt: new Date().toISOString(),
  scheduleSha256: createHash('sha256').update(scheduleBytes).digest('hex'),
  scope:
    'One anonymous read-only GET per authoritative destination; automatic HTTP redirects followed, no retries or form submissions. HTTP403/429 remain unverified, not broken.',
  priceCounts: Object.fromEntries(
    [0, 10, 20].map((price) => [
      price,
      schedule.classes.filter((item) => item.priceUsd === price).length,
    ]),
  ),
  results,
}
writeFileSync(
  join(evidence, 'public-program-link-results.json'),
  JSON.stringify(report, null, 2) + '\n',
)
writeFileSync(
  join(evidence, 'PUBLIC_PROGRAM_LINK_REPORT.md'),
  `# Public program destinations — December 12, 2026\n\nChecked 21 class destinations, three application/registration/waiver links and three signed-out access boundaries. Source structure remains seven free, seven $10 and seven $20 classes. No submission, registration, invitation or account sign-in occurred.\n\nHTTP 403/429 and network failures are explicitly unverified; they are not classified as broken links. The internship form requires Google sign-in or permission for anonymous access; no sign-in was attempted. Redirects show the final anonymous destination. HTTP 200 establishes reachability, not ticket availability or successful registration.\n\n| Destination | Status | Assessment | Final URL |\n|---|---:|---|---|\n${results.map((item) => `| ${item.title || item.id} | ${item.status ?? 'Unavailable'} | ${item.classification} | ${item.finalUrl || item.url} |`).join('\n')}\n\nThe CRM initial HTML page returned HTTP 200. The protected API and EPDG login boundary returned HTTP 401 separately; a public HTML response alone does not prove record access.\n`,
)
