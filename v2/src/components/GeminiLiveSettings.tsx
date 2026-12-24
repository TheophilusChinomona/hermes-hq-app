import { useState } from 'react'
import { geminiChoices, geminiModel, geminiVoices, type GeminiSettings } from '../shared/geminiLive'
import { uiText } from '../shared/localization'
import { Row, Select, Toggle, useResource } from './ui'

const custom = 'custom'

/** The Gemini Live choices kept on the bot's gateway. */
export function GeminiLiveSettings({ profile, value, locked, save }: {
  profile: string
  value: GeminiSettings
  locked: boolean
  save: (change: Partial<GeminiSettings>) => Promise<boolean>
}) {
  const [draft, type] = useState<string>()
  const model = draft?.trim() ?? ''
  const saveModel = async () => {
    if (geminiModel(model) && await save({ model })) type(undefined)
  }
  const voices = geminiVoices.includes(value.voice) ? geminiVoices : [value.voice, ...geminiVoices]
  const listed = useResource(() => window.hq.call('geminiModels', { profile }), [profile])
  const models = geminiChoices(listed.value ?? [], value.model)
  return (
    <>
      <Row right={<Select label={uiText('Gemini Live voice')} value={value.voice} disabled={locked}
        options={voices.map((name): [string, string] => [name, name])} change={(voice) => void save({ voice })} />}>
        {uiText('Gemini Live voice')}
      </Row>
      <Row detail={uiText('How long Gemini waits after you stop talking.')}
        right={<Select label={uiText('Reply speed')} value={value.pace} disabled={locked}
          options={[['patient', uiText('Patient')], ['balanced', uiText('Balanced')], ['snappy', uiText('Quick')]]}
          change={(pace) => void save({ pace: pace as GeminiSettings['pace'] })} />}>
        {uiText('Reply speed')}
      </Row>
      <Row detail={uiText('Gemini looks things up on Google by itself instead of asking your bot. Google may charge for searches.')}
        right={<Toggle label={uiText('Search with Google')} on={value.search} disabled={locked}
          change={(search) => void save({ search })} />}>
        {uiText('Search with Google')}
      </Row>
      <Row right={<Select label={uiText('Gemini Live model')} value={draft === undefined ? value.model : custom} disabled={locked}
        options={[...models.map((id): [string, string] => [id, id || uiText('Automatic')]), [custom, uiText('Other model…')]]}
        change={(id) => id === custom ? type(value.model) : void save({ model: id })} />}>
        {uiText('Gemini Live model')}
      </Row>
      {draft !== undefined && (
        <Row right={<button className="secondary" disabled={locked || !geminiModel(model)} onClick={() => void saveModel()}>{uiText('Save')}</button>}>
          <input className="field" aria-label={uiText('Model name')} placeholder={uiText('Model name')} autoFocus maxLength={81}
            value={draft} onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void saveModel()
              if (e.key === 'Escape') {
                e.stopPropagation()
                type(undefined)
              }
            }} />
        </Row>
      )}
    </>
  )
}
