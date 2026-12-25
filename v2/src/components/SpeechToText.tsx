import { useState } from 'react'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { geminiModel, providerName, speechLanguage, type SpeechProvider, type SpeechToTextChange } from '../shared/speechToText'
import type { Bot } from '../shared/types'
import { settings, useHQ } from '../store'
import { Feedback, Row, Select, useResource } from './ui'

function needs(row: SpeechProvider) {
  switch (row.status) {
    case 'keys': return uiText('Needs a key')
    case 'signin': return uiText('Needs sign-in')
    case 'plan': return uiText('Not in your plan')
    case 'setup': return uiText('Needs setup')
    default: return ''
  }
}

function TextRow({ label, detail, saved, disabled, valid, save }: {
  label: string
  detail: string
  saved: string
  disabled: boolean
  valid: (text: string) => boolean
  save: (text: string) => void
}) {
  const [draft, type] = useState<string>()
  const text = (draft ?? saved).trim()
  const ready = draft !== undefined && text !== saved && valid(text) && !disabled
  return (
    <Row
      detail={detail}
      right={
        <>
          <input className="field" aria-label={label} maxLength={128} disabled={disabled} value={draft ?? saved}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && ready) save(text) }} />
          {draft !== undefined && text !== saved && (
            <button className="secondary" disabled={!ready} onClick={() => save(text)}>{uiText('Save')}</button>
          )}
        </>
      }
    >
      {label}
    </Row>
  )
}

/** The gateway's own speech-to-text services and what each still needs. Older gateways show nothing here. */
export function SpeechToTextSettings({ bot }: { bot: Bot }) {
  const locked = useHQ((s) => !!s.host?.readOnly || !!bot.gatewayReadOnly)
  const online = useHQ((s) => s.status === 'online')
  const setup = useResource(
    () => (online ? window.hq.call('speechToText', { profile: bot.id }) : Promise.resolve(undefined)),
    [bot.id, online],
    true,
  )
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const { value } = setup
  if (!value) return setup.error ? <Feedback loading={false} error={setup.error} reload={setup.reload} /> : null
  const off = locked || busy || setup.loading
  const save = async (change: SpeechToTextChange) => {
    if (off) return
    work(true)
    fail('')
    try {
      setup.reloadWith(await window.hq.call('saveSpeechToText', { profile: bot.id, change }))
    } catch (e) {
      fail(errorText(e))
    } finally {
      work(false)
    }
  }
  const { automatic, selected, providers, gemini } = value
  const chosen = providers.find((row) => row.id === selected)
  const auto = automatic && !['none', 'disabled'].includes(automatic)
    ? uiText('Automatic · %@').replace('%@', providerName(value, automatic))
    : uiText('Automatic')
  const detail = chosen
    ? [chosen.tag, needs(chosen)].filter(Boolean).join(' · ')
    : selected ? ''
    : automatic === 'disabled' ? uiText('Speech to text is off for this bot.')
    : automatic === 'none' ? uiText('No speech service is ready yet. Choose one and set it up.')
    : automatic ? uiText('Uses %@ now. A saved key alone never switches to a paid service.').replace('%@', providerName(value, automatic))
    : ''
  return (
    <>
      <Row
        detail={detail || undefined}
        right={
          <Select
            label={uiText('Speech to text service')}
            value={selected}
            disabled={off}
            options={[
              ['', auto],
              ...providers.map((row): [string, string] => [row.id, [row.name, needs(row)].filter(Boolean).join(' · ')]),
              ...(selected && !chosen ? [[selected, selected] as [string, string]] : []),
            ]}
            change={(provider) => void save({ provider })}
          />
        }
      >
        {uiText('Speech to text service')}
      </Row>
      {chosen?.status === 'keys' && !locked && (
        <Row action={() => settings('Vault & keys', bot.id)} detail={chosen.keys.join(', ') || undefined}>
          {uiText('Add its key in Vault & keys')}
        </Row>
      )}
      {gemini && (
        <>
          <TextRow key={'model:' + gemini.model} label={uiText('Gemini speech model')} detail={uiText('The usual choice is gemini-transcribe-1.')}
            saved={gemini.model} disabled={off} valid={geminiModel} save={(model) => void save({ gemini: { model } })} />
          <TextRow key={'language:' + gemini.language} label={uiText('Gemini speech language')}
            detail={uiText('A code such as en or es. Leave it empty to use the bot’s usual language.')}
            saved={gemini.language} disabled={off} valid={speechLanguage} save={(language) => void save({ gemini: { language } })} />
          <Row
            detail={uiText('Tidy drops filler words and applies spoken corrections.')}
            right={
              <Select label={uiText('How Gemini writes your words')} value={gemini.mode} disabled={off}
                options={[['verbatim', uiText('Word for word')], ['smart', uiText('Tidy')]]}
                change={(mode) => void save({ gemini: { mode: mode === 'smart' ? 'smart' : 'verbatim' } })} />
            }
          >
            {uiText('How Gemini writes your words')}
          </Row>
        </>
      )}
      {error && <Feedback loading={false} error={error} />}
    </>
  )
}
