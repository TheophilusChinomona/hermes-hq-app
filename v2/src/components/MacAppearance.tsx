import { useEffect, useState } from 'react'
import { dockIcons, type DockChoice, type DockLook, type DockStatus } from '../shared/dockIcon'
import { pref, toast, useHQ } from '../store'
import { Row, Section, Select, Toggle, Feedback, useMedia } from './ui'
import { errorText } from '../shared/identity'
import './macAppearance.css'

function IconPicker() {
  const systemDark = useMedia('(prefers-color-scheme: dark)')
  const [selection, show] = useState<DockStatus>()
  const [busy, wait] = useState(false)
  const [failure, fail] = useState('')
  const [reload, refresh] = useState(0)
  useEffect(() => {
    let current = true
    const load = () =>
      void window.hq.call('dockIcon', { action: 'status' }).then(
        (result) => {
          if (current) {
            show(result)
            fail('')
          }
        },
        (error) => {
          if (current) fail(errorText(error))
        },
      )
    load()
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [systemDark, reload])
  async function choose(next: DockChoice) {
    if (busy) return
    wait(true)
    try {
      show(await window.hq.call('dockIcon', { action: 'set', ...next }))
    } catch (error) {
      toast(error)
    } finally {
      wait(false)
    }
  }
  return (
    <Section title="Dock icon">
      {failure || !selection ? (
        <Feedback loading={!failure} error={failure} reload={() => refresh((n) => n + 1)} />
      ) : (
        <>
          <Row
            detail="Only the Dock changes. Finder keeps the installed app icon."
            right={
              <Select
                label="Dock icon appearance"
                disabled={busy}
                value={selection.look}
                options={[
                  ['automatic', 'Follow Mac'],
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                ]}
                change={(look) => void choose({ icon: selection.icon, look: look as DockLook })}
              />
            }
          >
            Icon appearance
          </Row>
          <div className="dock-pictures" role="group" aria-label="Dock icons">
            {(Object.keys(dockIcons) as DockChoice['icon'][]).map((icon) => (
              <button
                type="button"
                key={icon}
                data-setting-focus={selection.icon === icon ? 'Dock icon' : undefined}
                aria-pressed={selection.icon === icon}
                aria-disabled={busy}
                onClick={() => void choose({ icon, look: selection.look })}
              >
                <img alt="" draggable={false} width={62} height={62} src={selection.previews[icon]} />
                <span>{dockIcons[icon]}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Section>
  )
}

export function MacAppearance() {
  const appearance = useHQ((s) => s.prefs.appearance)
  const drive = appearance['hqn.thinkingDrive']
  return (
    <>
      <Section title="Activity">
        <Row
          detail="Outline a Bot while it works."
          right={
            <Toggle
              label="Working Ring"
              on={appearance['hqn.workingRing'] === true}
              change={(on) => pref({ appearance: { ...appearance, 'hqn.workingRing': on } })}
            />
          }
        >
          Working Ring
        </Row>
        <Row
          detail="Change the effect when you adjust reasoning effort. Reduce Motion keeps it still."
          right={
            <Select
              label="Thinking Bar"
              value={drive === 'afterburner' || drive === 'calm' ? drive : 'lightspeed'}
              options={[
                ['lightspeed', 'Lightspeed'],
                ['afterburner', 'Afterburner'],
                ['calm', 'Calm'],
              ]}
              change={(value) => pref({ appearance: { ...appearance, 'hqn.thinkingDrive': value } })}
            />
          }
        >
          Thinking Bar
        </Row>
      </Section>
      <IconPicker />
    </>
  )
}
