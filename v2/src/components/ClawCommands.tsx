import { useEffect, useId, useState, type KeyboardEvent, type RefObject } from 'react'
import type { Thread } from '../shared/types'
import { builtIns, commandOptions, type ClawCommand } from '../shared/clawCommands'
import { get, interrupt, modal, newChat, openAgent, setDraft, toast } from '../store'
import { Dialog, Row, Section, Spinner } from './ui'
import './clawCommands.css'

function Catalog({
  items,
  loading,
  unavailable,
  close,
  choose,
}: {
  items: ClawCommand[]
  loading: boolean
  unavailable: boolean
  close: () => void
  choose: (name: string) => void
}) {
  const [query, filter] = useState('')
  const groups = new Map<string, ClawCommand[]>()
  for (const item of items) {
    if (
      ![item.name, item.description, item.category, ...item.aliases]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
      continue
    if (!groups.has(item.category)) groups.set(item.category, [])
    groups.get(item.category)!.push(item)
  }
  return (
    <Dialog label="OpenClaw commands" header onClose={close}>
      <div className="claw-catalog">
        <label className="search-field">
          <input
            type="search"
            data-focus
            value={query}
            onChange={(e) => filter(e.target.value)}
            aria-label="Find command"
            placeholder="Find a command or skill"
          />
        </label>
        <p className="muted">Choose a command to put it in the composer. Review it before sending.</p>
        {loading ? (
          <Spinner />
        ) : (
          unavailable && (
            <p role="status">Couldn’t load gateway commands. Chat shortcuts are still available.</p>
          )
        )}
        {[...groups].map(([name, entries]) => (
          <Section title={name} key={name}>
            {entries.map((item) => (
              <Row
                key={item.name}
                detail={[item.description, item.aliases.join(' ')].filter(Boolean).join(' · ')}
                action={() => choose(item.name + (item.arguments ? ' ' : ''))}
              >
                {item.name}
              </Row>
            ))}
          </Section>
        ))}
        {!groups.size && !loading && <p role="status">No matching commands.</p>}
      </div>
    </Dialog>
  )
}

export function useClawCommands(
  t: Thread,
  key: string,
  enabled: boolean,
  input: RefObject<HTMLTextAreaElement | null>,
  online: boolean,
) {
  const id = useId()
  const scope = key + '\u001f' + (t.sid || '')
  const [expanded, expand] = useState('')
  const [hidden, hide] = useState('')
  const [position, select] = useState(-1)
  const [data, save] = useState<{ scope: string; items: ClawCommand[]; error?: boolean }>()
  const eligible = enabled && !t.files.length && !t.links?.length && !t.quoted
  const viewing = enabled && expanded === scope
  const draft = eligible && t.draft.startsWith('/') && !/[\n\r]/.test(t.draft) ? t.draft : ''
  const requested = enabled && online && !!(viewing || draft)
  useEffect(() => {
    if (!requested) {
      save(undefined)
      return
    }
    let active = true
    window.hq.call('clawCommands', { profile: t.profile, sid: t.sid }).then(
      (items) => {
        if (active) save({ scope, items })
      },
      () => {
        if (active) save({ scope, items: [], error: true })
      },
    )
    return () => {
      active = false
    }
  }, [requested, scope, t.profile, t.sid])
  useEffect(() => {
    select(-1)
    hide('')
  }, [scope, t.draft])
  useEffect(() => {
    expand('')
  }, [scope])
  const loaded = data?.scope === scope ? data : undefined
  const items = loaded ? [...builtIns, ...loaded.items] : builtIns
  const options = !viewing && draft && draft !== hidden ? commandOptions(items, draft) : []
  const index = position < options.length ? position : -1
  const active = index >= 0 ? id + '-' + index : undefined
  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  const focus = () => requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  const close = () => {
    expand('')
    hide(t.draft)
    focus()
  }
  const insert = (value: string) => {
    const state = get()
    if (state.key !== key || state.threads[key]?.draft !== t.draft) return
    if (!eligible) return toast('Keep attachments and quoted replies separate from commands.')
    const suffix = viewing && !draft && t.draft.trim() ? ' ' + t.draft : ''
    expand('')
    setDraft(value.trimEnd() + (suffix || value.slice(value.trimEnd().length)), key)
    focus()
  }
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!options.length || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
    const current = options[index < 0 ? 0 : index]
    if (e.key === 'Escape') hide(draft)
    else if (e.key === 'ArrowDown') select((index + 1) % options.length)
    else if (e.key === 'ArrowUp') select((index <= 0 ? options.length : index) - 1)
    else if (
      e.key === 'Tab' ||
      (e.key === 'Enter' &&
        (index >= 0 || (!draft.includes(' ') && draft.length > 1 && draft.toLowerCase() !== current.label)))
    ) {
      if (e.currentTarget.selectionStart !== draft.length) return false
      insert(current.insert)
    } else return false
    e.preventDefault()
    e.stopPropagation()
    return true
  }
  const local = draft.trim().toLowerCase()
  const stop = local === '/stop' && !!t.running
  const show = () => expand(scope)
  function execute() {
    if (!draft || get().key !== key) return false
    switch (local) {
      case '/new':
        setDraft('', key)
        newChat()
        break
      case '/model':
        setDraft('', key)
        modal('model')
        break
      case '/stop':
        if (t.running) {
          setDraft('', key)
          void interrupt(key)
        } else toast('No reply is running.')
        break
      case '/':
      case '/help':
      case '/commands':
        show()
        break
      case '/reset':
      case '/clear':
        if (t.sid) openAgent('system', 'sessionWorkspace/' + t.sid, t.profile)
        else toast('Start a conversation first.')
        break
      default:
        return false
    }
    return true
  }
  return {
    keyDown,
    show,
    execute,
    stop,
    aria: options.length
      ? { 'aria-controls': id, 'aria-activedescendant': active, 'aria-autocomplete': 'list' as const }
      : {},
    list: options.length > 0 && (
      <div id={id} className="mention-list claw-command-list" role="listbox" aria-label="OpenClaw commands">
        {options.map((o, i) => (
          <button
            key={i}
            id={id + '-' + i}
            role="option"
            tabIndex={-1}
            aria-selected={i === index}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insert(o.insert)}
          >
            <strong className="ellipsis">{o.label}</strong>
            <small className="ellipsis">{o.description || o.category}</small>
          </button>
        ))}
      </div>
    ),
    dialog: viewing && (
      <Catalog
        items={items}
        loading={requested && !loaded}
        unavailable={!!loaded?.error}
        close={close}
        choose={insert}
      />
    ),
  }
}
