import { useEffect, useRef, useState } from 'react'
import { uiText } from '../shared/localization'
import { pagePrompt, pageSendGap, type PageSendResult } from '../shared/pageAsk'
import { tileName, tileOwner, tileSource, type Tile } from '../shared/tiles'
import { get, toast } from '../store'
import { actTile } from '../tileMakers'
import { errorText } from '../shared/identity'
import { workingOn } from './TileMaking'
import { Dialog } from './ui'

/** A running tile's own hermes.send. The exact words are shown first, and only Send passes them to its Bot. */
export function useTileTalk(pin: Tile) {
  const [candidate, confirm] = useState<string>()
  const asking = useRef<(result: PageSendResult) => void>(undefined)
  const last = useRef(0)
  const answer = (result: PageSendResult) => {
    const done = asking.current
    asking.current = undefined
    confirm(undefined)
    done?.(result)
  }
  useEffect(
    () => () => {
      asking.current?.({ ok: false, error: 'declined' })
      asking.current = undefined
    },
    [],
  )
  const bot = get().bots.find((b) => b.id === pin.profile)?.name ?? pin.profile
  const talk = (raw: unknown) =>
    new Promise<PageSendResult>((resolve) => {
      const prompt = pagePrompt(raw)
      if ('error' in prompt) return resolve({ ok: false, error: prompt.error })
      const { status, host } = get()
      if (asking.current || workingOn(pin.id)) return resolve({ ok: false, error: 'busy' })
      if (Date.now() - last.current < pageSendGap) return resolve({ ok: false, error: 'throttled' })
      if (status !== 'online' || host?.readOnly) return resolve({ ok: false, error: 'undelivered' })
      asking.current = resolve
      confirm(prompt.text)
    })
  async function send() {
    if (candidate === undefined) return
    const words = candidate
    const done = asking.current
    asking.current = undefined
    confirm(undefined)
    last.current = Date.now()
    try {
      const board = await window.hq.call('tiles', { action: 'list' })
      const same = board.pins.find((p) => tileSource(p) === tileSource(pin))
      if (!same || !tileOwner(get().bots, same.profile, board))
        throw Error('This tile changed. Reopen it before sending.')
      await actTile(same, board, words)
      toast(uiText('Updating with %@…').replace('%@', () => bot))
      done?.({ ok: true })
    } catch (error) {
      toast(errorText(error))
      done?.({ ok: false, error: 'undelivered' })
    }
  }
  const dialog = candidate !== undefined && (
    <Dialog
      header
      label={uiText('Send Message to %@?').replace('%@', () => bot)}
      onClose={() => answer({ ok: false, error: 'declined' })}
      footer={
        <>
          <button className="secondary" data-focus onClick={() => answer({ ok: false, error: 'declined' })}>
            {uiText('Cancel')}
          </button>
          <button className="primary" onClick={() => void send()}>
            {uiText('Send')}
          </button>
        </>
      }
    >
      <div className="dialog-body page-request">
        <p>{uiText('“%@” wants to send this message:').replace('%@', () => tileName(pin))}</p>
        <blockquote>{candidate}</blockquote>
      </div>
    </Dialog>
  )
  return { talk, dialog }
}
