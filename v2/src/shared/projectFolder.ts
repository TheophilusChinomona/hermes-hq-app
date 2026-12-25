// The folder HQ makes for a project created without one. It matches Hermes and iPhone:
// ~/Projects/<name> on the gateway computer, then -2, -3 when that folder already
// belongs to another project.
export function automaticFolder(name: string, attempt = 1) {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-/, '')
      .slice(0, 64)
      .replace(/-+$/, '') || 'project'
  return '~/Projects/' + slug + (attempt > 1 ? '-' + attempt : '')
}
