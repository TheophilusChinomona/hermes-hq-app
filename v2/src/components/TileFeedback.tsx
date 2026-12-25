import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { get, startDraft } from '../store'
import { tileName, type Tile } from '../shared/tiles'
import { Button } from './ui'

export function TileFeedback({
  pin,
  bot,
  target,
  select,
  protect,
  block,
}: {
  pin: Tile
  bot: string
  target: string
  select: (s: string) => void
  protect: (v?: string) => void
  block: (v: boolean) => void
}) {
  const [text, write] = useState('')
  const [notes, save] = useState<string[]>([])
  const [error, fail] = useState('')
  const dirty = !!(text || notes.length)
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    if (target) box.current?.focus()
  }, [target])
  useLayoutEffect(() => {
    if (!dirty) return
    protect('tile comments')
    block(true)
    return () => {
      protect()
      block(false)
    }
  }, [dirty, block, protect])
  const comment = target ? 'On ' + JSON.stringify(target) + ' — ' + text.trim() : text.trim()
  return (
    <div className="tile-feedback">
      {notes.map((note, i) => (
        <div className="tile-note" key={i}>
          <span>{note}</span>
          <Button
            plain
            size={14}
            label={'Remove comment ' + (i + 1)}
            icon={X}
            onClick={() => save(notes.filter((_, n) => n !== i))}
          />
        </div>
      ))}
      {target && (
        <div className="tile-note">
          <span>{uiText("On")} {target}</span>
          <Button plain label={uiText("Clear selection")} size={14} icon={X} onClick={() => select('')} />
        </div>
      )}
      <label className="field-label" htmlFor="tile-question">
        {uiText("Ask")} {bot} about this tile
      </label>
      <textarea
        ref={box}
        className="field"
        id="tile-question"
        rows={2}
        value={text}
        maxLength={1500}
        onChange={(e) => write(e.target.value)}
      />
      {error && <p role="alert">{errorWords(error)}</p>}
      <div className="tile-actions">
        <button
          className="secondary"
          disabled={!text.trim() || notes.length >= 10}
          onClick={() => {
            save([...notes, comment])
            write('')
            select('')
          }}
        >
          Add comment
        </button>
        <button
          className="primary"
          disabled={!text.trim() && !notes.length}
          onClick={() => {
            const list = text.trim() ? [...notes, comment] : notes
            protect()
            startDraft(
              pin.profile,
              'About my tile ' +
                JSON.stringify(tileName(pin)) +
                ' at ' +
                JSON.stringify(pin.value) +
                '\n' +
                list.map((s, i) => i + 1 + '. ' + s).join('\n'),
            )
            if (get().workspace?.page === 'tiles') {
              protect('tile comments')
              fail(get().notice || 'Finish your current draft first.')
            }
          }}
        >
          {uiText("Review in chat")}
        </button>
      </div>
    </div>
  )
}
