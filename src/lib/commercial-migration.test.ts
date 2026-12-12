// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
const migration = readFileSync(
  new URL(
    '../../netlify/database/migrations/20261212185303_commercial_lead_pipeline/migration.sql',
    import.meta.url,
  ),
  'utf8',
)
it('keeps commercial schema additive, repeatable and unavailable to public roles', () => {
  expect(migration.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(3)
  expect(migration.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(3)
  expect(migration).toContain(
    'REVOKE ALL ON crm_commercial_leads, crm_commercial_events, crm_commercial_rate_limits FROM PUBLIC',
  )
  expect(migration.match(/DO \$\$ BEGIN/g)).toHaveLength(2)
  expect(migration).not.toMatch(/\b(DROP|TRUNCATE|DELETE|UPDATE)\b/)
  expect(migration).not.toContain('crm_education')
})
