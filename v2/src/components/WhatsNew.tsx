import { uiText } from '../shared/localization'
import { useEffect, useState } from 'react'
import { BookOpen, MessagesSquare, Palette, Star } from 'lucide-react'
import { highlightsRelease } from '../shared/whatsNew'
import { modal, useHQ } from '../store'
import { Dialog, Row, Section } from './ui'
import { HQ2Guide } from './HQ2Guide'
import { themesFor } from '../shared/macTheme'

export function WhatsNew({ close = () => modal() }: { close?: () => void }) {
  const [guide, showGuide] = useState(false)
  const shortcut = useHQ((s) => (s.host?.platform === 'darwin' ? '⌘N' : 'Ctrl+N'))
  const claw = useHQ((s) => s.host?.engine === 'openclaw')
  useEffect(() => {
    try {
      localStorage.setItem('hq.whatsNew', JSON.stringify(highlightsRelease))
    } catch {
      /* The notes remain available in About even without local storage. */
    }
  }, [])
  return (
    <>
      <Dialog header label={uiText("What’s new")} onClose={close} className="release-highlights">
        <div className="dialog-body">
          <Section title={'HQ Bot ' + highlightsRelease}>
            <Row
              icon={Star}
              detail={
                'Right-click a Bot to set your Main Bot for this gateway. Choose the Bot for ' +
                shortcut +
                ' separately in Typing & shortcuts.'
              }
            >
              Your Main Bot
            </Row>
          </Section>
          <Section>
            <Row
              icon={Palette}
              detail={
                'Choose from ' +
                themesFor(claw).length +
                ' themes. Add a photo to the app or chat and adjust Soft Cards in Appearance.'
              }
            >
              Backgrounds and themes
            </Row>
          </Section>
          <Section>
            <Row
              icon={MessagesSquare}
              detail={uiText("Open Sessions to switch chats or find scheduled runs. Your unsent draft stays with its conversation.")}
            >
              Return to a conversation
            </Row>
          </Section>
          <Section>
            <Row
              icon={BookOpen}
              label={uiText("HQ 2 guide")}
              detail={uiText("Moving from HQ 1 to HQ 2")}
              action={() => showGuide(true)}
            >
              {uiText("HQ 2 guide")}
            </Row>
          </Section>
        </div>
      </Dialog>
      {guide && <HQ2Guide close={() => showGuide(false)} />}
    </>
  )
}
