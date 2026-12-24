import { useId, useState } from 'react'
import { uiText } from '../../../shared/localization'
import type { ModelRoute } from '../../../shared/modelSetup'
import { matchWords } from '../../../shared/agent'
import { Feedback, useResource } from '../../ui'
import { Check } from './Fields'

/** What every task on this route is told, and which tools it may keep. */
export function RouteBrief({
  profile,
  value,
  set,
}: {
  profile: string
  value: ModelRoute
  set: (fields: Partial<ModelRoute>) => void
}) {
  const id = useId()
  const [open, show] = useState(false)
  // Hermes ignores both fields when a route runs as another Bot.
  if (value.profile) return <p className="hint">{uiText('This route runs as another Bot, so its own instructions and tools apply.')}</p>
  const chosen = value.toolsets ?? []
  return (
    <>
      <label htmlFor={id}>
        {uiText('Standing instructions')}
        <textarea
          id={id}
          className="field"
          rows={3}
          maxLength={8000}
          value={value.instructions ?? ''}
          placeholder={uiText('What to focus on and how to report back')}
          onChange={(e) => set({ instructions: e.target.value || undefined })}
        />
      </label>
      <details onToggle={(e) => show(e.currentTarget.open)}>
        <summary>
          {uiText('Limit tools')} · {chosen.length ? chosen.join(', ') : uiText('No limit')}
        </summary>
        {open && <Tools profile={profile} chosen={chosen} set={(toolsets) => set({ toolsets })} />}
      </details>
    </>
  )
}

function Tools({ profile, chosen, set }: {
  profile: string
  chosen: string[]
  set: (names?: string[]) => void
}) {
  const [query, type] = useState('')
  const data = useResource(() => window.hq.rpc(profile, 'profiles.describe', { name: profile }), [profile])
  const listed = data.value?.toolsets ?? []
  const rows = [
    ...listed.map((t) => ({ name: t.name, label: t.label || t.name })),
    // Keep a saved name visible when this Bot no longer lists that toolset.
    ...chosen.filter((name) => !listed.some((t) => t.name === name)).map((name) => ({ name, label: name })),
  ].filter((t) => matchWords(t.label + ' ' + t.name, query))
  return (
    <div className="setup-list">
      <p className="hint">{uiText('Helpers on this route can only use the tools you pick here. This never adds a tool the Bot does not have.')}</p>
      <input
        type="search"
        className="field"
        aria-label={uiText('Search tools')}
        placeholder={uiText('Search tools')}
        value={query}
        onChange={(e) => type(e.target.value)}
      />
      <Feedback {...data} />
      {rows.map((tool) => (
        <Check
          key={tool.name}
          label={tool.label}
          value={chosen.includes(tool.name)}
          change={(on) => {
            const next = on ? [...chosen, tool.name] : chosen.filter((name) => name !== tool.name)
            set(next.length ? next : undefined)
          }}
        />
      ))}
    </div>
  )
}
