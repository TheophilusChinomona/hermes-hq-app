import { uiText } from '../shared/localization'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { CompleteSlashResult } from '../../vendor/hermes/gateway-contract.generated'
import { commandKey, commandStars } from '../shared/commandFavorites'
import {
  commandOptions,
  roomCommandOptions,
  commandTrigger,
  resolveCommand,
  type CommandCatalog,
  type CommandOption,
} from '../shared/hermesCommands'
import { freeText } from '../shared/commandPlan'
import type { Thread } from '../shared/types'
import { get, setDraft, useHQ } from '../store'
import { suggestionScope, type DraftRevision } from '../composerSuggestions'

export function useHermesCommands(
  t: Thread,
  key: string,
  enabled: boolean,
  input: RefObject<HTMLTextAreaElement | null>,
  cursor: number,
  move: (at: number) => void,
  revision: DraftRevision,
) {
  const id = useId()
  const stars = useHQ((s) => s.prefs.appearance[commandKey])
  const { scope, slash } = revision
  const placement = useRef<{field: HTMLTextAreaElement; scope: string; draft: string; caret: number} | null>(null)
  useLayoutEffect(() => {
    const edit = placement.current
    placement.current = null
    if (!edit || input.current !== edit.field || scope !== edit.scope || edit.field.value !== edit.draft) return
    edit.field.focus({ preventScroll: true })
    edit.field.setSelectionRange(edit.caret, edit.caret)
  })
  const trigger = useMemo(
    () => (enabled && slash >= 0 && cursor > slash ? commandTrigger(t.draft, cursor) : undefined),
    [enabled, cursor, revision],
  )
  // The range object belongs to this revision, even on edit → undo.
  const query = trigger
  const [hidden, hide] = useState<{ scope: string; draft: string; end: number }>()
  const [selection, select] = useState<{ query: typeof query; index: number }>()
  const [loaded, save] = useState<{ scope: string; catalog: CommandCatalog }>()
  const [answer, complete] = useState<{ query: typeof query; result: CompleteSlashResult }>()
  const dismissed = hidden?.scope === scope && hidden.draft === t.draft && hidden.end === cursor
  useEffect(() => {
    if (hidden && !dismissed) hide(undefined)
  }, [hidden, dismissed])
  const room = t.profile.startsWith('room:')
  const requested = !room && !!trigger && !dismissed
  const catalog = requested && loaded?.scope === scope ? loaded.catalog : undefined
  useEffect(() => {
    if (!requested) {
      save(undefined)
      return
    }
    let current = true
    window.hq.rpc(t.profile, 'commands.catalog', { session_id: t.sid }).then(
      (catalog) => {
        if (current) save({ scope, catalog })
      },
      () => {
        if (current) save(undefined)
      },
    )
    return () => {
      current = false
    }
  }, [requested, scope, t.profile, t.sid])
  useEffect(() => {
    if (!catalog || trigger?.stage !== 'argument') return
    const match = resolveCommand(catalog, trigger.text.split(/\s/, 1)[0])
    // Text prompts and side questions must not be transmitted while typing.
    if (
      match.refusal ||
      ['skill', 'prompt', 'quick'].includes(match.kind) ||
      ['new', 'queue', 'title', 'branch', 'btw', 'bg', 'compress', 'save'].includes(match.name) ||
      freeText(match.name, trigger.text.replace(/^\S+\s*/, '')) ||
      catalog.commands?.['/' + match.name]?.argument_mode === 'text'
    )
      return
    let current = true
    const timer = setTimeout(() => {
      window.hq.rpc(t.profile, 'complete.slash', { text: trigger.text, session_id: t.sid }).then(
        (result) => {
          if (current) complete({ query, result })
        },
        () => {
          if (current) complete(undefined)
        },
      )
    }, 100)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [catalog, query, trigger, t.profile, t.sid])
  const options = useMemo(
    () =>
      room && trigger && !dismissed ? roomCommandOptions(trigger, !!t.running) : catalog && trigger
        ? commandOptions(
            catalog,
            trigger,
            commandStars(stars),
            answer && answer.query === query ? answer.result : undefined,
          )
        : [],
    [room, dismissed, t.running, catalog, trigger, stars, query, answer],
  )
  const picked =
    selection && selection.query === query && selection.index < options.length ? selection.index : -1
  const partial =
    trigger &&
    trigger.stage !== 'argument' &&
    trigger.text !== '/' &&
    options.length > 0 &&
    !options.some((item) => item.label === trigger.text.toLowerCase()) &&
    (trigger.stage === 'skill' ||
      !catalog ||
      (resolveCommand(catalog, trigger.text).kind === 'unavailable' &&
        !catalog.pairs?.some((row) => row[0] === trigger.text.toLowerCase()) &&
        !catalog.retired?.[trigger.text]))
  const index = picked >= 0 ? picked : partial ? 0 : -1
  const active = index >= 0 ? id + '-' + index : undefined
  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' })
  }, [active, query])
  function insert(option: CommandOption) {
    const state = get()
    const field = input.current
    if (
      !field ||
      (state.key !== key && state.reply?.key !== key) ||
      state.threads[key]?.draft !== t.draft ||
      suggestionScope(state, key, state.threads[key]) !== scope ||
      field.selectionStart !== option.end ||
      field.selectionEnd !== option.end
    )
      return
    const suffix = t.draft.slice(option.end)
    const space = !suffix && !/\s$/.test(option.value) ? ' ' : ''
    const prefix = t.draft.slice(0, option.start) + option.value + space
    const draft = prefix + suffix
    placement.current = { field, scope, draft, caret: prefix.length }
    setDraft(draft, key)
    move(prefix.length)
    hide({ scope, end: prefix.length, draft })
  }
  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      !options.length ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.currentTarget.selectionStart !== e.currentTarget.selectionEnd
    )
      return false
    if (e.key === 'Escape') hide({ scope, draft: t.draft, end: cursor })
    else if (e.key === 'ArrowDown') select({ query, index: (index + 1) % options.length })
    else if (e.key === 'ArrowUp') select({ query, index: (index <= 0 ? options.length : index) - 1 })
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
      <div className="mention-list claw-command-list" role="listbox" aria-label={uiText("Hermes commands")} id={id}>
        {options.map((option, i) => (
          <button
            role="option"
            key={option.value}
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
