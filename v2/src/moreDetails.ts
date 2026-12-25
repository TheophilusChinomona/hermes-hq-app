import { create } from 'zustand'
import type { TaskList } from './shared/tasks'
import type { TileBoard } from './shared/tiles'
import { artifactDetail, favoriteDetail, pinnedDetail, taskDetail } from './shared/moreDetails'
import { isOpenClaw } from './shared/availability'
import { gatewayIssue } from './components/quick/targets'
import { get, useHQ, type State } from './store'

type Seen = { owner?: string; tasks?: TaskList['tasks']; board?: TileBoard; artifacts?: number }
/** The last lists a page read here. More repeats their counts and never reads anything itself. */
const useSeen = create<Seen>(() => ({}))
const ownerOf = (s: State) => JSON.stringify([s.host?.gatewayId, s.host?.favoriteAccountDigest])

export function noteList(list: Omit<Seen, 'owner'>) {
  const owner = ownerOf(get())
  useSeen.setState((s) =>
    s.owner === owner ? list : { tasks: undefined, board: undefined, artifacts: undefined, ...list, owner },
  )
}
// Someone changed the list. Until a page reads it again, its old count would be a guess.
if (typeof window !== 'undefined')
  window.addEventListener('hq.tasks.changed', () => useSeen.setState({ tasks: undefined }))

/** Short words beside More's rows, by place. Empty lists say nothing. */
export function useMoreDetails(shown: boolean): Record<string, string | undefined> {
  const seen = useSeen()
  const owner = useHQ(ownerOf)
  const claw = useHQ((s) => isOpenClaw(s.host))
  const board = useHQ((s) => s.prefs.quickBoard)
  const gateway = useHQ((s) => s.host?.gatewayId)
  const native = useHQ((s) => s.quickNativeGateway)
  const timezone = useHQ((s) => s.prefs.timezone)
  const bots = useHQ((s) => s.bots)
  // Files opens on the Bot in front. Worth a word only when that isn't the gateway's own first Bot.
  const files = useHQ((s) => s.workspace?.profile ?? s.active)
  if (!shown || claw) return {}
  const fresh = seen.owner === owner ? seen : {}
  const bot = bots.find((b) => b.id === files && !b.primary && b.id !== 'default')
  const live = new Set(bots.filter((b) => !b.members && !b.hidden).map((b) => b.id))
  return {
    'quick-actions': favoriteDetail(board.tiles, (action) => !gatewayIssue(action, gateway, native)),
    tasks: fresh.tasks && taskDetail(fresh.tasks, timezone),
    tiles: fresh.board && pinnedDetail(fresh.board.pins.filter((pin) => live.has(pin.profile)).length),
    artifacts: fresh.artifacts === undefined ? undefined : artifactDetail(fresh.artifacts),
    files: bot?.name,
    // Changes opens on the working Bot, never on a group.
    review: bot?.members ? undefined : bot?.name,
  }
}
