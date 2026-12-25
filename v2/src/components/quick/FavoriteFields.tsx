import { computerWords } from '../../computerText'
import { folderName } from '../../shared/folderPath'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useState } from 'react'
import { errorText } from '../../shared/identity'
import { projectKey } from '../../shared/projectChats'
import type { QuickAction } from '../../shared/quickActions'
import { isRemote } from '../../shared/availability'
import { get, useHQ } from '../../store'
import { Feedback, useResource } from '../ui'
import { delivery, favoriteProject } from './targets'

export type FormProps = { a: QuickAction; set: (changes: Partial<QuickAction>) => void }

type Picker = {
  label: string
  value?: string
  items: [string, string][]
  change: (value: string) => void
  empty?: string
  disabled?: boolean
}
export function Choices({ label, value, items, change, empty = 'Choose…', disabled }: Picker) {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        value={value || ''}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
      >
        <option value="">{empty}</option>
        {value && !items.some(([k]) => value === k) && <option value={value}>Unavailable · {value}</option>}
        {items.map(([k, title]) => (
          <option key={k} value={k}>
            {title}
          </option>
        ))}
      </select>
    </label>
  )
}

export function ProjectChoice({ a, set }: FormProps) {
  const profile = a.bot!
  const req = useResource(() => window.hq.rpc(profile, 'projects.list', {}), [profile])
  const active = (req.value?.projects || []).filter((p) => !p.archived)
  let current = '',
    problem = ''
  if (req.value && (a.project || a.projectId)) {
    try {
      current = favoriteProject(a, req.value.projects)?.id || ''
    } catch (e) {
      problem = errorText(e)
    }
  }
  return (
    <>
      <Choices
        label={uiText("Project")}
        disabled={req.loading}
        empty={uiText("No project")}
        value={problem ? 'Unavailable' : current}
        items={active.map((p) => [p.id, p.name + (p.primary_path ? ' · ' + p.primary_path : '')])}
        change={(id) => {
          const row = active.find((p) => p.id === id)
          set({ project: row && projectKey(row, profile), projectName: row?.name, projectId: row?.id })
        }}
      />
      {problem && (
        <p className="error" role="alert">
          {errorWords(problem)}
        </p>
      )}
      {req.error && <Feedback {...req} />}
    </>
  )
}

export function MessageOptions({ a, set }: FormProps) {
  const prompts = useHQ((s) => s.prefs.snippets)
  const linked = a.promptId && prompts.find((p) => p.id.toLowerCase() === a.promptId?.toLowerCase())
  return (
    <>
      {a.kind === 'prompt' && (
        <>
          <Choices
            label={uiText("Saved prompt")}
            empty="Use custom text"
            items={prompts.map((p) => [p.id, p.title || p.text.split('\n')[0].slice(0, 68)])}
            value={linked ? linked.id : a.promptId}
            change={(id) =>
              set({
                promptId: id || undefined,
                message: prompts.find((p) => p.id === id)?.text ?? (linked ? linked.text : a.message),
              })
            }
          />
          {a.promptId && !linked && (
            <p role="alert">{uiText("This prompt is unavailable. Choose a new prompt or use custom text.")}</p>
          )}
          <label>
            {uiText("Message")}
            <textarea
              rows={3}
              value={linked ? linked.text : a.message || ''}
              readOnly={!!a.promptId}
              onChange={(e) => set({ message: e.target.value })}
            />
          </label>
        </>
      )}
      <p>{uiText("Use")} {'{{topic}}'} for a field you fill in during review.</p>
      <label>
        {uiText("Delivery")}
        <select
          aria-label={uiText("Delivery")}
          value={delivery(a)}
          onChange={(e) => set({ draftOnly: e.target.value === 'draft', flag: e.target.value === 'open' })}
        >
          <option value="draft">{uiText("Open draft only")}</option>
          <option value="stay">{uiText("Send and stay in Favorites")}</option>
          <option value="open">{uiText("Send and open chat")}</option>
        </select>
      </label>
    </>
  )
}

export function FolderChoice({ a, set }: FormProps) {
  const host = useHQ((s) => s.host)
  const remote = isRemote(host)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [forgotten, forget] = useState(false)
  async function select(action: 'choose' | 'forget') {
    if (busy || !a.bot) return
    wait(true)
    fail('')
    try {
      const folder = await window.hq.call('folderOpen', {
        profile: a.bot,
        startAt: a.folderPath,
        favorite: { id: a.id, action },
      })
      if (action === 'forget') {
        forget(true)
        return
      }
      if (!folder) return
      await window.hq.call('folderClose', { grant: folder.grant })
      if (folder.profile !== a.bot || folder.remote || host?.gatewayId !== get().host?.gatewayId)
        throw Error('Choose the folder again for this Bot.')
      forget(false)
      set({ folderPath: folder.root, folderName: folderName(folder.root) })
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <label>
        Folder on {host?.gatewayName || computerWords('this Mac')}
        <input
          value={a.folderPath || ''}
          readOnly={!remote}
          placeholder={remote ? '/path/to/folder' : 'Choose a folder'}
          onChange={(e) => {
            const path = e.target.value
            set({ folderPath: path, folderName: path.split(/[\\/]/).filter(Boolean).pop() })
          }}
        />
      </label>
      <p>{uiText("Favorites syncs the path. Access stays in this window until you close it or forget access.")}</p>
      <div className="qa-buttons">
        {!remote && (
          <button className="secondary" disabled={busy || !a.bot} onClick={() => void select('choose')}>
            Choose folder
          </button>
        )}
        {a.folderPath && (
          <button
            className="secondary"
            disabled={busy || !a.bot || forgotten}
            onClick={() => void select('forget')}
          >
            Forget folder access
          </button>
        )}
      </div>
      {forgotten && <p role="status">{uiText("HQ will ask again the next time you open this folder.")}</p>}
      {error && (
        <p className="error" role="alert">
          {errorWords(error)}
        </p>
      )}
    </>
  )
}
