import { ArrowLeft, Check } from 'lucide-react'
import {
  builtInProviders,
  presetAdded,
  presetKey,
  providerPresets,
  type ProviderPreset,
} from '../../shared/providerPresets'
import { uiText } from '../../shared/localization'
import { Feedback, Row, Section, useResource } from '../ui'

/** What can be added: popular services and local model servers, any other address, and Hermes's own providers. */
export function AddProvider({
  profile,
  saved,
  choose,
  openKey,
  close,
}: {
  profile: string
  saved: { url: string }[]
  /** Fill in a new endpoint. Without a preset the form starts empty. */
  choose: (preset?: ProviderPreset) => void
  openKey: (name: string) => void
  close: () => void
}) {
  const keys = useResource(() => window.hq.call('agentKeys', { profile }), [profile])
  const fields = keys.value?.fields ?? []
  const added = (on: boolean) =>
    on && (
      <small>
        <Check size={14} /> {uiText('Added')}
      </small>
    )
  // Until the keys arrive a preset with its own key can't tell which page to open.
  const waiting = keys.loading && !keys.value
  const preset = (item: ProviderPreset) => {
    const key = presetKey(item, fields)
    return (
      <Row
        key={item.id}
        detail={uiText(item.detail)}
        right={added(presetAdded(item, fields, saved))}
        action={waiting && item.key ? undefined : () => (key ? openKey(key.key) : choose(item))}
      >
        {item.name}
      </Row>
    )
  }
  const own = builtInProviders(fields)
  return (
    <>
      <div className="agent-actions left">
        <button className="secondary" onClick={close}>
          <ArrowLeft size={14} /> {uiText('Back')}
        </button>
      </div>
      <Section title={uiText('Popular')}>
        {providerPresets.filter((item) => item.place === 'online').map(preset)}
        <p>{uiText('Fills in the name and address. You paste your key.')}</p>
      </Section>
      <Section title={uiText('On your network')}>
        {providerPresets.filter((item) => item.place === 'local').map(preset)}
        <p>
          {uiText(
            '127.0.0.1 is the computer Hermes runs on. If the model server is on another computer, change the address to that computer’s.',
          )}
        </p>
      </Section>
      <Section title={uiText('Any address')}>
        <Row
          detail={uiText('A company proxy, a self-hosted server or any service that speaks the OpenAI API')}
          action={() => choose()}
        >
          {uiText('Other service…')}
        </Row>
      </Section>
      {(!keys.value || own.length > 0) && (
        <Section title={uiText('Built into Hermes')}>
          <Feedback {...keys} />
          {own.map((item) => (
            <Row
              key={item.key.key}
              detail={item.detail && uiText(item.detail)}
              right={added(item.key.present)}
              action={() => openKey(item.key.key)}
            >
              {item.name}
            </Row>
          ))}
          {own.length > 0 && (
            <p>
              {uiText(
                'Hermes knows these services’ models already. Paste the key from your account with them.',
              )}
            </p>
          )}
        </Section>
      )}
    </>
  )
}
