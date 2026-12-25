import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { CheckCircle2, Download, TriangleAlert } from 'lucide-react'
import { errorText } from '../shared/identity'
import { macScreenNotes, type MacScreen } from '../shared/macScreen'
import { offVisibilityChange, onVisibilityChange, windowHidden } from '../windowVisibility'
import { useHQ } from '../store'
import { Dialog, Spinner } from './ui'

/**
 * The screen plugin's word on control while a Mac screen is live. Undefined until the first read, null when
 * the plugin has nothing to say. A failed read keeps the last answer.
 */
export function useMacScreen(profile: string, live: boolean) {
  const [mac, set] = useState<MacScreen | null>()
  useEffect(() => {
    set(undefined)
    if (!live) return
    let active = true,
      working = false,
      timer: ReturnType<typeof setTimeout> | undefined
    const read = async () => {
      clearTimeout(timer)
      if (!active || working || windowHidden()) return
      working = true
      try {
        const next = await window.hq.call('screenHealth', { profile })
        if (active) set(next ?? null)
      } catch {
        if (active) set((last) => last ?? null)
      } finally {
        working = false
        if (active) timer = setTimeout(() => void read(), 15_000)
      }
    }
    const visible = () => void read()
    void read()
    onVisibilityChange(visible)
    return () => {
      active = false
      clearTimeout(timer)
      offVisibilityChange(visible)
    }
  }, [profile, live])
  return mac
}

const points = [
  {
    icon: Download,
    lead: 'Hermes installs a small helper',
    rest: 'on your Mac and reports its progress in your bot’s chat.',
  },
  {
    icon: CheckCircle2,
    lead: 'Your Mac asks you to approve',
    rest: 'Screen Recording to view, and Accessibility to click and type.',
  },
  {
    icon: TriangleAlert,
    lead: 'Your whole screen is shared,',
    rest: 'with pointer and keyboard control, with people who have Screen access on your gateway.',
  },
] as const

export function ScreenNotes({
  profile,
  mac,
  setup,
}: {
  profile: string
  mac?: MacScreen | null
  setup: () => void
}) {
  const [open, show] = useState(false)
  const [checking, check] = useState(false)
  const [result, report] = useState('')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const notes = macScreenNotes(mac)
  if (mac === undefined || (!notes.length && mac?.inputReady)) return null
  async function read() {
    check(true)
    report('')
    try {
      report(uiText(await window.hq.call('screenCheck', { profile })))
    } catch (e) {
      report(errorText(e))
    } finally {
      check(false)
    }
  }
  return (
    <div className="screen-notes" role="status">
      {notes.map((note) => (
        <p key={note}>
          <TriangleAlert size={14} />
          {note}
        </p>
      ))}
      {!mac?.inputReady && (
        <button className="link" onClick={() => show(true)}>
          {uiText('Enable Screen Control')}
        </button>
      )}
      {open && (
        <Dialog
          className="capture-setup"
          header
          label={uiText('Enable Screen Control')}
          onClose={() => show(false)}
          footer={
            <>
              <button className="secondary" disabled={checking} onClick={() => void read()}>
                {checking ? <Spinner /> : uiText('Check Setup')}
              </button>
              {!readOnly && (
                <button
                  className="primary"
                  onClick={() => {
                    show(false)
                    setup()
                  }}
                >
                  {uiText('Enable Control with Hermes')}
                </button>
              )}
            </>
          }
        >
          <div className="dialog-body screen-points">
            {points.map(({ icon: Icon, lead, rest }) => (
              <p key={lead}>
                <Icon size={16} />
                <span>
                  <strong>{uiText(lead)}</strong> {uiText(rest)}
                </span>
              </p>
            ))}
            {result && <p role="status">{result}</p>}
          </div>
        </Dialog>
      )}
    </div>
  )
}
