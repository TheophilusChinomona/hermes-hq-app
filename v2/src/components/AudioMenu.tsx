import { useState } from 'react'
import { AudioLines, Mic, Volume2, VolumeX } from 'lucide-react'
import { chooseMicrophone, chooseSpeaker, useAudioDevices } from '../audioDevices'
import { uiText } from '../shared/localization'
import { anchor, Button, Menu, menuGroups, type Action, type MenuPoint } from './ui'

/** Speak Replies, and where the conversation plays and listens. */
export function AudioMenu({
  silent,
  quiet,
  plain,
}: {
  silent: boolean
  quiet: (silent: boolean) => void
  plain?: boolean
}) {
  const [menu, open] = useState<MenuPoint>()
  const { speaker, microphone, speakers, microphones } = useAudioDevices(!!menu, {
    speaker: uiText('Speaker'),
    microphone: uiText('Microphone'),
  })
  const choices = (devices: [string, string][], current: string, choose: (id: string) => void): Action[] => {
    const known = devices.some(([id]) => id === current)
    return [['', uiText('System default')] as [string, string], ...devices].map(([id, label]) => ({
      label,
      choice: 'radio',
      // One that is not connected waits for its return. Until then the Mac's own is used.
      checked: known ? id === current : !id,
      action: () => {
        if (id !== current) choose(id)
      },
    }))
  }
  const name = (devices: [string, string][], current: string) =>
    devices.find(([id]) => id === current)?.[1] ?? uiText('System default')
  return (
    <>
      <Button
        plain={plain}
        label={uiText('Audio')}
        icon={silent ? VolumeX : AudioLines}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => open(menu ? undefined : anchor(e, true, true))}
      />
      {menu && (
        <Menu
          at={menu}
          close={() => open(undefined)}
          items={menuGroups(
            [
              {
                icon: silent ? VolumeX : Volume2,
                label: uiText('Speak Replies'),
                choice: 'checkbox',
                checked: !silent,
                action: () => quiet(!silent),
              },
            ],
            [
              {
                icon: Volume2,
                label: uiText('Speaker'),
                hint: name(speakers, speaker),
                sub: choices(speakers, speaker, chooseSpeaker),
              },
              {
                icon: Mic,
                label: uiText('Microphone'),
                hint: name(microphones, microphone),
                sub: choices(microphones, microphone, chooseMicrophone),
              },
            ],
          )}
        />
      )}
    </>
  )
}
