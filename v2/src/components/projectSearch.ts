import { useMemo } from 'react'
import { archivedPage, sessionIndex } from '../sessionPage'
import { projectOwners, useProfileResults } from './sessionDirectory'
import { projectMatches, type ProjectSearchScope } from '../shared/projectMatches'
import type { ProjectHolder } from '../shared/sessionProjects'

export function useProjectSearch({
  text,
  projectKey: key,
  profiles,
  signature,
  version,
  roots,
  own,
  holders,
  known,
  home,
  visible,
}: {
  text: string
  projectKey: string
  profiles: string[]
  signature: string
  version: unknown
  roots: string[]
  own: ReadonlySet<string>
  holders: ProjectHolder[]
  known: ProjectSearchScope['known']
  home?: ProjectSearchScope['home']
  visible: boolean
}) {
  const list = useProfileResults(
    profiles,
    async (profile, signal) => {
      let partial = false
      const read = <T>(task: Promise<T>) =>
        task.catch(() => {
          partial = true
          return undefined
        })
      const [titles, archive, messages] = await Promise.all([
        read(sessionIndex({ profile, scope: 'stored', query: text }, false, signal)),
        read(archivedPage(profile, text, undefined, false, signal)),
        read(
          window.hq.call('searchMessages', { profile, query: text, scope: 'stored', includeArchived: true }),
        ),
      ])
      signal.throwIfAborted()
      if (!titles && !archive && !messages) throw Error('Search is unavailable.')
      partial ||= !!messages?.partial
      const ids = new Set(
        holders.filter((holder) => holder.profile === profile).map((holder) => holder.item.id),
      )
      const matches = await projectMatches(
        profile,
        [
          ...(titles?.sessions ?? []).map((row) => ({ row, archived: false })),
          ...(archive?.sessions ?? []).map((row) => ({ row, archived: true })),
          ...(messages?.matches ?? []).map(({ row, excerpt, archived }) => ({
            row,
            excerpt,
            archived: !!archived,
          })),
        ],
        {
          text,
          key,
          roots,
          own,
          known,
          ids,
          home,
          owners: (id, wanted) =>
            projectOwners(id, wanted).catch(() => {
              partial = true
              return new Map<string, string>()
            }),
        },
      )
      return { matches, partial }
    },
    [signature, key, text],
    [version],
    visible && !!text && !!key,
  )
  return useMemo(
    () => ({
      results: text ? list.value?.results : undefined,
      pending: !!text && list.pending,
      partial:
        !!text &&
        !!list.value &&
        (list.value.failures.length > 0 || [...list.value.results.values()].some((page) => page.partial)),
      reload: list.reload,
    }),
    [list.value, list.pending, text, list.reload],
  )
}
