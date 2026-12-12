// Test-only filesystem configuration. These values never select a database or
// carry credentials; each test still creates its own loopback-only SQL cluster.
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function localPath(name: string, fallback: string) {
  const value = process.env[name] || fallback
  if (!isAbsolute(value) || value.startsWith('\\\\') || value.includes('://'))
    throw new Error(`${name} must be an absolute local filesystem path`)
  return resolve(value)
}

export const postgresBin = localPath(
  'CRM_TEST_POSTGRES_BIN',
  join(workspace, '.tools/postgresql-17.11/pgsql/bin'),
)
export const postgresEvidenceRoot = localPath(
  'CRM_TEST_EVIDENCE_ROOT',
  join(workspace, 'build-evidence/crm-isolated-postgres'),
)
export const epdgMigrationRoot = localPath(
  'CRM_TEST_EPDG_MIGRATIONS',
  join(
    workspace,
    'exchange/THE-EMERSON-EMPIRE_Backend/epdg-backend-core/learning-migrations',
  ),
)
