// Local integration verification only. Never supplies a database URL or starts
// the operating EPDG receiver. Each opted-in suite creates a disposable cluster.
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import console from 'node:console'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const evidence = process.env.CRM_TEST_EVIDENCE_ROOT
const postgres = process.env.CRM_TEST_POSTGRES_BIN
if (process.platform !== 'win32' || !evidence || !postgres)
  throw new Error(
    'Windows, CRM_TEST_EVIDENCE_ROOT and CRM_TEST_POSTGRES_BIN are required',
  )
for (const path of [evidence, postgres])
  if (!isAbsolute(path) || path.startsWith('\\\\') || path.includes('://'))
    throw new Error('Only absolute local filesystem paths are accepted')
if (!existsSync(join(postgres, 'initdb.exe')))
  throw new Error('Reviewed local PostgreSQL tools are missing')
const pgPackages = readdirSync(join(root, 'node_modules/.pnpm')).filter(
  (name) => /^pg@8\.[\d.]+$/.test(name),
)
if (pgPackages.length !== 1)
  throw new Error('Exactly one lockfile-installed pg driver is required')
const pgModules = join(
  root,
  'node_modules/.pnpm',
  pgPackages[0],
  'node_modules',
)
const env = {
  ...process.env,
  NODE_PATH: pgModules,
  CRM_TEST_EVIDENCE_ROOT: join(evidence, 'clusters'),
  CRM_FOUNDATION_POSTGRES_TEST: '1',
  CRM_EDUCATION_POSTGRES_TEST: '1',
  CRM_EDUCATION_HOSTED_POSTGRES_TEST: '1',
  CRM_EDUCATION_CONSUMER_POSTGRES: '1',
  CRM_WEBSITE_INTAKE_POSTGRES_TEST: '1',
  CRM_COMMERCIAL_POSTGRES_TEST: '1',
  CRM_PRODUCTS_POSTGRES_TEST: '1',
  CRM_SCALABLE_POSTGRES_TEST: '1',
  CRM_EDUCATION_LIVE_TEST: '0',
  CRM_EDUCATION_LIVE_RECEIVER_APPROVED: '0',
}
// No inherited production connection strings can reach child test processes.
for (const key of Object.keys(env))
  if (
    /^(?:PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSERVICE|DATABASE_URL|NETLIFY_DATABASE_URL|NEON_DATABASE_URL)$/.test(
      key,
    )
  )
    delete env[key]
mkdirSync(evidence, { recursive: true })
const suites = [
  'foundation-postgres',
  'education-postgres',
  'education-hosted-postgres',
  'education-hosted-seed.postgres',
  'education-consumer-guard.postgres',
  'website-intake-postgres',
  'commercial-postgres',
  'commercial-products-postgres',
  'commercial-scalable-postgres',
].filter((name) => existsSync(join(root, `src/lib/${name}.test.ts`)))
const requested = process.argv.slice(2)
if (requested.some((name) => !suites.includes(name)))
  throw new Error('Unknown isolated suite')
const selected = requested.length ? requested : suites
const results = []
function sourceManifest() {
  const files = {}
  const add = (path) => {
    files[relative(root, path).replaceAll('\\', '/')] = createHash('sha256')
      .update(readFileSync(path))
      .digest('hex')
  }
  const walk = (path) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) walk(child)
      else if (/\.(?:m?[jt]sx?|json|sql)$/.test(entry.name)) add(child)
    }
  }
  for (const folder of [
    'db',
    'netlify/functions',
    'netlify/database/migrations',
    'src/lib',
    'src/test',
  ])
    walk(join(root, folder))
  for (const file of ['package.json', 'pnpm-lock.yaml']) add(join(root, file))
  for (const file of [
    'commercial-server.mjs',
    'commercial-newsletter-server.mjs',
    'commercial-products-server.mjs',
    'commercial-offer-registry.mjs',
    'commercial-offer-registry.json',
  ]) {
    const path = resolve(root, '../frontend/shared', file)
    if (existsSync(path)) add(path)
  }
  const git = (args) =>
    spawnSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).stdout?.trim() || ''
  return {
    capturedAt: new Date().toISOString(),
    baseRevision: git(['rev-parse', 'HEAD']),
    worktreeDirty: Boolean(git(['status', '--porcelain'])),
    files,
  }
}
for (const name of selected) {
  const file = `src/lib/${name}.test.ts`
  const resultFile = join(evidence, `${name}.json`)
  const sourceSha256 = createHash('sha256')
    .update(readFileSync(join(root, file)))
    .digest('hex')
  const startedAt = new Date().toISOString()
  const manifestFile = join(evidence, `${name}-source-manifest.json`)
  writeFileSync(manifestFile, JSON.stringify(sourceManifest(), null, 2) + '\n')
  const child = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      file,
      '--maxWorkers=1',
      '--reporter=json',
      `--outputFile=${resultFile}`,
    ],
    {
      cwd: root,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 600000,
      maxBuffer: 8_000_000,
    },
  )
  writeFileSync(
    join(evidence, `${name}.log`),
    `${child.stdout || ''}${child.stderr || ''}`,
  )
  const report = existsSync(resultFile)
    ? JSON.parse(readFileSync(resultFile, 'utf8'))
    : null
  const result = {
    suite: name,
    sourceSha256,
    sourceManifest: manifestFile,
    startedAt,
    finishedAt: new Date().toISOString(),
    exitCode: child.status,
    passed: report?.numPassedTests ?? 0,
    failed: report?.numFailedTests ?? 0,
    skipped: report?.numPendingTests ?? 0,
    report: resultFile,
    ...(child.error ? { runnerError: child.error.message } : {}),
  }
  results.push(result)
  console.log(
    `${name}: exit=${result.exitCode} passed=${result.passed} failed=${result.failed} skipped=${result.skipped}`,
  )
}
writeFileSync(
  join(evidence, 'isolated-run-summary.json'),
  JSON.stringify(
    {
      observedAt: new Date().toISOString(),
      node: process.version,
      pgDriver: pgPackages[0],
      scope:
        'Real PostgreSQL and production handler logic; injected synthetic Identity/database factory; no hosted database or receiver.',
      operatingEpdgReceiverEnabled: false,
      results,
    },
    null,
    2,
  ) + '\n',
)
process.exitCode = results.some(
  (result) => result.exitCode !== 0 || result.failed,
)
  ? 1
  : 0
