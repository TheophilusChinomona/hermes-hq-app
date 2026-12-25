import { useSyncExternalStore } from 'react'
import { X } from 'lucide-react'
import { uiText } from '../shared/localization'
import { tileOwner, type TileBoard } from '../shared/tiles'
import { selectBot, toast, useHQ } from '../store'
import { dismissTile, makerThread, retryTile, stopTile, useTileMakers } from '../tileMakers'
import { pendingTiles, subscribeTiles, type Request } from '../tileWork'
import { useAction } from './agent/Workspace'
import { Button, Spinner } from './ui'

export const workingOn = (pin: string) =>
  pendingTiles().find(
    (req) => req.kind === 'change' && req.maker?.pin === pin && !useTileMakers.getState().outcomes[req.id],
  )
/** What a tile shows on itself while its Bot changes it, and just after. */
export function useTileWork(pin: string) {
  const items = useSyncExternalStore(subscribeTiles, pendingTiles)
  const outcomes = useTileMakers((s) => s.outcomes)
  const changed = useTileMakers((s) => !!s.changed[pin])
  return {
    changed,
    working: items.some((req) => req.kind === 'change' && req.maker?.pin === pin && !outcomes[req.id]),
  }
}

/** A tile being made or changed by itself: what was asked, the step the Bot is on, and its chat. */
export function TileMaking({ req, board }: { req: Request; board: TileBoard }) {
  const { profile, sid, maker } = req
  const bot = useHQ((s) => tileOwner(s.bots, profile, board))
  const thread = useHQ((s) => {
    const key = makerThread(req, s.threads)
    return key ? s.threads[key] : undefined
  })
  const writable = useHQ((s) => s.status === 'online' && !s.host?.readOnly)
  const outcome = useTileMakers((s) => s.outcomes[req.id])
  const trouble = useTileMakers((s) => s.trouble[req.id])
  const action = useAction()
  const name = bot?.name || profile
  const kind =
    req.kind === 'change'
      ? uiText('Tile change')
      : req.kind === 'duplicate'
        ? uiText('Tile variation')
        : uiText('New tile')
  const title = [req.kind !== 'new' && maker?.name, maker?.what].filter(Boolean).join(': ') || kind
  const busy = !outcome && !!thread?.running
  const status = thread?.prompts.length
    ? uiText('%@ Needs You').replace('%@', () => name)
    : busy
      ? thread.activity || uiText('Working…')
      : trouble
        ? uiText('Couldn’t update Tiles. HQ will try again.') + ' ' + trouble
        : !sid
          ? uiText('Starting…')
          : uiText('Checking the reply…')
  return (
    <div className="tile-request" role="group" aria-label={title}>
      <div>
        <strong className="tile-making-title">{outcome?.title || title}</strong>
        <small role="status">{outcome?.text || name + ' · ' + status}</small>
        {action.feedback}
      </div>
      {!outcome && <Spinner />}
      {busy && writable && !!sid && (
        <button
          className="secondary"
          disabled={action.busy}
          onClick={() => void action.run(() => stopTile(req))}
        >
          {uiText('Stop')}
        </button>
      )}
      {outcome?.retry && maker?.what && writable && bot && (
        <button
          className="secondary"
          disabled={action.busy}
          onClick={() => void action.run(() => retryTile(req, board))}
        >
          {uiText('Try Again')}
        </button>
      )}
      {sid && bot && (
        <button className="secondary" onClick={() => void selectBot(profile, sid)}>
          {uiText('Open Chat')}
        </button>
      )}
      {!busy && (
        <Button
          plain
          label={uiText('Dismiss') + ' ' + title}
          icon={X}
          onClick={() => void dismissTile(req).catch(toast)}
        />
      )}
    </div>
  )
}
