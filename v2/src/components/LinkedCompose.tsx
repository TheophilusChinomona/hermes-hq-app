import { useEffect, useId, useMemo, useState, type KeyboardEvent, type RefObject } from 'react'
import { Check, Search } from 'lucide-react'
import { matchWords } from '../shared/agent'
import { commandOptions as clawOptions } from '../shared/clawCommands'
import { commandKey, commandStars } from '../shared/commandFavorites'
import { commandOptions, commandTrigger, modelCommand } from '../shared/hermesCommands'
import { capabilitiesFor } from '../shared/effort'
import { headerModel } from '../shared/header-model'
import { errorText } from '../shared/identity'
import type { LinkedCommands, LinkedReply, LinkedSetting, LinkedView } from '../shared/linkedBots'
import { modes, type ApprovalMode, type ModelChange } from '../shared/modelPreferences'
import { maxChatTitleLength } from '../shared/sessionReview'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { get, toast, useHQ } from '../store'
import { ApprovalReview } from './ApprovalReview'
import type { LinkedAct, LinkedReading } from './linkedReading'
import { EffortControl, effortOptions } from './ModelControls'
import { ProviderMark } from './ProviderMark'
import { Dialog, Feedback, Row, Section, Select, Spinner, Toggle, useResource, type Action } from './ui'

/** Your saved prompts, newest favorites first, for a draft that is not this window's own. */
export function savedPrompts(insert: (text: string) => void): Action[] {
  const list = [...get().prefs.snippets].sort(
    (a, b) => Number(!!b.favorite) - Number(!!a.favorite) || (b.updated ?? 0) - (a.updated ?? 0),
  )
  return list.slice(0, 40).map(({ title, text }) => ({
    label: title || text.slice(0, 64),
    detail: text.replace(/\s+/g, ' ').slice(0, 80),
    action: () => insert(text),
  }))
}

/** This linked chat's model, thinking, Fast and approvals. Every choice goes to the Bot's own gateway. */
export function LinkedModel({
  name,
  view,
  wanted,
  act,
  look,
  close,
}: {
  name: string
  /** What was typed after /model. */
  wanted: string
  view: LinkedView
  act: LinkedAct
  look: LinkedReading['look']
  close: () => void
}) {
  const scope = JSON.stringify([view.scope, view.owner?.session])
  const list = useResource(
    async () => {
      const { models } = await look({ action: 'models' })
      if (!models) throw Error(uiText('This gateway cannot change this chat’s model.'))
      return models
    },
    [scope],
    true,
  )
  const [asked] = useState(() => modelCommand(wanted))
  const [query, type] = useState(asked?.model ?? wanted)
  const [choice, pick] = useState<{ model: string; provider: string }>()
  const [effort, setEffort] = useState<string | undefined>(asked?.effort || undefined)
  const [fast, accelerate] = useState<boolean>()
  const [warning, warn] = useState<{ text: string; token?: string }>()
  const [review, ask] = useState<LinkedSetting & { kind: 'access' | 'approvals' }>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const providers = list.value?.providers ?? []
  const model = view.model?.id || list.value?.model
  const provider = view.model?.provider || list.value?.provider || providers.find((p) => p.is_current)?.slug
  const picked = choice ?? { model: model ?? '', provider: provider ?? '' }
  const capabilities = capabilitiesFor(
    providers.find((p) => p.slug === picked.provider),
    picked.model,
  )
  const controls = list.value?.controls ?? {}
  const started = !!view.owner && !['new', 'main'].includes(view.owner.session)
  const speed = fast ?? view.model?.fast ?? controls.fast ?? false
  const showFast = !!capabilities?.fast && (controls.canFast || !started)
  const changedEffort = effort !== undefined && effort !== (view.model?.effort ?? '')
  const changedFast = showFast && fast !== undefined && fast !== (view.model?.fast ?? controls.fast ?? false)
  const access = view.model?.fullAccess ?? controls.fullAccess
  const groups = providers
    .map((p) => ({
      p,
      rows: [...new Set([...(p.featured_models ?? []), ...(p.models ?? [])])].flatMap((id) => {
        const info = headerModel({ provider: p.slug, model: id }, {})
        return info && matchWords([p.name, p.slug, info.name, id].join(' '), query)
          ? [{ ...info, disabled: p.unavailable_models?.includes(id) }]
          : []
      }),
    }))
    .filter((g) => g.rows.length)
  async function set(changes: LinkedSetting[]) {
    if (busy) return
    wait(true)
    fail('')
    try {
      let deferred = false
      for (const change of changes) {
        const next = await act({ action: 'setting', change })
        if (!next) throw Error(uiText('The linked chat is busy. Try again.'))
        if (next.read?.warning) return warn(next.read.warning)
        deferred ||= next.read?.deferred === true
      }
      return { deferred }
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  async function apply() {
    const changes: LinkedSetting[] = []
    if (choice)
      changes.push({
        kind: 'model',
        ...choice,
        ...(changedEffort && effort && { effort }),
        ...(warning?.token && { confirm: warning.token }),
      })
    if (changedEffort && (!choice || !effort)) changes.push({ kind: 'effort', effort: effort! })
    if (changedFast) changes.push({ kind: 'fast', on: fast! })
    const done = await set(changes)
    if (!done) return
    const label = choice && (headerModel(choice, {})?.name || choice.model)
    toast(
      label && done.deferred
        ? uiText('%@ will be used for your next message.').replace('%@', () => label)
        : uiText('Chat settings saved'),
    )
    close()
  }
  const reviewed: ModelChange | undefined = review && {
    profile: '',
    sid: name,
    generation: 0,
    revision: 0,
    ...(review.kind === 'access'
      ? { action: 'access' as const, expected: review.expected, on: review.on, reviewed: true }
      : { action: 'approvals' as const, expected: review.expected, mode: review.mode, reviewed: true }),
  }
  return (
    <Dialog
      header
      label={uiText('Model')}
      className="model-dialog linked-model"
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={close}>
            {uiText('Cancel')}
          </button>
          <button
            className="primary"
            disabled={busy || !(choice || changedEffort || changedFast)}
            onClick={() => void apply()}
          >
            {busy ? <Spinner /> : warning ? uiText('Confirm') : uiText('Apply changes')}
          </button>
        </>
      }
    >
      <div className="model-query" inert={busy}>
        <div className="search-field">
          <Search size={16} />
          <input
            data-focus
            type="search"
            value={query}
            placeholder={uiText('Search models or providers')}
            aria-label={uiText('Search models')}
            onChange={(e) => type(e.target.value)}
          />
        </div>
      </div>
      <div className="dialog-body model-results" inert={busy}>
        <Feedback {...list} />
        {list.value && !groups.length && (
          <div className="model-empty">
            <p>{query ? uiText('No matching models') : uiText('No available models.')}</p>
          </div>
        )}
        <div className="model-list">
          {groups.map(({ p, rows }) => (
            <section key={p.slug} aria-label={p.name}>
              <h3>{p.name}</h3>
              {rows.map(({ id, name: title, brand, disabled }) => {
                const same = title.toLowerCase() === id.toLowerCase()
                const active = picked.model === id && picked.provider === p.slug
                return (
                  <div className="model-entry" data-selected={active} key={id}>
                    <button
                      className="row model-choice"
                      aria-label={same ? id : title + ' ' + id}
                      aria-pressed={active}
                      disabled={disabled}
                      onClick={() => {
                        pick(
                          id === model && p.slug === provider ? undefined : { model: id, provider: p.slug },
                        )
                        setEffort(undefined)
                        accelerate(undefined)
                        warn(undefined)
                        fail('')
                      }}
                    >
                      <ProviderMark brand={brand} size={19} />
                      <span className="row-body">
                        <span>{title}</span>
                        {!same && <small>{id}</small>}
                      </span>
                      {disabled ? (
                        <small>{uiText('Unavailable')}</small>
                      ) : (
                        model === id && provider === p.slug && <small>{uiText('Current')}</small>
                      )}
                      {active && <Check size={17} />}
                    </button>
                  </div>
                )
              })}
            </section>
          ))}
        </div>
        {started && (controls.mode || access !== undefined) && (
          <Section title={uiText('Approvals')}>
            {review && reviewed ? (
              <ApprovalReview
                name={name}
                review={reviewed}
                disabled={busy}
                cancel={() => ask(undefined)}
                apply={() =>
                  void set([review]).then((done) => {
                    ask(undefined)
                    if (done) list.reload()
                  })
                }
              />
            ) : (
              <>
                {controls.mode && (
                  <Row
                    detail={uiText('All chats and jobs for %@').replace('%@', () => name)}
                    right={
                      <Select
                        label={uiText('Bot approval mode')}
                        value={controls.mode}
                        options={modes.map((id) => [id, id[0].toUpperCase() + id.slice(1)])}
                        change={(mode) => {
                          if (mode !== controls.mode)
                            ask({
                              kind: 'approvals',
                              mode: mode as ApprovalMode,
                              expected: controls.mode!,
                              reviewed: true,
                            })
                        }}
                      />
                    }
                  >
                    {uiText('Approval mode')}
                  </Row>
                )}
                {access !== undefined && (
                  <Row
                    detail={uiText('Skip approval prompts for this chat only.')}
                    right={
                      <Toggle
                        label={uiText('Full access for this chat')}
                        on={access}
                        disabled={busy || (!access && controls.mode === 'off')}
                        change={(on) => {
                          const change = { kind: 'access' as const, on, expected: access, reviewed: on }
                          if (on) ask(change)
                          else void set([change])
                        }}
                      />
                    }
                  >
                    {uiText('Full access')}
                  </Row>
                )}
              </>
            )}
          </Section>
        )}
      </div>
      <div className="model-settings" inert={busy}>
        {showFast && (
          <Row
            detail={uiText('This chat only. May cost more.')}
            right={
              <Toggle
                label={uiText('Fast Mode')}
                on={speed}
                change={(on) => {
                  accelerate(on)
                  warn(undefined)
                }}
              />
            }
          >
            {uiText('Fast Mode')}
          </Row>
        )}
        <EffortControl
          value={effort ?? view.model?.effort ?? ''}
          capabilities={capabilities}
          change={(v) => {
            setEffort(v)
            warn(undefined)
          }}
          disabled={
            list.loading && !list.value
              ? uiText('Checking model support…')
              : effortOptions(capabilities).length
                ? ''
                : uiText('This model has no adjustable effort.')
          }
        />
        {warning && (
          <p role="alert" className="hint">
            {warning.text}
          </p>
        )}
        {error && (
          <p role="alert" className="error">
            {errorWords(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}

export function LinkedRename({ title, act, close }: { title: string; act: LinkedAct; close: () => void }) {
  const [name, type] = useState(title)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const ready = !busy && !!name.trim() && name.trim() !== title
  async function save() {
    if (!ready) return
    wait(true)
    fail('')
    try {
      if (!(await act({ action: 'rename', title: name.trim() })))
        throw Error(uiText('The linked chat is busy. Try again.'))
      close()
    } catch (e) {
      fail(errorText(e))
      wait(false)
    }
  }
  return (
    <Dialog
      header
      label={uiText('Rename chat')}
      onClose={() => {
        if (!busy) close()
      }}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={close}>
            {uiText('Cancel')}
          </button>
          <button className="primary" disabled={!ready} onClick={() => void save()}>
            {uiText('Save')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <input
          data-focus
          className="field"
          aria-label={uiText('Chat title')}
          value={name}
          maxLength={maxChatTitleLength}
          disabled={busy}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void save()
            }
          }}
        />
        {error && (
          <p role="alert" className="error">
            {errorWords(error)}
          </p>
        )}
      </div>
    </Dialog>
  )
}

export type LinkedResult = {
  command: string
  text?: string
  plan?: Extract<LinkedReply, { kind: 'review' }>['plan']
}
function reviewLabel(plan: LinkedResult['plan']) {
  return plan?.name === 'compress'
    ? uiText('Confirm compression')
    : plan?.name === 'retry'
      ? uiText('Rewind and retry')
      : plan
        ? uiText('Rewind and edit')
        : uiText('Run')
}
function reviewText(plan: LinkedResult['plan']) {
  if (!plan) return uiText('This command changes this chat or its Bot. Run it now?')
  if (plan.name === 'compress')
    return (
      plan.text +
      '\n\n' +
      uiText('Hermes may charge for this summary. It will replace earlier context for future turns.')
    )
  return (
    uiText('Remove “%@” and all later messages?').replace('%@', () => plan.text) +
    ' ' +
    (plan.name === 'retry'
      ? uiText('The request is sent again.')
      : uiText('Your message returns to the draft.')) +
    ' ' +
    uiText('Files stay unchanged.')
  )
}
/** What a command answered, or the check before one that changes something. */
export function LinkedResultDialog({
  result,
  run,
  close,
}: {
  result: LinkedResult
  run: () => void
  close: () => void
}) {
  return (
    <Dialog
      header
      label={result.command}
      onClose={close}
      footer={
        result.text === undefined ? (
          <>
            <button className="secondary" data-focus onClick={close}>
              {uiText('Cancel')}
            </button>
            <button className="primary" onClick={run}>
              {reviewLabel(result.plan)}
            </button>
          </>
        ) : (
          <button className="primary" data-focus onClick={close}>
            {uiText('Done')}
          </button>
        )
      }
    >
      <div className="dialog-body">
        {result.text === undefined ? (
          <p className="linked-review">{reviewText(result.plan)}</p>
        ) : (
          <pre className="linked-output">{result.text}</pre>
        )}
      </div>
    </Dialog>
  )
}

type Option = { value: string; label: string; detail: string; start: number; end: number }
/** The slash list for a linked draft, read from the Bot's own gateway once per chat. */
export function useLinkedCommands({
  draft,
  enabled,
  scope,
  look,
  write,
  input,
}: {
  draft: string
  enabled: boolean
  scope: string
  look: LinkedReading['look']
  write: (text: string) => void
  input: RefObject<HTMLTextAreaElement | null>
}) {
  const id = useId()
  const stars = useHQ((s) => s.prefs.appearance[commandKey])
  const [loaded, save] = useState<{ scope: string; commands: LinkedCommands }>()
  const [hidden, hide] = useState('')
  const [picked, select] = useState<{ draft: string; index: number }>()
  const wanted = enabled && draft.startsWith('/') && hidden !== draft
  const commands = loaded?.scope === scope ? loaded.commands : undefined
  const missing = wanted && !commands
  useEffect(() => {
    if (!missing) return
    let current = true
    look({ action: 'commands' }).then(
      (read) => {
        if (current && read.commands) save({ scope, commands: read.commands })
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [missing, scope, look])
  const options = useMemo((): Option[] => {
    if (!wanted || !commands) return []
    if (commands.claw)
      return clawOptions(commands.claw, draft).map(({ label, insert, description }) => ({
        value: insert,
        label,
        detail: description,
        start: 0,
        end: draft.length,
      }))
    const trigger = commandTrigger(draft, draft.length)
    return trigger ? commandOptions(commands.hermes ?? {}, trigger, commandStars(stars)) : []
  }, [wanted, commands, draft, stars])
  const index = picked?.draft === draft && picked.index < options.length ? picked.index : -1
  const active = index >= 0 ? id + '-' + index : undefined
  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  function insert(option: Option) {
    const next = draft.slice(0, option.start) + option.value.trimEnd() + ' '
    hide(next)
    write(next)
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!options.length || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
    if (e.key === 'Escape') hide(draft)
    else if (e.key === 'ArrowDown') select({ draft, index: (index + 1) % options.length })
    else if (e.key === 'ArrowUp') select({ draft, index: (index <= 0 ? options.length : index) - 1 })
    else if (e.key === 'Tab' || (e.key === 'Enter' && index >= 0)) insert(options[Math.max(0, index)])
    else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  return {
    keyDown,
    aria: options.length
      ? { 'aria-controls': id, 'aria-activedescendant': active, 'aria-autocomplete': 'list' as const }
      : {},
    list: options.length > 0 && (
      <div className="mention-list claw-command-list" role="listbox" aria-label={uiText('Commands')} id={id}>
        {options.map((option, i) => (
          <button
            role="option"
            key={option.value + i}
            id={id + '-' + i}
            tabIndex={-1}
            aria-selected={index === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(option)}
          >
            <strong className="ellipsis">{option.label}</strong>
            <small className="ellipsis">{option.detail}</small>
          </button>
        ))}
      </div>
    ),
  }
}
