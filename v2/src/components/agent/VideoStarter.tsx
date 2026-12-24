import { useState } from 'react'
import { ArrowLeft, Film, Paperclip, X } from 'lucide-react'
import { uiText } from '../../shared/localization'
import { errorText } from '../../shared/identity'
import type { Attachment } from '../../shared/types'
import { addToDraft, fitsSlot, videoKinds, videoLengths, videoMissing, videoPrompt, videoShapes, type VideoSlot } from '../../shared/videoStarter'
import { addFiles, canEditDraft, get, setDraft, toast } from '../../store'
import { Button, Row, Select } from '../ui'

/** Writes a request into the message field. It never sends, and never runs a tool itself. */
export function VideoStarter({ chatKey, replace, back, done }: {
  chatKey: string
  /** The '/' text that opened this list. It is not part of the message. */
  replace?: string
  back: () => void
  done: () => void
}) {
  const [kind, pick] = useState(videoKinds[0].id)
  const [text, type] = useState('')
  const [seconds, last] = useState('')
  const [shape, shapeTo] = useState('')
  const [files, attach] = useState<Record<string, Attachment | undefined>>({})
  const [error, fail] = useState('')
  const chosen = videoKinds.find((k) => k.id === kind)!
  const idea = { kind, text, files, seconds, shape }
  const missing = videoMissing(idea)
  const choose = async (slot: VideoSlot) => {
    fail('')
    try {
      const picked = await window.hq.call('pick', {})
      if (!picked.length) return
      if (picked.length > 1) return fail(uiText('Choose one file.'))
      if (!fitsSlot(slot, picked[0])) return fail(uiText(slot.media === 'image' ? 'Choose a picture.' : slot.media === 'audio' ? 'Choose an audio file.' : 'Choose a video.'))
      attach((all) => ({ ...all, [slot.id]: picked[0] }))
    } catch (e) {
      fail(errorText(e))
    }
  }
  const use = async () => {
    const thread = get().threads[chatKey]
    if (!thread || !canEditDraft(get().host, thread)) return fail(uiText('Open an editable chat first.'))
    const chosenFiles = chosen.slots.flatMap((slot) => files[slot.id] ?? [])
    if (chosenFiles.length) {
      await addFiles(chosenFiles, chatKey)
      // The store explains a refused file. Do not write a request that names one that is not there.
      if (!chosenFiles.every((file) => get().threads[chatKey]?.files.some((f) => f.id === file.id))) return
    }
    const draft = get().threads[chatKey]?.draft ?? ''
    setDraft(addToDraft(replace && draft === replace ? '' : draft, videoPrompt(idea)), chatKey)
    toast('Added to your message. Review it, then send.')
    done()
  }
  return (
    <>
      <div className="agent-actions">
        <button className="secondary" onClick={back}><ArrowLeft size={14} />{uiText('All commands')}</button>
      </div>
      <div className="agent-form">
        <h3>{uiText('Make a video')}</h3>
        <Row right={<Select label={uiText('Kind of video')} value={kind} options={videoKinds.map((k) => [k.id, uiText(k.label)])} change={(next) => { pick(next); attach({}); fail('') }} />}>
          {uiText('Kind')}
        </Row>
        {chosen.slots.map((slot) => (
          <Row
            key={slot.id}
            detail={files[slot.id]?.name ?? (slot.optional ? uiText('Optional') : undefined)}
            right={
              <>
                <button className="secondary" aria-label={uiText('Choose file') + ': ' + uiText(slot.label)} onClick={() => void choose(slot)}>
                  <Paperclip size={14} />{uiText(files[slot.id] ? 'Change' : 'Choose file')}
                </button>
                {files[slot.id] && <Button plain icon={X} size={14} label={uiText('Remove') + ': ' + uiText(slot.label)} onClick={() => attach((all) => ({ ...all, [slot.id]: undefined }))} />}
              </>
            }
          >
            {uiText(slot.label)}
          </Row>
        ))}
        <textarea className="field" aria-label={uiText(chosen.ask)} placeholder={uiText(chosen.ask)} maxLength={8000} value={text} onChange={(e) => type(e.target.value)} />
        <Row right={<Select label={uiText('Length')} value={seconds} options={videoLengths.map((v) => [v, v ? uiText('%@ seconds').replace('%@', v) : uiText('Any length')])} change={last} />}>
          {uiText('Length')}
        </Row>
        <Row right={<Select label={uiText('Shape')} value={shape} options={videoShapes.map(([v, name]) => [v, uiText(name)])} change={shapeTo} />}>
          {uiText('Shape')}
        </Row>
        <p className="hint">{uiText('The video model you set up may not support every option. Making a video can cost money.')}</p>
        {error && <p role="alert">{error}</p>}
        {!error && missing && <small>{uiText(missing)}</small>}
        <button className="primary" disabled={!!missing} onClick={() => void use()}><Film size={14} />{uiText('Add to message')}</button>
      </div>
    </>
  )
}
