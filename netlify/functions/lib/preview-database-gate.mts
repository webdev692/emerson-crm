// Preview UI must not inherit access to a production-derived database branch.
// Set approval only after a separately verified synthetic database is connected.
export function previewDatabaseAllowed(
  env: (key: string) => string | undefined,
  deployment?: { context: string; published: boolean },
) {
  return (
    !deployment ||
    deployment.context === 'dev' ||
    (deployment.context === 'production' && deployment.published === true) ||
    env('CRM_PREVIEW_DATABASE_APPROVED') === 'true'
  )
}
