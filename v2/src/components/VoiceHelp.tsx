import { Laptop, Hand, MessageSquareText, Mic, AudioLines, CirclePause, type LucideIcon } from 'lucide-react'
import { computerText } from '../computerText'
import { uiText } from '../shared/localization'
import { introRows, voiceHelp, type VoiceHelpIcon } from '../shared/voiceHelp'
import { micKey } from '../shared/voicePreferences'
import { modal, useHQ } from '../store'
import { startTalk } from '../startTalk'
import { learn } from '../voiceLessons'
import { Dialog, Row, Section } from './ui'

const icons: Record<VoiceHelpIcon, LucideIcon> = {
  talk: AudioLines,
  interrupt: Hand,
  chat: MessageSquareText,
  away: Laptop,
  mic: Mic,
  pause: CirclePause,
}
function Rows({ name, intro }: { name: string; intro?: boolean }) {
  const memo = useHQ((s) => s.prefs.appearance[micKey] === 'memo')
  const release = useHQ((s) => s.prefs.memoOnRelease !== false)
  const rows = voiceHelp(memo ? 'memo' : 'dictate', release)
  return (
    <Section>
      {(intro ? rows.slice(0, introRows) : rows).map(({ icon, title, body }) => (
        <Row key={title} icon={icons[icon]} detail={computerText(body).replace('%@', () => name)}>
          {uiText(title)}
        </Row>
      ))}
    </Section>
  )
}
/** Before the first conversation on this Mac. Closing it starts nothing, and it is offered again next time. */
export function TalkIntro({ name }: { name: string }) {
  return (
    <Dialog
      header
      label={uiText('Talk with %@').replace('%@', () => name)}
      className="voice-help"
      onClose={() => modal()}
      footer={
        <>
          <button className="secondary" onClick={() => modal()}>
            {uiText('Not Now')}
          </button>
          <button
            className="primary"
            data-focus
            onClick={() => {
              learn('intro')
              modal()
              startTalk(true)
            }}
          >
            {uiText('Start Talking')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <Rows name={name} intro />
      </div>
    </Dialog>
  )
}
export function VoiceHelp({ name, close }: { name: string; close: () => void }) {
  return (
    <Dialog header label={uiText('How Voice Works')} className="voice-help" onClose={close}>
      <div className="dialog-body">
        <Rows name={name} />
        <button className="primary" data-focus onClick={close}>
          {uiText('Done')}
        </button>
      </div>
    </Dialog>
  )
}
