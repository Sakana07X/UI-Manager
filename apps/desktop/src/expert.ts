// A display-only projection: no host calls, persisted project data or extra permissions.
type Summary = {
  ready: boolean
  pages: {id:string}[]
  lock?: { present:boolean; sha256:string|null; targetVersion:string|null; assetCount:number } | null
}
type Page = {
  page: string
  rev: string
  complete: boolean
  layout: string
  theme: string
  icons: string
  motion: string
  rows: string[][]
  actions?: Record<string,string|string[]>
  overlays?: string[]
}
export const checkKeys = ['project','lock','layout','cli','writable'] as const
type Checks = Partial<Record<typeof checkKeys[number],boolean>>

export function inspectDetails(project: Summary | null | undefined, id: string, data?: Page | null, checks?: Checks) {
  const selected = project?.ready && project.pages.some(page => page.id === id)
  const page = selected && data?.page === id ? data : null
  const lock = project?.ready ? project.lock : null
  const digest = lock?.present && lock.sha256 && /^[a-f0-9]{64}$/i.test(lock.sha256) ? lock.sha256 : null
  // CLI snippets are plain text. Never interpolate titles, absolute paths or arbitrary flags.
  const commands = selected && /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,119}$/.test(id) ? [
    'ui-manager context --page ' + id + ' --json',
    'ui-manager check --page ' + id + ' --json',
    'ui-manager check --all --json',
  ] : []
  return {
    digest, commands,
    version: lock?.present ? lock.targetVersion : null,
    count: lock?.present && Number.isInteger(lock.assetCount) && lock.assetCount >= 0 ? lock.assetCount : null,
    checks: checkKeys.map(key => ({key, passed: project?.ready ? checks?.[key] : undefined})),
    // Do not dump the response: task handles, opaque cursors and host paths are not design decisions.
    decisions: page ? {
      page: page.page, rev: page.rev, complete: page.complete,
      layout: page.layout, theme: page.theme, icons: page.icons, motion: page.motion,
      rows: page.rows, actions: page.actions, overlays: page.overlays,
    } : null,
  }
}
