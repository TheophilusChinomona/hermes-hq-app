import { uiText } from '../shared/localization'
import {NousAccounts} from './NousAccounts'
import {SkillProtection} from './agent/ServiceSettings'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react'
import type {
  ConnectorCatalogRow,
  ConnectorRow,
} from '../../vendor/hermes/gateway-contract.generated'
import type { Bot } from '../shared/types'
import { errorText } from '../shared/identity'
import { get, modal, setDraft, settings, startDraft, toast, useHQ } from '../store'
import { Brand } from './Brand'
import { Button, Dialog, Feedback, Row, Section, Select, Spinner, Toggle, useResource } from './ui'

type Item = ConnectorCatalogRow & { account?: ConnectorRow; skill?: boolean; enabled?: boolean }
function issue(item: Item) {
  const account = item.account
  if (!account || account.enabled === false) return
  switch (account.connection_status) {
    case 'expired':
      return 'Access expired'
    case 'revoked':
      return 'Access revoked'
    case 'inactive':
      return 'Account inactive'
    case 'failed':
      return 'Connection failed'
  }
}
function connected(item: Item) {
  return (
    item.account?.connected &&
    item.account.enabled !== false &&
    !issue(item) &&
    item.account.connection_status !== 'pending'
  )
}
function status(item: Item) {
  if (!item.account) return 'No account linked'
  if (item.account.enabled === false) return 'Off for this account'
  if (item.account.connection_status === 'pending') return 'Waiting for sign-in'
  return issue(item) || (connected(item) ? 'Connected' : 'No account linked')
}
const owner = { type: 'account' } as const
function SkillContent({id,name}:{id:string;name:string}){
 const [open,show]=useState(false)
 const data=useResource(async()=>open?window.hq.call('skillContent',{profile:id,name}):undefined,[id,name,open])
 return <>
  <Row action={()=>show(!open)}>{open?uiText("Hide skill instructions"):uiText("Review skill instructions")}</Row>
  {open&&<><SkillProtection profile={id} name={name}/><Feedback {...data}/><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',userSelect:'text'}}>{data.value}</p></>}
 </>
}
function Tools({ id, slug }: { id: string; slug: string }) {
  const [tick,refresh]=useState(0)
  const tools = useResource(() => window.hq.rpc(id, 'connectors.tools', { slug,...(tick?{refresh:true}:{}) }), [id, slug,tick])
  return (
    <>
      <Feedback {...tools} />
      {tools.value && (
        <Section title={'Available tools · ' + tools.value.tools.length}
          action={<Button label={uiText("Refresh available tools")} plain icon={RefreshCw} onClick={()=>refresh(v=>v+1)}/>}>
          <Row detail={[tools.value.toolkit_version,tools.value.source].filter(Boolean).join(' · ')}>{tools.value.stale?uiText("Tool list may be out of date"):uiText("Tool catalog")}</Row>
          {tools.value.tools.map((tool) => (
            <Row key={tool.slug} detail={[tool.facet,tool.deprecated&&'Deprecated',tool.description].filter(Boolean).join(' · ')}>
              {tool.name}
            </Row>
          ))}
        </Section>
      )}
    </>
  )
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
export function Apps({ bot, skills = false, connectorsOnly = false }: {
  bot: Bot
  skills?: boolean
  connectorsOnly?: boolean
}) {
  const id = bot.id
  const title = connectorsOnly ? 'Built-in Connectors' : 'Connect apps'
  const searchLabel = connectorsOnly ? 'Search connectors' : 'Search across apps and skills'
  const locked = useHQ((s)=>s.host?.readOnly)
  const listRef = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLDivElement>(null)
  const previous = useRef<{ slug: string; top: number } | undefined>(undefined)
  const catalog = useResource(() => window.hq.rpc(id, 'connectors.catalog', {}), [id])
  const accounts = useResource(() => window.hq.rpc(id, 'connectors.list', { owner }), [id])
  const installed = useResource(
    async () => connectorsOnly ? undefined : window.hq.rpc(id, 'profiles.describe', { name: id }),
    [id, connectorsOnly],
    true,
  )
  const [query, type] = useState('')
  const [category, pick] = useState(skills ? 'Skills' : 'All')
  const [chosen, view] = useState<string>()
  const [pending, wait] = useState<string>()
  const [operation, track] = useState<{ slug: string; host: string; ticket: string; opened?: boolean }>()
  const [error, fail] = useState('')
  const [showTools, tools] = useState(false)
  const list = useMemo(() => {
    const map = new Map(accounts.value?.connectors?.map((a) => [a.connector, a]))
    const apps = (catalog.value?.connectors || []).map((row): Item => ({
      ...row,
      account: map.get(row.slug),
    }))
    const capabilities = installed.value?.name === id ? installed.value.skills : undefined
    const skills = (capabilities || []).map((s): Item => ({
      name: s.name,
      slug: 'skill:' + s.name,
      category: 'Skills',
      description: 'Installed Hermes skill',
      skill: true,
      enabled: s.enabled !== false,
    }))
    return [...apps, ...skills]
  }, [catalog.value, accounts.value, installed.value, id])
  const selected = list.find((x) => x.slug === chosen)
  useLayoutEffect(() => {
    if (selected) backRef.current?.querySelector('button')?.focus()
    else if (previous.current && listRef.current) {
      const { slug, top } = previous.current
      listRef.current.scrollTop = top
      listRef.current.querySelector<HTMLButtonElement>('[data-app="' + CSS.escape(slug) + '"]')?.focus()
      previous.current = undefined
    }
  }, [selected?.slug])
  const count = list.filter(connected).length
  const attention = list.filter(issue).length
  const filters = [
    'All',
    ...(attention || category === 'Needs attention' ? ['Needs attention'] : []),
    'Connected',
    ...(connectorsOnly ? [] : ['Skills']),
  ]
  const categories = [...new Set(list.filter((x) => !x.skill && x.category).map((x) => x.category))].sort()
  const visible = list.filter((row) => {
    if (category === 'Connected' && !connected(row)) return false
    if (category === 'Needs attention' && !issue(row)) return false
    if (!['All', 'Connected', 'Needs attention'].includes(category) && row.category !== category) return false
    return [row.name, row.description, row.slug, row.category]
      .join(' ')
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase().trim())
  })
  const bySection = new Map<string, Item[]>()
  for (const item of visible) {
    const name =
      category === 'All' && issue(item)
        ? 'Needs attention'
        : category === 'All' && connected(item)
          ? 'Connected'
          : item.category || 'Other'
    bySection.set(name, [...(bySection.get(name) || []), item])
  }
  const priority = (name: string) =>
    name === 'Needs attention' ? 0 : name === 'Connected' ? 1 : name === 'Skills' ? 3 : 2
  const sections = [...bySection].sort(([a], [b]) => priority(a) - priority(b) || a.localeCompare(b))
  const refresh = () => {
    catalog.reload()
    accounts.reload()
    installed.reload()
  }
  const reloadAccounts = accounts.reload
  useEffect(() => {
    let closed = false, checking = false
    async function check() {
      if (!operation || checking || closed) return
      checking = true
      try {
        const result = await window.hq.call('nous', { action: 'check', passive: true, profile: id, slug: operation.slug, ticket: operation.ticket })
        if (closed || result.flow) return
        track(undefined)
        reloadAccounts()
        toast(uiText("Connected"))
      } catch (e) {
        if (!closed) { track(undefined); fail(errorText(e)) }
      } finally { checking = false }
    }
    const off = window.hq.listen(event => {
      if (event.kind !== 'serviceChanged' || event.service !== 'connection.update' || event.profile !== id) return
      if (operation?.opened) void check()
      else reloadAccounts()
    })
    const timer = operation?.opened ? window.setInterval(() => void check(), 5000) : undefined
    return () => { closed = true; clearInterval(timer); off() }
  }, [id, operation, reloadAccounts])
  async function connect(item: Item) {
    if (pending || operation) return
    wait(item.slug)
    fail('')
    const host = get().host
    try {
      const result = await window.hq.call('nous', { action: 'begin', profile: id, slug: item.slug,
        reconnect: !!item.account?.connected || !!issue(item) })
      if (get().host?.pluginAccountScope !== host?.pluginAccountScope) return
      if (result.flow) track({ slug: item.slug, ...result.flow })
      else accounts.reload()
    } catch (e) { fail(errorText(e)) }
    finally { wait(undefined) }
  }
  async function openSignIn(privateSession: boolean) {
    if (!operation || pending || locked) return
    wait(operation.slug)
    try {
      await window.hq.call('nous', { action: 'open', profile: id, slug: operation.slug, host: operation.host,
        ticket: operation.ticket, privateSession })
      track({ ...operation, opened: true })
    } catch (e) { fail(errorText(e)) }
    finally { wait(undefined) }
  }
  async function toggleSkill(item: Item) {
    wait(item.slug)
    fail('')
    try {
      await changeCapability(id, 'skill', item.name, !item.enabled)
      installed.reload()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(undefined)
    }
  }
  const choose = (item?: Item) => {
    if (item) previous.current = { slug: item.slug, top: listRef.current?.scrollTop || 0 }
    view(item?.slug)
    tools(false)
    fail('')
  }
  const skillStatus = (item: Item) =>
    (item.enabled ? 'Enabled' : 'Disabled') + ' for ' + bot.name + ' (@' + id + ')'
  const action = (item: Item) => {
    if (item.skill)
      return (
        <Toggle
          on={!!item.enabled}
          label={'Enable ' + item.name + ' for ' + bot.name}
          disabled={!!pending || installed.loading}
          change={() => void toggleSkill(item)}
        />
      )
    if (pending === item.slug || operation?.slug === item.slug) return <Spinner />
    if (item.account?.enabled === false || item.account?.connection_status === 'pending')
      return <span className="app-state">{item.account.enabled ? uiText("Pending") : uiText("Off")}</span>
    if (connected(item))
      return (
        <button
          className="connected"
          aria-label={'Manage ' + item.name + ' connected account'}
          onClick={() => choose(item)}
        >
          <Check size={15} /> {uiText("Manage")}
        </button>
      )
    return (
      <button
        className="pill small connect-btn"
        disabled={!!locked || !!pending || !!operation || !accounts.value?.available}
        aria-label={(issue(item) ? 'Reconnect ' : 'Connect ') + item.name}
        onClick={() => void connect(item)}
      >
        {issue(item) ? uiText("Reconnect") : uiText("Connect")}
      </button>
    )
  }
  return (
    <Dialog label={title} className="apps-dialog">
      <div className="apps-header" ref={backRef}>
        {selected && <Button plain icon={ArrowLeft} label={uiText("Back to apps")} onClick={() => choose()} />}
        {!selected && connectorsOnly && (
          <Button plain icon={ArrowLeft} label={uiText("Back to Connect Apps")} onClick={() => modal('connect-apps', id)} />
        )}
        <div className="apps-title">
          <h2 className="ellipsis">{selected?.name || title}</h2>
          <small className="ellipsis">
            {bot.name} (@{id})
          </small>
        </div>
        <span className="muted">{accounts.value?.available && count + ' connected'}</span>
        <Button plain icon={RefreshCw} data-page-refresh label={uiText("Refresh connections")} size={16} onClick={refresh} />
      </div>
      {operation && (
        <div className="agent-actions left">
          {operation.opened && <Spinner />}
          Sign in to {operation.slug} for @{id} at {operation.host}
          <button className="primary" disabled={!!pending || locked} onClick={() => void openSignIn(false)}>{uiText("Open browser")}</button>
          <button className="secondary" disabled={!!pending || locked} onClick={() => void openSignIn(true)}>{uiText("Private window")}</button>
          <button className="link" disabled={!!pending} onClick={() => {
            void window.hq.call('nous', { profile: id, slug: operation.slug, action: 'stop', ticket: operation.ticket }).catch(toast)
            track(undefined)
            accounts.reload()
          }}>{uiText("Dismiss")}</button>
        </div>
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {selected ? (
        <div className="app-detail dialog-body">
          <div className="app-hero">
            <Brand slug={selected.slug} skill={selected.skill} />
            <h2>{selected.name}</h2>
            <p>{selected.description}</p>
            {selected.skill ? null : connected(selected) ? (
              <span className="connected-text">
                <Check size={15} />
                {uiText("Connected")}
              </span>
            ) : (
              action(selected)
            )}
          </div>
          {selected.skill ? (
            <Section title={uiText("Skill")}>
              <SkillContent key={selected.slug} id={id} name={selected.name}/>
              <Row right={action(selected)} detail={skillStatus(selected)}>
                {uiText("Use this skill")}
              </Row>
              {selected.enabled && pending !== selected.slug && !installed.loading && (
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
          ) : (
            <>
              <Section title={uiText("Account")}>
                <Row
                  detail={[status(selected), selected.account?.status_reason].filter(Boolean).join(' · ')}
                  right={
                    connected(selected) ? (
                      <button
                        className="secondary"
                        disabled={!!locked || !!pending || !!operation || !accounts.value?.available}
                        onClick={() => void connect(selected)}
                      >
                        {uiText("Reconnect")}
                      </button>
                    ) : null
                  }
                >
                  {selected.name}
                </Row>
                <Row action={() => tools(!showTools)}>{showTools ? uiText("Hide tools") : uiText("View tools")}</Row>
                <Row
                  icon={ShieldCheck}
                  detail={bot.name}
                  action={() => settings('Tools & permissions', bot.id)}
                >
                  {uiText("Bot permissions")}
                </Row>
              </Section>
              <Section>
                <NousAccounts key={selected.slug} profile={id} name={selected.name} slug={selected.slug} changed={accounts.reload}/>
              </Section>
              {showTools && <Tools id={id} slug={selected.slug} />}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="apps-controls">
            <div className="apps-search">
              <label className="search-field">
                <Search size={18} />
                <input
                  data-focus
                  aria-label={searchLabel}
                  type="search"
                  value={query}
                  onChange={(e) => type(e.target.value)}
                  placeholder={searchLabel}
                />
                {query && <Button icon={X} label={uiText("Clear search")} plain onClick={() => type('')} />}
              </label>
              {categories.length > 0 && (
                <Select
                  label={uiText("App category")}
                  value={filters.includes(category) ? 'All' : category}
                  options={[['All', uiText("Categories")], ...categories]}
                  change={pick}
                />
              )}
            </div>
            <div className="filters">
              {filters.map((name) => (
                <button
                  key={name}
                  className="pill small"
                  aria-pressed={category === name}
                  onClick={() => pick(name)}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="app-list" key={category} ref={listRef}>
            {category !== 'Skills' && (
              <>
                <Feedback {...catalog} />
                {(accounts.error || (accounts.loading && !catalog.loading)) && <Feedback {...accounts} />}
                {accounts.value?.available === false && (
                  <p className="hint">{uiText("Connectors need to be set up in Hermes before linking accounts.")}</p>
                )}
              </>
            )}
            {['Skills', 'All'].includes(category) && <Feedback {...installed} />}
            {!visible.length &&
              !catalog.loading &&
              !installed.loading &&
              !accounts.loading &&
              (category === 'Skills' ? !installed.error : !catalog.error && !accounts.error) && (
                <div className="search-empty">
                  {query.trim()
                    ? 'No matches in ' + category
                    : category === 'Connected'
                      ? uiText("No connected apps")
                      : category === 'Needs attention'
                        ? uiText("No connections need attention")
                        : connectorsOnly ? 'No matching connectors' : uiText("No matching apps or skills")}
                  <button
                    className="link"
                    onClick={() => {
                      type('')
                      pick('All')
                    }}
                  >
                    {connectorsOnly ? 'Show all connectors' : uiText("Show all apps and skills")}
                  </button>
                </div>
              )}
            {sections.map(([name, items]) => (
              <section
                key={name}
                className={['Connected', 'Needs attention'].includes(name) ? 'app-accounts' : undefined}
              >
                <h3>{name}</h3>
                <div className="app-grid">
                  {items.map((item) => (
                    <div className="app-cell" key={item.slug}>
                      <button data-app={item.slug} className="app-name" onClick={() => choose(item)}>
                        <Brand slug={item.slug} skill={item.skill} />
                        <span>
                          <strong className="ellipsis">{item.name}</strong>
                          <small className={issue(item) ? 'app-issue' : undefined}>
                            {item.skill ? skillStatus(item) : issue(item) || item.description}
                          </small>
                        </span>
                      </button>
                      {action(item)}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </Dialog>
  )
}
