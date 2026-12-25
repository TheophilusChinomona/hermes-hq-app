import { uiText } from '../../shared/localization'
import { useState } from 'react'
import { useHQ } from '../../store'
import type { Ops } from '../../shared/types'
import type { ToolLevel } from '../../../electron/mcpPolicies'
import { ChevronsUpDown } from 'lucide-react'
import { allOn, lastLevels, setAllLevels, setAllOn } from '../../shared/toolLevels'
import { anchor, Dialog, Menu, Row, Section, Select, Toggle, type MenuPoint } from '../ui'
import { useAction } from './Workspace'
import { AgentSearch } from './Config'
const names: Record<ToolLevel, string> = {
  always_allow: 'Always allow',
  auto_review: 'Auto-review',
  needs_approval: 'Needs approval',
  blocked: 'Blocked',
}
const options = Object.entries(names)
export function ToolPolicies({ name, profile }: { name: string; profile: string }) {
  const [open, show] = useState(false)
  const locked = useHQ((s) => s.host?.readOnly)
  if (locked) return null
  return (
    <>
      <button className="secondary" onClick={() => show(true)}>
        {uiText("Tool permissions")}
      </button>
      {open && <Editor name={name} profile={profile} close={() => show(false)} />}
    </>
  )
}
function Editor({ name, profile, close }: { name: string; profile: string; close: () => void }) {
  const [data, load] = useState<Ops['mcpPolicies'][1]>()
  const [draft, change] = useState<Record<string, ToolLevel>>({})
  // The level each tool had before it was switched off in this edit.
  const [last, remember] = useState<Record<string, ToolLevel>>({})
  const [picking, pick] = useState<MenuPoint>()
  const [review, confirm] = useState(false)
  const [query, type] = useState('')
  const [filter, select] = useState('')
  const [discard, ask] = useState(false)
  const action = useAction()
  const tools = data?.tools || []
  const edits = tools.filter((tool) => draft[tool.name] && draft[tool.name] !== tool.level)
  const shown = review
    ? edits
    : tools.filter(
        (t) =>
          (!filter || filter === (draft[t.name] || t.level)) &&
          (t.name + ' ' + t.description).toLowerCase().includes(query.toLowerCase()),
      )
  const put = (next: Record<string, ToolLevel>) => {
    remember(lastLevels(tools, draft, last))
    change(next)
  }
  const discover = () =>
    action.run(async () => {
      load(await window.hq.call('mcpPolicies', { profile, name, action: 'discover' }))
      change({})
      remember({})
      confirm(false)
    })
  const save = () =>
    action.run(async () => {
      if (!data) return
      const result = await window.hq.call('mcpPolicies', {
        profile,
        name,
        action: 'apply',
        names: tools.map((t) => t.name),
        revision: data.revision,
        updates: Object.fromEntries(edits.map((t) => [t.name, draft[t.name]])),
      })
      load({ ...result, tools: result.tools.map((t, i) => ({ ...t, description: tools[i].description })) })
      change({})
      remember({})
      confirm(false)
    }, 'Tool permissions verified. Start a new conversation to use the updated tool list.')
  const leave = () => {
    if (!action.busy) edits.length ? ask(true) : close()
  }
  return (
    <Dialog header label={uiText("Tool permissions")} onClose={leave}>
      <div className="dialog-body">
        <Section title={name + ' · @' + profile}>
          {action.feedback}
          <fieldset className="agent-form" disabled={action.busy}>
            {discard ? (
              <>
                <p>{uiText("Discard your unsaved tool permissions?")}</p>
                <button className="secondary" onClick={() => ask(false)}>
                  {uiText("Keep editing")}
                </button>
                <button className="primary" onClick={close}>
                  {uiText("Discard")}
                </button>
              </>
            ) : !data ? (
              <>
                <p>
                  Connect to {name} to list its tools? This can start a local command or contact the service
                  using the configured credentials.
                </p>
                <button className="primary" onClick={() => void discover()}>
                  Discover tools
                </button>
              </>
            ) : (
              <>
                {data.enforced ? (
                  <p>
                    {data.asks
                      ? 'Auto-review lets Hermes assess requests. Needs approval asks you each time. Blocked tools stay out of the Bot’s tool list.'
                      : 'Update Hermes before using approval modes. The current gateway refuses tools that require a prompt.'}
                  </p>
                ) : (
                  <p>
                    This server supports enabling or blocking tools. Additional approval modes require a
                    gateway that enforces them.
                  </p>
                )}
                {review ? (
                  <p>
                    {uiText("Apply")} {edits.length} {edits.length === 1 ? 'change' : 'changes'} to {name} across Hermes
                    clients?
                  </p>
                ) : (
                  <>
                    <AgentSearch label={uiText("Search tools")} value={query} change={type} />
                    <Row
                      right={
                        <Select
                          label={uiText("Filter permissions")}
                          value={filter}
                          options={[['', uiText("All tools")], ...options]}
                          change={select}
                        />
                      }
                    >
                      Permission
                    </Row>
                  </>
                )}
                {!review && !query && !filter && tools.length > 0 && (
                  <Row
                    detail={uiText("Turn every tool on or off")}
                    right={
                      <span className="tool-all">
                        {data.asks && (
                          <button className="secondary" aria-haspopup="menu" aria-expanded={!!picking} aria-label={uiText("Set permission for all tools")}
                            onClick={(e) => pick(picking ? undefined : anchor(e))}>
                            {uiText("Set All")} <ChevronsUpDown size={13} />
                          </button>
                        )}
                        <Toggle label={uiText("All Tools")} on={allOn(tools, draft)}
                          change={(on) => put(setAllOn(tools, draft, last, on, data.asks))} />
                      </span>
                    }
                  >
                    {uiText("All Tools")}
                  </Row>
                )}
                {picking && data.asks && (
                  <Menu at={picking} close={() => pick(undefined)} items={options.map(([level, label]) => ({
                    label: uiText(label),
                    action: () => put(setAllLevels(tools, draft, level as ToolLevel)),
                  }))} />
                )}
                {!shown.length && <p>{tools.length ? uiText("No matching tools.") : 'No tools were reported.'}</p>}
                {shown.map((tool) => {
                  const value = draft[tool.name] || tool.level
                  return (
                    <div key={tool.name}>
                      <Row detail={review ? names[tool.level] + ' → ' + names[value] : tool.description}>
                        {tool.name}
                      </Row>
                      {!review &&
                        (data.asks ? (
                          <Select
                            label={'Permission for ' + tool.name}
                            options={options}
                            value={value}
                            change={(level) => put({ ...draft, [tool.name]: level as ToolLevel })}
                          />
                        ) : (
                          <Row
                            right={
                              <Toggle
                                label={'Enable ' + tool.name}
                                on={value !== 'blocked'}
                                disabled={tool.stored !== 'always_allow' && value === 'blocked'}
                                change={(on) =>
                                  put({ ...draft, [tool.name]: on ? tool.stored : 'blocked' })
                                }
                              />
                            }
                          >
                            {value === 'blocked' ? uiText("Blocked") : uiText("Enabled")}
                          </Row>
                        ))}
                    </div>
                  )
                })}
                {review ? (
                  <>
                    <button className="primary" onClick={() => void save()}>
                      Save permissions
                    </button>
                    <button className="secondary" onClick={() => confirm(false)}>
                      {uiText("Back")}
                    </button>
                  </>
                ) : (
                  <button className="primary" disabled={!edits.length} onClick={() => confirm(true)}>
                    Review permissions ({edits.length})
                  </button>
                )}
                {action.error && (
                  <button className="secondary" onClick={() => void discover()}>
                    Discard edits and reload
                  </button>
                )}
              </>
            )}
          </fieldset>
        </Section>
      </div>
    </Dialog>
  )
}
