import { useEffect, useState } from 'react'
import { errorText } from '../shared/identity'
import { gptLiveModels, liveModel, voiceSummary, type LiveAccessOps, type LivePayment } from '../shared/liveAccess'
import { liveEngines, type VoiceEngine } from '../shared/liveVoice'
import { uiText } from '../shared/localization'
import type { Bot } from '../shared/types'
import { useHQ } from '../store'
import { GeminiLiveSettings } from './GeminiLiveSettings'
import { Feedback, Row, Select, useResource } from './ui'

const custom = 'custom'

/** What a voice chat starts now, and why it cannot. */
export function VoiceStarts({ name, summary, reason }: {
  name: string; summary: ReturnType<typeof voiceSummary>; reason?: string
}) {
  if (!summary) return null
  if (summary === 'starts') return <Row>{uiText('Voice chat starts %@ now.').replace('%@', name)}</Row>
  return (
    <Row detail={[reason && uiText(reason), uiText('You can use Standard for the call instead.')].filter(Boolean).join(' ')}>
      {uiText('%@ can’t start now.').replace('%@', name)}
    </Row>
  )
}

/** What pays for a bot's live calls, with the GPT-Live model. Older gateways show nothing here. */
export function LiveAccessSettings({ bot, engine }: { bot: Bot; engine: VoiceEngine }) {
  const readOnly = useHQ((s) => !!s.host?.readOnly || !!bot.gatewayReadOnly)
  const online = useHQ((s) => s.status === 'online')
  const access = useResource(
    () => (online ? window.hq.call('liveAccess', { profile: bot.id, engine }) : Promise.resolve(undefined)),
    [bot.id, engine, online],
    true,
  )
  const [busy, work] = useState(false)
  const [error, fail] = useState('')
  const [draft, type] = useState<string>()
  useEffect(() => {
    type(undefined)
    fail('')
  }, [bot.id, engine])
  const { value } = access
  if (!value) return access.error ? <Feedback loading={false} error={access.error} reload={access.reload} /> : null
  const name = liveEngines[engine]
  const plan = engine === 'grok-live' ? uiText('xAI plan') : uiText('ChatGPT plan')
  const names: Record<Exclude<LivePayment, 'auto'>, string> = {
    subscription: plan,
    api_key: engine === 'grok-live' ? uiText('xAI API key') : uiText('OpenAI API key'),
    nous: uiText('Nous credits'),
  }
  const locked = readOnly || busy || access.loading
  const save = async (change: Omit<LiveAccessOps['saveLiveAccess'][0], 'profile' | 'engine'>) => {
    if (locked) return false
    work(true)
    fail('')
    try {
      access.reloadWith(await window.hq.call('saveLiveAccess', { profile: bot.id, engine, ...change }))
      type(undefined)
      return true
    } catch (e) {
      fail(errorText(e))
      return false
    } finally {
      work(false)
    }
  }
  const sources = (Object.keys(names) as (keyof typeof names)[]).filter((kind) => value.held[kind] !== undefined)
  const model = value.model ?? ''
  const models: [string, string][] = [
    ['', uiText('Automatic')],
    ...gptLiveModels.map((id): [string, string] => [id, id]),
    ...(model && !gptLiveModels.includes(model) ? [[model, model] as [string, string]] : []),
    [custom, uiText('Other model…')],
  ]
  return (
    <>
      <VoiceStarts name={name} summary={voiceSummary(engine, value)}
        reason={sources.length && !value.next ? undefined : value.reason} />
      {value.gemini && <GeminiLiveSettings key={bot.id} profile={bot.id} value={value.gemini} locked={locked} save={(gemini) => save({ gemini })} />}
      {!!sources.length && (
        <Row
          detail={
            value.next
              ? value.auth === 'auto'
                ? uiText('Next call uses: %@. Automatic tries your plan first, then your key, then Nous credits.').replace('%@', names[value.next])
                : uiText('Next call uses: %@. It does not switch to another source.').replace('%@', names[value.next])
              : value.reason || uiText('Nothing is set up to pay for this engine yet.')
          }
          right={
            <Select
              label={uiText('Pay for live calls with')}
              value={value.auth}
              disabled={locked}
              options={[
                ['auto', uiText('Automatic')],
                ...sources.map((kind): [string, string] => [
                  kind,
                  value.held[kind] ? names[kind] : uiText('%@ (not set up)').replace('%@', names[kind]),
                ]),
              ]}
              change={(auth) => void save({ auth: auth as LivePayment })}
            />
          }
        >
          {uiText('Pay for live calls with')}
        </Row>
      )}
      {!!sources.length && engine === 'gpt-live' && (
        <Row
          detail={uiText('Used with an API key or Nous credits. A ChatGPT plan picks its own model.')}
          right={
            <Select
              label={uiText('GPT-Live model')}
              value={draft === undefined ? model : custom}
              disabled={locked}
              options={models}
              change={(id) => (id === custom ? type(model) : void save({ model: id }))}
            />
          }
        >
          {uiText('GPT-Live model')}
        </Row>
      )}
      {draft !== undefined && (
        <Row
          right={
            <button className="secondary" disabled={locked || !liveModel(draft.trim())} onClick={() => void save({ model: draft.trim() })}>
              {uiText('Save')}
            </button>
          }
        >
          <input
            className="field"
            aria-label={uiText('Model name')}
            placeholder={uiText('Model name')}
            autoFocus
            maxLength={128}
            value={draft}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && liveModel(draft.trim())) void save({ model: draft.trim() })
              if (e.key === 'Escape') {
                e.stopPropagation()
                type(undefined)
              }
            }}
          />
        </Row>
      )}
      {value.voice && (
        <Row right={<span className="muted">{value.voice}</span>}
          detail={value.picked ? uiText('Chosen for this bot.') : uiText('The gateway’s default voice.')}>
          {uiText('%@ voice').replace('%@', name)}
        </Row>
      )}
      {error && <Feedback loading={false} error={error} />}
    </>
  )
}
