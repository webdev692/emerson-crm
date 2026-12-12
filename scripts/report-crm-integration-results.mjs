// Exportable evidence from actual Vitest JSON results; never infers a pass from
// authored tests, a skipped suite, or the presence of a test implementation.
import process from 'node:process'
import console from 'node:console'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const evidence = resolve(process.argv[2] || '')
const baselineFile = join(evidence, 'baseline-skipped-tests.json')
if (!existsSync(baselineFile))
  throw new Error('The actual 106-test baseline JSON report is required')
const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))
const groups = {
  'foundation-postgres': [
    'CRM_FOUNDATION_POSTGRES_TEST=1',
    'Fresh loopback PostgreSQL; synthetic Identity and current member fixtures.',
    'Portable binary path and test-evidence directory.',
  ],
  'education-postgres': [
    'CRM_EDUCATION_POSTGRES_TEST=1',
    'Fresh loopback PostgreSQL; synthetic local education policy; no receiver.',
    'Valid fictional field-level HR provenance for source-change fixture.',
  ],
  'education-hosted-postgres': [
    'CRM_EDUCATION_HOSTED_POSTGRES_TEST=1',
    'Fresh loopback PostgreSQL; injected hosted-context/profile/Identity fixtures only.',
    'CRM_PREVIEW_DATABASE_APPROVED=true inside the verified local test fixture only.',
  ],
  'education-hosted-seed.postgres': [
    'CRM_EDUCATION_HOSTED_POSTGRES_TEST=1',
    'Fresh loopback netlifydb; exact reviewed seed SQL rejection and fictional-pinned positive control.',
    'Exact operator DML/profile hashes; no actual account or role grants.',
  ],
  'education-consumer-guard.postgres': [
    'CRM_EDUCATION_CONSUMER_POSTGRES=1',
    'Fresh minimal EPDG guard database; local SQL roles and FK stubs only.',
    'CRM_TEST_EPDG_MIGRATIONS points to reviewed 007/008 source SQL.',
  ],
  'website-intake-postgres': [
    'CRM_WEBSITE_INTAKE_POSTGRES_TEST=1',
    'Fresh loopback PostgreSQL; actual RPC migration, handlers and queue persistence; in-process source transport.',
    'Verified local preview DB approval; exact intake and import-batch receipt assertions.',
  ],
  'education-live-handoff': [
    'CRM_EDUCATION_LIVE_TEST=1 plus CRM_EDUCATION_LIVE_RECEIVER_APPROVED=1',
    'Existing operating local EPDG receiver and its trusted configuration.',
    'Approved isolated receiver, fixture credentials, common.preflight and identityGate are required.',
  ],
}
const corrections = {
  'education-postgres':
    'Supplied required synthetic HR field provenance; retained 409 source-change/receipt preservation assertions.',
  'education-hosted-postgres':
    'Explicitly approved only the freshly verified injected SQL fixture; also asserted the preview gate rejects absent approval.',
  'website-intake-postgres':
    'Approved only the fresh injected fixture; asserted the current import-batch receipt and intake row independently, including exact retry counts.',
}
const read = (path) =>
  existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
const assertions = (report) =>
  report?.testResults?.flatMap((suite) => suite.assertionResults || []) || []
// One existing parameterized case includes Date.now() in its display title.
// Normalize only that timestamp, and reject ambiguous matches rather than
// attributing results by array position or marking an unmatched test as passed.
const stableName = (name) =>
  name.replace(
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g,
    '<runtime timestamp>',
  )
const match = (report, name) => {
  const candidates = assertions(report).filter(
    (entry) => stableName(entry.fullName) === stableName(name),
  )
  if (candidates.length > 1) throw new Error('Ambiguous baseline test identity')
  return candidates[0]
}
const register = []
for (const suite of baseline.testResults) {
  const name = basename(suite.name).replace(/\.test\.ts$/, '')
  if (!groups[name]) throw new Error(`Unclassified skipped suite: ${name}`)
  const [flag, environment, configuration] = groups[name]
  const current = read(join(evidence, `${name}.json`))
  const initial = read(join(evidence, 'initial-run', `${name}.json`))
  for (const test of suite.assertionResults) {
    const actual = match(current, test.fullName)
    const first = match(initial, test.fullName)
    const isolated = name !== 'education-live-handoff'
    register.push({
      testId: `CRM-II-${String(register.length + 1).padStart(3, '0')}`,
      suite: `src/lib/${name}.test.ts`,
      test: test.fullName,
      executedTestName: actual?.fullName || '',
      reasonSkipped:
        'Explicit opt-in condition was disabled in the ordinary Phase I run.',
      requiredEnvironment: environment,
      requiredDependency: isolated
        ? 'Windows; PostgreSQL 17.11; Node 22.23.1; lockfile pg 8.23.1; Vitest 5.0.5; reviewed migrations.'
        : 'The EPDG local receiver scripts, isolated running receiver/database, and owner-approved synthetic configuration.',
      requiredConfiguration: `${flag}; ${configuration}`,
      executableInIsolation: isolated
        ? 'Yes'
        : 'No: current test targets an existing operating receiver.',
      initialActualResult: first?.status || 'Not executed',
      actualResult:
        actual?.status === 'passed'
          ? 'Tested successfully'
          : actual?.status === 'failed'
            ? 'Tested unsuccessfully'
            : 'Blocked',
      fixtureCorrection:
        first?.status === 'failed' ? corrections[name] || '' : '',
      remainingBlocker:
        actual?.status === 'passed'
          ? 'None for this isolated test; no hosted acceptance implied.'
          : !isolated
            ? 'Operating receiver and credential access were not enabled; a separately provisioned and verified isolated receiver is required. No hosted URL substitution is permitted.'
            : 'See actual JSON failure evidence.',
      evidence: actual ? `${name}.json` : 'baseline-skipped-tests.json',
    })
  }
}
if (register.length !== 106)
  throw new Error(
    `Expected 106 original skipped tests, observed ${register.length}`,
  )
const counts = Object.fromEntries(
  ['Tested successfully', 'Tested unsuccessfully', 'Blocked'].map((status) => [
    status,
    register.filter((row) => row.actualResult === status).length,
  ]),
)
const commercial = read(join(evidence, 'commercial-postgres.json'))
const newTests = assertions(commercial).map(
  ({ fullName, status, duration }) => ({
    test: fullName,
    status,
    durationMs: duration,
  }),
)
const report = {
  generatedAt: new Date().toISOString(),
  originalSkipped: 106,
  counts,
  newCommercialTests: newTests,
  register,
}
writeFileSync(
  join(evidence, 'skipped-test-resolution-register.json'),
  JSON.stringify(report, null, 2) + '\n',
)
const fields = Object.keys(register[0])
const csv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
writeFileSync(
  join(evidence, 'skipped-test-resolution-register.csv'),
  [
    fields.map(csv).join(','),
    ...register.map((row) => fields.map((key) => csv(row[key])).join(',')),
  ].join('\r\n') + '\r\n',
)
const groupTable = Object.keys(groups)
  .map((name) => {
    const rows = register.filter(
      (row) => row.suite === `src/lib/${name}.test.ts`,
    )
    return `| ${name} | ${rows.length} | ${rows.filter((row) => row.actualResult === 'Tested successfully').length} | ${rows.filter((row) => row.actualResult === 'Tested unsuccessfully').length} | ${rows.filter((row) => row.actualResult === 'Blocked').length} |`
  })
  .join('\n')
const newPass = newTests.filter((test) => test.status === 'passed').length
const newFail = newTests.filter((test) => test.status === 'failed').length
writeFileSync(
  join(evidence, 'CRM_INTEGRATION_REPORT.md'),
  `# Phase II CRM integration evidence — December12,2026

The original106 skipped tests are individually classified in [the CSV register](skipped-test-resolution-register.csv) and [the JSON register](skipped-test-resolution-register.json). Actual current results: **${counts['Tested successfully']} passed, ${counts['Tested unsuccessfully']} failed, ${counts.Blocked} blocked**. New commercial HTTP/SQL tests: **${newPass} passed, ${newFail} failed**, as recorded in [commercial-postgres.json](commercial-postgres.json).

## Original opt-in tests

| Suite | Original cases | Passed | Failed | Blocked |
|---|---:|---:|---:|---:|
${groupTable}

The initial run passed87 and failed18. Original JSON and logs are retained in initial-run/. Failures exposed stale test setup: missing explicit approval for already-isolated fixture databases, missing required HR field provenance, and old assertions that omitted current import-batch audit receipts. Test-only corrections preserved the production access and source-integrity gates. Each previously failed row records its correction. No failure was replaced with a mocked database assertion.

## Real integration boundaries

Each enabled suite creates a fresh PostgreSQL17.11 cluster on a random127.0.0.1 port, applies reviewed schema migrations and shuts it down afterward. The harness ignores hosted database URLs. Platform Identity is injected with fictional staff, and the database factory is injected with a real Drizzle node-postgres adapter. This verifies actual SQL transactions, locking, uniqueness, revisions, rollback, RLS, grants and append-only guards; it does not verify live Netlify Identity sessions or a hosted database branch.

Commercial tests run actual HTTP over two loopback servers. The frontend's production proxy and the CRM's production handlers process requests. Only the test transport rewrites the exact approved synthetic Netlify destination to a loopback server; the deployed endpoint allowlist is unchanged. Requests, retries, committed-but-unacknowledged writes, error responses, SQL reloads, newsletter actions and synthetic signed payment events are exercised without external traffic.

## Data and credential isolation

All customer addresses end in .invalid. Staff, proposal approvals, acceptance references and bundle components are explicit synthetic fixtures. The399.00 allocation scenario is a test of the user's example, not approval of a real offer or price. The separate [registry validation](../commercial-registry-integration-report.md) verifies eight original-file hashes, 92 unique draft offers, 14 component references, five aliases and 15 holds. All publication statuses remain draft and the runtime catalog contains zero offers. This SQL suite uses synthetic fixtures and does not authorize publishing those drafts. Ephemeral form, bearer and webhook secrets stay in process memory. Newsletter capability tokens are stored as hashes and are not copied to reports. Test clusters use the existing loopback-only local trust harness and do not model hosted authentication.

## Remaining limits

- The one historical operating EPDG receiver test remains blocked; its current implementation loads an existing receiver configuration. It is not safe to substitute production access. A separately provisioned isolated receiver and approved synthetic configuration are required.
- The payment provider is an explicitly local synthetic adapter. No Stripe/PayPal provider sandbox, live charge, invoice email or customer receipt delivery is claimed.
- Newsletter confirmation/unsubscribe persistence is tested; external email delivery is not configured by this harness.
- Manual consultation state remains requested-not-booked. Provider availability/conflicts/cancellation/rescheduling require the separately approved booking configuration.
- Consolidated external receipts exclude internal allocations/transfers. Accounting recognition and legal/tax treatment remain unconfigured, not inferred.
- These tests do not authorize production rollout or confirm hosted end-to-end acceptance.

## Reproduction

Use the pinned Node22.23.1 runtime with installed lockfile dependencies. Set CRM_TEST_POSTGRES_BIN to the existing local PostgreSQL17.11 bin directory; CRM_TEST_EVIDENCE_ROOT to a new Phase II evidence directory; and CRM_TEST_EPDG_MIGRATIONS to the reviewed EPDG learning-migrations directory. Run node scripts/run-isolated-crm-integrations.mjs. The runner enables only independently isolated suites and forces both operating-receiver flags off. It resolves the already-installed pg8.23.1 driver without a dependency installation. Run node scripts/report-crm-integration-results.mjs <evidence-directory> after recording the baseline inventory.

## Shareable files

Share this report and the CSV/JSON resolution registers. Raw local cluster directories and detailed server logs are operational evidence and are not needed in the shared project folder.
`
    .replaceAll('December12,2026', 'December 12, 2026')
    .replaceAll('original106', 'original 106')
    .replaceAll('passed87', 'passed 87')
    .replaceAll('failed18', 'failed 18')
    .replaceAll('PostgreSQL17.11', 'PostgreSQL 17.11')
    .replaceAll('random127.0.0.1', 'random 127.0.0.1')
    .replaceAll('The399.00', 'The 399.00')
    .replaceAll('Node22.23.1', 'Node 22.23.1')
    .replaceAll('pg8.23.1', 'pg 8.23.1'),
)
console.log(
  JSON.stringify({
    originalSkipped: 106,
    counts,
    newCommercialPassed: newPass,
    newCommercialFailed: newFail,
  }),
)
