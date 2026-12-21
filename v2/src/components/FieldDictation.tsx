import { useLayoutEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { canUseMicrophone } from '../shared/availability'
import { get, set, toast, useHQ } from '../store'
import { record, type Recording } from '../voice'
import { useLiveTool } from '../liveTools'
import { Button } from './ui'

// Only mount inside a non-sensitive, editable field. Never submit the form.
export function FieldDictation({
  profile,
  append,
  disabled,
}: {
  profile: string
  append: (text: string) => void
  disabled: boolean
}) {
  const [active, show] = useState(false)
  const [owner] = useState(() => crypto.randomUUID())
  const available = useHQ((s) => canUseMicrophone(s.host, s.prefs))
  const occupied = useHQ((s) => !!s.recording && s.recording !== owner)
  const latest = useRef(append)
  useLayoutEffect(() => {
    latest.current = append
  })
  const capture = useRef<Recording | undefined>(undefined)
  const generation = useRef(0)
  function cancel() {
    generation.current++
    capture.current?.stop(true)
    capture.current = undefined
    if (get().recording === owner) set({ recording: undefined })
    show(false)
  }
  useLiveTool('microphone', active, cancel)
  useLayoutEffect(() => cancel, [profile, disabled, available])
  async function toggle() {
    if (active) return capture.current ? capture.current.stop() : cancel()
    if (get().recording) return
    const id = ++generation.current
    set({ recording: owner })
    show(true)
    const current = () => generation.current === id && get().recording === owner
    try {
      const mic = await record(profile, false, undefined, undefined, current)
      if (!current()) mic.stop(true)
      else capture.current = mic
      const text = await mic.done
      if (text && current()) latest.current(text)
    } catch (err) {
      if (current()) toast(err)
    } finally {
      if (generation.current === id) cancel()
    }
  }
  return available ? (
    <Button
      type="button"
      plain
      icon={active ? Square : Mic}
      label={active ? 'Finish dictation' : 'Dictate text'}
      disabled={disabled || occupied}
      onClick={() => void toggle()}
    />
  ) : null
}
