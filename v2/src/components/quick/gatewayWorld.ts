import { useMemo } from 'react'
import { jobKey, type QuickAction } from '../../shared/quickActions'
import { useHQ } from '../../store'
import { useResource } from '../ui'

/** Lists of the gateway in use. One that could not be read is left out, which says nothing about its cards. */
export type GatewayWorld = {
  tasks?: boolean
  goals?: string[]
  lists?: string[]
  pins?: string[]
  tilePages?: string[]
  jobs?: Record<string, string[]>
  boards?: Record<string, string[]>
}

/** What the cards point at, so only those lists are read. */
export function worldNeeds(cards: QuickAction[]) {
  const unique = (ids: (string | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))].sort()
  return {
    tasks: cards.some((a) => a.kind === 'goal' || a.kind === 'tasks'),
    tiles: cards.some((a) => a.kind === 'dashboard-tile' || a.kind === 'dashboard-page'),
    jobs: unique(
      cards.map((a) => (a.kind === 'run-job' || a.kind === 'job-card' ? jobKey(a)?.profile : undefined)),
    ),
    boards: unique(cards.map((a) => (a.kind === 'kanban' && a.boardSlug ? a.bot || 'default' : undefined))),
  }
}

async function read(needs: ReturnType<typeof worldNeeds>, bots: string[]): Promise<GatewayWorld> {
  const world: GatewayWorld = {}
  const known = (profile: string) => bots.includes(profile)
  await Promise.all([
    needs.tasks &&
      window.hq
        .call('tasks', { profile: 'default' })
        .then((list) => {
          world.tasks = list.enabled !== false
          world.goals = list.goals?.map((g) => g.id)
          world.lists = list.sections?.map((s) => s.id)
        })
        .catch(() => {}),
    needs.tiles &&
      window.hq
        .call('tiles', { action: 'list' })
        .then((board) => {
          world.pins = board.pins.map((p) => p.id)
          world.tilePages = board.pages.map((p) => p.id)
        })
        .catch(() => {}),
    ...needs.jobs.filter(known).map((profile) =>
      window.hq
        .rpc(profile, 'cron.manage', { action: 'list', include_disabled: true })
        .then((list) => {
          if (list.success !== false && !list.error && list.jobs)
            world.jobs = { ...world.jobs, [profile]: list.jobs.map((j) => j.job_id) }
        })
        .catch(() => {}),
    ),
    ...needs.boards.filter(known).map((profile) =>
      window.hq
        .call('agentBoard', { profile })
        .then((list) => {
          world.boards = { ...world.boards, [profile]: list.boards.map((b) => b.slug) }
        })
        .catch(() => {}),
    ),
  ])
  return world
}

export function useGatewayWorld(on: boolean, cards: QuickAction[], tick: number): GatewayWorld {
  const gateway = useHQ((s) => s.host?.gatewayId)
  const bots = useHQ((s) => s.bots)
  const profiles = useMemo(() => bots.filter((b) => !b.members).map((b) => b.id), [bots])
  const needs = JSON.stringify(on ? worldNeeds(cards) : undefined) ?? ''
  const scope = JSON.stringify([gateway, needs])
  const { value } = useResource(
    async () => (needs ? { scope, world: await read(JSON.parse(needs), profiles) } : undefined),
    [scope, tick],
    true,
  )
  return value?.scope === scope ? value.world : {}
}
