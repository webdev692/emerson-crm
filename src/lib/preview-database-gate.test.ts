// @vitest-environment node
import { expect, it } from 'vitest'
import { previewDatabaseAllowed } from '../../netlify/functions/lib/preview-database-gate.mts'
it('blocks unpublished and unknown hosted deploy contexts unless explicitly approved', () => {
  for (const context of [
    'deploy-preview',
    'branch-deploy',
    'production',
    'unknown',
  ])
    expect(
      previewDatabaseAllowed(() => undefined, { context, published: false }),
    ).toBe(false)
  expect(
    previewDatabaseAllowed(() => undefined, {
      context: 'production',
      published: true,
    }),
  ).toBe(true)
  expect(
    previewDatabaseAllowed(
      (key) => (key === 'CRM_PREVIEW_DATABASE_APPROVED' ? 'true' : undefined),
      { context: 'deploy-preview', published: false },
    ),
  ).toBe(true)
})
it('permits local injected test environments without implying hosted approval', () => {
  expect(previewDatabaseAllowed(() => undefined)).toBe(true)
  expect(
    previewDatabaseAllowed(() => undefined, {
      context: 'dev',
      published: false,
    }),
  ).toBe(true)
})
