import { ArrowUpRight, FileText, MessageCircleQuestion, Phone, Sparkles } from 'lucide-react'
import { computerText } from '../computerText'
import { uiText } from '../shared/localization'
import { phoneGuideHelp, phoneGuideSetup, phoneGuideUse, type PhoneGuideRow } from '../shared/phoneGuide'
import { Dialog, Row, Section } from './ui'

const icons = { ask: Sparkles, call: Phone, steer: MessageCircleQuestion, summary: FileText }
const Rows = ({ rows }: { rows: PhoneGuideRow[] }) =>
  rows.map(({ icon, title, body }) => (
    <Row
      key={title}
      detail={computerText(body)}
      {...(icon in icons
        ? { icon: icons[icon as keyof typeof icons] }
        : {
            leading: (
              <strong className="phone-step" aria-hidden>
                {icon}
              </strong>
            ),
          })}
    >
      {uiText(title)}
    </Row>
  ))
export function PhoneGuide({ close, portal }: { close: () => void; portal?: () => void }) {
  return (
    <Dialog header label={uiText('Setup & how to use')} className="voice-help" onClose={close}>
      <div className="dialog-body">
        <Section title={uiText('Quick Setup')}>
          <Rows rows={phoneGuideSetup} />
          {portal && (
            <Row icon={ArrowUpRight} action={portal}>
              {uiText('Open samplehost Portal')}
            </Row>
          )}
        </Section>
        <Section title={uiText('How to use Phone Calls')}>
          <Rows rows={phoneGuideUse} />
        </Section>
        <Section title={uiText('Troubleshooting')}>
          {phoneGuideHelp.map(({ title, body }) => (
            <Row key={title} detail={uiText(body)}>
              {uiText(title)}
            </Row>
          ))}
        </Section>
        <p className="settings-note">
          {uiText('HQ reads call status, events and transcripts directly from samplehost with your API key.')}
        </p>
        <button className="primary" data-focus onClick={close}>
          {uiText('Done')}
        </button>
      </div>
    </Dialog>
  )
}
