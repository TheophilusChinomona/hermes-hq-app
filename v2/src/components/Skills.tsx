import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, RefreshCw, Search, X } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import type { Bot } from '../shared/types'
import { errorText } from '../shared/identity'
import { get, modal, setDraft, startDraft, useHQ } from '../store'
import { fill } from '../shared/modelFallback'
import { displayName } from '../shared/displayName'
import { shownSkills, skillCaption, unusedSkills } from '../shared/skillList'
import { SkillProtection } from './agent/ServiceSettings'
import { Brand } from './Brand'
import { SkillUpdates, UninstallSkill, useSkillUpdates } from './SkillHub'
import { useWithdrawnSkills, WithdrawnSkillSection } from './SkillReview'
import { Button, Dialog, Feedback, Row, Section, Toggle, useResource } from './ui'

function SkillContent({ id, name }: { id: string; name: string }) {
  const [open, show] = useState(false)
  const data = useResource(
    async () => (open ? window.hq.call('skillContent', { profile: id, name }) : undefined),
    [id, name, open],
  )
  return (
    <>
      <Row action={() => show(!open)}>
        {open ? uiText('Hide skill instructions') : uiText('Review skill instructions')}
      </Row>
      {open && (
        <>
          <SkillProtection profile={id} name={name} />
          <Feedback {...data} />
          <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{data.value}</p>
        </>
      )}
    </>
  )
}
export function changeCapability(
  id: string,
  kind: 'skill' | 'toolset' | 'server',
  name: string,
  enabled: boolean,
) {
  return changeCapabilities(id, kind, [name], enabled)
}
/** Hermes takes the whole list, so many switches are one confirmed save. */
export async function changeCapabilities(
  id: string,
  kind: 'skill' | 'toolset' | 'server',
  names: string[],
  enabled: boolean,
) {
  const data = await window.hq.rpc(id, 'profiles.describe', { name: id })
  const entries = kind === 'skill' ? data.skills : kind === 'server' ? data.mcp_servers : data.toolsets
  if (!entries?.some((x) => names.includes(x.name)))
    throw new Error('This capability is no longer installed.')
  const list = entries
    .filter((x) => (names.includes(x.name) ? enabled : x.enabled !== false) !== (kind === 'skill'))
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
  // The first read may be a few seconds old. A reload follows a change, so it asks Hermes again.
  const read = useRef(false)
  const installed = useResource(
    () => {
      const refresh = read.current
      read.current = true
      return window.hq.rpc(id, 'profiles.describe', { name: id, ...(refresh ? { refresh } : {}) })
    },
    [id],
    true,
  )
  // Categories, use counts and descriptions. The list still works by name when Hermes can't send them.
  const about = useResource(() => window.hq.call('skillList', { profile: id }), [id, installed.value], true)
  const details = useMemo(() => new Map(about.value?.map((skill) => [skill.name, skill])), [about.value])
  const readOnly = useHQ((s) => s.host?.readOnly)
  const [turnOff, ask] = useState(false)
  const [notice, inform] = useState('')
  const withdrawn = useWithdrawnSkills(id)
  const reload = () => {
    installed.reload()
    withdrawn.reload()
  }
  const updates = useSkillUpdates(id, reload)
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
  const visible = shownSkills(list, details, query)
  const unused = unusedSkills(list, details)
  const counted = [...details.values()].some((skill) => skill.usage !== undefined)
  async function disableUnused() {
    wait('*')
    fail('')
    inform('')
    try {
      await changeCapabilities(
        id,
        'skill',
        unused.map((skill) => skill.name),
        false,
      )
      inform(
        fill(
          unused.length === 1 ? 'Updated %@ item for new chats.' : 'Updated %@ items for new chats.',
          String(unused.length),
        ),
      )
      installed.reload()
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(undefined)
      ask(false)
    }
  }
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
    withdrawn.find(skill.name)
      ? uiText('Hermes no longer allows this skill.')
      : (skill.enabled !== false ? 'Enabled' : 'Disabled') + ' for ' + bot.name + ' (@' + id + ')'
  const action = (skill: (typeof list)[number]) =>
    withdrawn.find(skill.name) ? (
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
    <Dialog label={uiText('Skills')} className="apps-dialog">
      <div className="apps-header" ref={backRef}>
        {selected && (
          <Button plain icon={ArrowLeft} label={uiText('Back to skills')} onClick={() => choose()} />
        )}
        <div className="apps-title">
          <h2 className="ellipsis">{selected ? displayName(selected.name) : uiText('Skills')}</h2>
          <small className="ellipsis">
            {bot.name} (@{id})
          </small>
        </div>
        <Button
          plain
          icon={RefreshCw}
          data-page-refresh
          label={uiText('Refresh skills')}
          size={16}
          onClick={reload}
        />
      </div>
      {error && (
        <div role="alert" className="error">
          {errorWords(error)}
        </div>
      )}
      {selected ? (
        <div className="app-detail dialog-body">
          <div className="app-hero">
            <Brand slug={'skill:' + selected.name} skill />
            <h2>{displayName(selected.name)}</h2>
          </div>
          {revoked && (
            <WithdrawnSkillSection
              key={'revoked:' + selected.name}
              profile={id}
              skill={revoked}
              removed={() => {
                choose()
                reload()
              }}
            />
          )}
          <Section title={uiText('Skill')}>
            <SkillContent key={selected.name} id={id} name={selected.name} />
            {!revoked && (
              <Row right={action(selected)} detail={status(selected)}>
                {uiText('Use this skill')}
              </Row>
            )}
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
                {uiText('Start a message')}
              </Row>
            )}
          </Section>
          {!revoked?.hub && (
            <UninstallSkill
              key={'uninstall:' + selected.name}
              profile={id}
              name={selected.name}
              removed={() => choose()}
              changed={reload}
            />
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
                  aria-label={uiText('Search skills')}
                  type="search"
                  value={query}
                  onChange={(e) => type(e.target.value)}
                  placeholder={uiText('Search skills')}
                />
                {query && <Button icon={X} label={uiText('Clear search')} plain onClick={() => type('')} />}
              </label>
              {counted && !readOnly && (
                <button
                  className="secondary"
                  disabled={!unused.length || !!pending || installed.loading}
                  onClick={() => ask(true)}
                >
                  {uiText('Disable Unused')}
                </button>
              )}
            </div>
          </div>
          {turnOff && (
            <Dialog
              header
              label={fill(
                unused.length === 1
                  ? 'Turn Off %@ Unused Skill for %@?'
                  : 'Turn Off %@ Unused Skills for %@?',
                String(unused.length),
                bot.name,
              )}
              onClose={() => {
                if (!pending) ask(false)
              }}
              footer={
                <>
                  <button className="secondary" data-focus disabled={!!pending} onClick={() => ask(false)}>
                    {uiText('Cancel')}
                  </button>
                  <button
                    className="primary"
                    disabled={!!pending || !unused.length}
                    onClick={() => void disableUnused()}
                  >
                    {uiText('Turn Off')}
                  </button>
                </>
              }
            >
              <div className="dialog-body">
                {uiText('These skills have never been used. You can turn any of them back on.')}
              </div>
            </Dialog>
          )}
          <div className="app-list" ref={listRef}>
            {about.error && !about.loading && list.length > 0 && (
              <p className="hint" role="status">
                {uiText('Couldn’t load what these skills do.')}{' '}
                <button className="link" onClick={about.reload}>
                  {uiText('Try again')}
                </button>
              </p>
            )}
            {notice && (
              <p role="status" className="hint">
                {notice}
              </p>
            )}
            <SkillUpdates state={updates} searching={!!query.trim()} />
            <Feedback {...installed} />
            {!visible.length && !installed.loading && !installed.error && (
              <div className="search-empty">
                {query.trim() ? uiText('No matching skills') : uiText('No skills installed')}
                {query.trim() && (
                  <button className="link" onClick={() => type('')}>
                    {uiText('Clear search')}
                  </button>
                )}
              </div>
            )}
            <div className="app-grid">
              {visible.map((skill) => (
                <div className="app-cell" key={skill.name}>
                  <button data-app={skill.name} className="app-name" onClick={() => choose(skill.name)}>
                    <Brand slug={'skill:' + skill.name} skill />
                    <span>
                      <strong className="ellipsis" title={skill.name}>
                        {displayName(skill.name)}
                      </strong>
                      <small title={details.get(skill.name)?.description || undefined}>
                        {details.has(skill.name) ? skillCaption(details.get(skill.name)!) : status(skill)}
                      </small>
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
