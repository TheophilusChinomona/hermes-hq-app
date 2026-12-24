import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, RefreshCw, Search, X } from 'lucide-react'
import { uiText } from '../shared/localization'
import type { Bot } from '../shared/types'
import { errorText } from '../shared/identity'
import { get, modal, setDraft, startDraft } from '../store'
import { SkillProtection } from './agent/ServiceSettings'
import { Brand } from './Brand'
import { useWithdrawnSkills, WithdrawnSkillSection } from './SkillReview'
import { Button, Dialog, Feedback, Row, Section, Toggle, useResource } from './ui'

function SkillContent({id,name}:{id:string;name:string}){
 const [open,show]=useState(false)
 const data=useResource(async()=>open?window.hq.call('skillContent',{profile:id,name}):undefined,[id,name,open])
 return <>
  <Row action={()=>show(!open)}>{open?uiText("Hide skill instructions"):uiText("Review skill instructions")}</Row>
  {open&&<><SkillProtection profile={id} name={name}/><Feedback {...data}/><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',userSelect:'text'}}>{data.value}</p></>}
 </>
}
export async function changeCapability(
  id: string,
  kind: 'skill' | 'toolset' | 'server',
  name: string,
  enabled: boolean,
) {
  const data = await window.hq.rpc(id, 'profiles.describe', { name: id })
  const entries = kind === 'skill' ? data.skills : kind === 'server' ? data.mcp_servers : data.toolsets
  if (!entries?.some((x) => x.name === name)) throw new Error('This capability is no longer installed.')
  const list = entries
    .filter((x) => (x.name === name ? enabled : x.enabled !== false) !== (kind === 'skill'))
    .map((x) => x.name)
  const changes =
    kind === 'skill'
      ? { disabled_skills: list }
      : kind === 'server'
        ? { enabled_mcp_servers: list }
        : { enabled_toolsets: list }
  const result = await window.hq.call('configure', { profile: id, changes })
  if (
    !result.ok ||
    !result.applied[kind === 'skill' ? 'skills' : kind === 'server' ? 'mcp_servers' : 'toolsets']
  )
    throw new Error('Hermes could not update this setting. Refresh and try again.')
}
/** The skills installed for one Bot. Apps with accounts live in Connect Apps. */
export function Skills({ bot }: { bot: Bot }) {
  const id = bot.id
  const listRef = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLDivElement>(null)
  const previous = useRef<{ name: string; top: number } | undefined>(undefined)
  // The first read may come from the short cache. A refresh or an uninstall needs the gateway's own answer.
  const fresh = useRef(false)
  const installed = useResource(() => {
    const refresh = fresh.current
    fresh.current = false
    return window.hq.rpc(id, 'profiles.describe', refresh ? { name: id, refresh } : { name: id })
  }, [id], true)
  const withdrawn = useWithdrawnSkills(id)
  const reload = () => { fresh.current = true; installed.reload(); withdrawn.reload() }
  const [query, type] = useState('')
  const [chosen, view] = useState<string>()
  const [pending, wait] = useState<string>()
  const [error, fail] = useState('')
  const list = (installed.value?.name === id ? installed.value.skills : undefined) ?? []
  const selected = list.find((skill) => skill.name === chosen)
  const revoked = selected && withdrawn.find(selected.name)
  useLayoutEffect(() => {
    if (selected) backRef.current?.querySelector('button')?.focus()
    else if (previous.current && listRef.current) {
      const { name, top } = previous.current
      listRef.current.scrollTop = top
      listRef.current.querySelector<HTMLButtonElement>('[data-app="' + CSS.escape(name) + '"]')?.focus()
      previous.current = undefined
    }
  }, [selected?.name])
  const visible = list.filter((skill) => skill.name.toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()))
  async function toggle(name: string, on: boolean) {
    wait(name)
    fail('')
    try {
      await changeCapability(id, 'skill', name, on)
      installed.reload()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(undefined)
    }
  }
  const choose = (name?: string) => {
    if (name) previous.current = { name, top: listRef.current?.scrollTop || 0 }
    view(name)
    fail('')
  }
  const status = (skill: (typeof list)[number]) =>
    withdrawn.find(skill.name) ? uiText('Hermes no longer allows this skill.') :
    (skill.enabled !== false ? 'Enabled' : 'Disabled') + ' for ' + bot.name + ' (@' + id + ')'
  const action = (skill: (typeof list)[number]) => withdrawn.find(skill.name) ? (
    <span className="revoked-badge">{uiText('Revoked')}</span>
  ) : (
    <Toggle
      on={skill.enabled !== false}
      label={'Enable ' + skill.name + ' for ' + bot.name}
      disabled={!!pending || installed.loading}
      change={(on) => void toggle(skill.name, on)}
    />
  )
  return (
    <Dialog label={uiText("Skills")} className="apps-dialog">
      <div className="apps-header" ref={backRef}>
        {selected && <Button plain icon={ArrowLeft} label={uiText("Back to skills")} onClick={() => choose()} />}
        <div className="apps-title">
          <h2 className="ellipsis">{selected?.name || uiText("Skills")}</h2>
          <small className="ellipsis">
            {bot.name} (@{id})
          </small>
        </div>
        <Button plain icon={RefreshCw} data-page-refresh label={uiText("Refresh skills")} size={16} onClick={reload} />
      </div>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {selected ? (
        <div className="app-detail dialog-body">
          <div className="app-hero">
            <Brand slug={'skill:' + selected.name} skill />
            <h2>{selected.name}</h2>
          </div>
          {revoked && <WithdrawnSkillSection key={'revoked:' + selected.name} profile={id} skill={revoked}
            removed={() => { choose(); reload() }} />}
          <Section title={uiText("Skill")}>
            <SkillContent key={selected.name} id={id} name={selected.name}/>
            {!revoked && <Row right={action(selected)} detail={status(selected)}>
              {uiText("Use this skill")}
            </Row>}
            {!revoked && selected.enabled !== false && pending !== selected.name && !installed.loading && (
              <Row
                action={() => {
                  const { active, manage, workspace, key, threads } = get()
                  const text = 'Use the ' + selected.name + ' skill to '
                  if (bot.id !== active || workspace || manage) return startDraft(bot.id, text)
                  modal()
                  setDraft([threads[key]?.draft, text].filter(Boolean).join('\n'))
                }}
              >
                {uiText("Start a message")}
              </Row>
            )}
          </Section>
        </div>
      ) : (
        <>
          <div className="apps-controls">
            <div className="apps-search">
              <label className="search-field">
                <Search size={18} />
                <input
                  data-focus
                  aria-label={uiText("Search skills")}
                  type="search"
                  value={query}
                  onChange={(e) => type(e.target.value)}
                  placeholder={uiText("Search skills")}
                />
                {query && <Button icon={X} label={uiText("Clear search")} plain onClick={() => type('')} />}
              </label>
            </div>
          </div>
          <div className="app-list" ref={listRef}>
            <Feedback {...installed} />
            {!visible.length && !installed.loading && !installed.error && (
              <div className="search-empty">
                {query.trim() ? uiText("No matching skills") : uiText("No skills installed")}
                {query.trim() && <button className="link" onClick={() => type('')}>{uiText("Clear search")}</button>}
              </div>
            )}
            <div className="app-grid">
              {visible.map((skill) => (
                <div className="app-cell" key={skill.name}>
                  <button data-app={skill.name} className="app-name" onClick={() => choose(skill.name)}>
                    <Brand slug={'skill:' + skill.name} skill />
                    <span>
                      <strong className="ellipsis">{skill.name}</strong>
                      <small>{status(skill)}</small>
                    </span>
                  </button>
                  {action(skill)}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </Dialog>
  )
}
