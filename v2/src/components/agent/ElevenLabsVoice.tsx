import { uiText } from '../../shared/localization'
import { Select, Spinner, useResource } from '../ui'

/** The voices of the gateway's own ElevenLabs account by name, or any other voice by its ID. */
export function ElevenLabsVoice({
  profile,
  value,
  label,
  change,
}: {
  profile: string
  value: string
  label: string
  change: (id: string) => void
}) {
  const { value: found, loading } = useResource(
    () => window.hq.call('elevenLabsVoices', { profile }),
    [profile],
  )
  const voices = found ?? []
  const known = voices.some((voice) => voice.id === value)
  return (
    <div className="setting-list">
      {loading && (
        <small role="status">
          <Spinner size={13} /> {uiText('Loading your voices…')}
        </small>
      )}
      {voices.length > 0 && (
        <Select
          label={label}
          value={known ? value : ''}
          options={[
            ...(known
              ? []
              : [['', uiText(value ? 'Custom voice ID' : 'Choose a voice')] as [string, string]]),
            ...voices.map((voice): [string, string] => [voice.id, voice.label]),
          ]}
          change={(id) => id && change(id)}
        />
      )}
      <input
        className="field"
        aria-label={uiText('Custom voice ID')}
        placeholder={uiText('Voice ID')}
        spellCheck={false}
        maxLength={200}
        value={value}
        onChange={(event) => change(event.target.value.trim())}
      />
      {!loading && (
        <small>
          {uiText(
            !found
              ? 'Your gateway couldn’t list your ElevenLabs voices. Type a voice ID.'
              : voices.length
                ? 'Pick one of your voices above, or type the ID of another ElevenLabs voice.'
                : 'Your ElevenLabs account has no voices yet. Type a voice ID.',
          )}
        </small>
      )}
    </div>
  )
}
