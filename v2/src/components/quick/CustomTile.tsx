import { useState } from 'react'
import { uiText } from '../../shared/localization'
import { errorText } from '../../shared/identity'
import type { TileChange } from '../../shared/tiles'
import type { Bot } from '../../shared/types'
import { addTileFavorites } from '../../favoriteTiles'
import { get, guardWorkspace, pref, set, useHQ } from '../../store'
import { TileEditor } from '../TileEditor'
import { useTileBoard } from '../tileData'
import { Dialog, Feedback } from '../ui'

/** The Tiles page's own form, opened from Favorites. A finished tile is put on the page it was opened from. */
export function CustomTile({
  bot,
  page,
  protect,
  close,
}: {
  bot: Bot
  page: string
  protect: (kind?: string) => void
  close: () => void
}) {
  const { board, loading, error, reload } = useTileBoard()
  const tilePage = useHQ((s) => s.prefs.tilePage)
  const [busy, wait] = useState(false)
  const [failure, fail] = useState('')
  if (!board)
    return (
      <Dialog label={uiText('Build a Custom Tile')} header className="qa-dialog" onClose={close}>
        <div className="dialog-body">
          <Feedback loading={loading} error={error} reload={reload} />
        </div>
      </Dialog>
    )
  async function save(change: TileChange) {
    if (busy || !board || get().host?.readOnly) return false
    wait(true)
    fail('')
    try {
      const next = await window.hq.call('tiles', {
        ...change,
        at: board.at,
        expectedRevision: board.revision,
      })
      const pins = next.pins.slice(0, change.action === 'batch' ? change.values.length : 1)
      set((s) => ({ artifactRevision: (s.artifactRevision ?? 0) + 1 }))
      const { tilePreviews, hiddenArtifacts } = get().prefs
      const keys = pins.map((pin) => JSON.stringify([pin.profile, pin.value]))
      pref({
        tilePreviews: [
          ...new Set([
            ...tilePreviews,
            ...pins.filter((pin) => pin.kind !== 'link').map((pin) => next.previewKeys[pin.id]),
          ]),
        ],
        hiddenArtifacts: hiddenArtifacts.filter((key) => !keys.includes(key)),
      })
      protect()
      addTileFavorites(pins, page)
      close()
      return true
    } catch (e) {
      fail(errorText(e))
      return false
    } finally {
      wait(false)
    }
  }
  return (
    <TileEditor
      form={{ kind: 'new' }}
      initialBot={bot.id}
      pages={board.pages}
      ownerIds={board.ownerIds}
      initialPage={board.pages.some((p) => p.id === tilePage) ? tilePage : board.pages[0].id}
      busy={busy}
      error={failure}
      save={save}
      protect={protect}
      favoritePage={page}
      close={() => {
        if (!busy) guardWorkspace(close)
      }}
    />
  )
}
