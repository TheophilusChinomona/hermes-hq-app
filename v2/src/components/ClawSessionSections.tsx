import { uiText } from '../shared/localization'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Plus } from 'lucide-react'
import {
  cameFrom,
  clawGrouping,
  clawSections,
  codingPlace,
  nextWake,
  snoozedUntil,
  type ClawGroupName,
  type ClawListEntry,
  type ClawSection,
} from '../shared/clawSessionList'
import type { SessionRow } from '../sessionActions'
import { millis } from '../shared/identity'
import { useSessionChanges } from '../sessionChanges'
import type { AdvancedPreferences } from '../shared/sync'
import type { Bot } from '../shared/types'
import { invalidateSessionCache } from '../sessionReads'
import { selectBot, toast, toggle, useHQ } from '../store'
import { useClawSessionInfo } from './ClawSessionMenu'
import { anchor, Menu, Section, type MenuPoint } from './ui'

// Which sections differ from how they start out. Kept on this Mac, like the folded sections of the sidebar.
const foldKey = 'hq.clawSessionFolds'
function readFolds(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(foldKey) || '[]')
    return Array.isArray(saved) ? saved.filter((id) => typeof id === 'string').slice(0, 500) : []
  } catch {
    return []
  }
}

// A snoozed chat leaves Snoozed at its time, with the list open.
export function useWake(rows: unknown[]) {
  const [, wake] = useState(0)
  const at = nextWake(rows)
  useEffect(() => {
    if (!at) return
    const timer = setTimeout(() => wake((n) => n + 1), Math.min(at - Date.now() + 250, 2 ** 31 - 1))
    return () => clearTimeout(timer)
  }, [at])
  return at
}

export function useClawSections<T extends ClawListEntry>(
  entries: T[],
  on: boolean,
  p: AdvancedPreferences,
  revision?: unknown,
) {
  const flat = useHQ((s) => s.prefs.flatSessions)
  const timezone = useHQ((s) => s.prefs.timezone)
  const info = useClawSessionInfo(revision, on)
  const at = useWake(on ? entries.map((e) => e.row) : [])
  const sections = useMemo(() => {
    if (!on) return
    const days = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone || undefined })
    return clawSections(p.sortBy ? entries : [...entries].sort((a, b) => b.time - a.time), {
      // A list ranked by tokens or cost is one run, whatever the grouping.
      grouping:
        flat || p.sortBy === 'tokens' || p.sortBy === 'cost' ? 'flat' : clawGrouping(p.openClawGrouping),
      groups: info?.groups ?? [],
      day: (time) => days.format(time),
      byTime: !p.sortBy || p.sortBy === 'updated' || p.sortBy === 'created',
      ...(p.sortBy === 'created'
        ? { timeOf: (e: T) => millis((e.row as SessionRow).started_at) || e.time }
        : {}),
    })
  }, [on, entries, p, flat, timezone, info, at])
  return { sections, canCreate: !!info?.can.create }
}

// The line under a chat's name: when it wakes, or where it codes.
export function useClawLine() {
  const language = useHQ((s) => s.prefs.language)
  const timezone = useHQ((s) => s.prefs.timezone)
  return useMemo(() => {
    const zone = { timeZone: timezone || undefined }
    const clock = new Intl.DateTimeFormat(language || undefined, { ...zone, timeStyle: 'short' })
    const full = new Intl.DateTimeFormat(language || undefined, {
      ...zone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
    const day = new Intl.DateTimeFormat('sv-SE', zone)
    return (row: SessionRow) => {
      const wake = snoozedUntil(row)
      if (!wake) return codingPlace(row)
      const time = (day.format(wake) === day.format(Date.now()) ? clock : full).format(wake)
      return uiText('Snoozed until %@').replace('%@', () => time)
    }
  }, [language, timezone])
}

// "↳ Main chat": where a side chat branched from. `titles` holds every chat this list knows.
export function clawFrom(
  row: SessionRow,
  sid: string,
  titles: ReadonlyMap<string, string>,
  forks: Record<string, string>,
) {
  const from = cameFrom(row, titles, forks[sid])
  return from && '↳ ' + (from === 'Main chat' ? uiText(from) : from)
}

export function ClawSections<T extends ClawListEntry>({
  sections,
  bots,
  canCreate,
  render,
}: {
  sections: ClawSection<T>[]
  bots: Pick<Bot, 'id' | 'name'>[]
  canCreate: boolean
  render: (entry: T, section: ClawSection<T>) => ReactNode
}) {
  const [flipped, flip] = useState(readFolds)
  const change = (id: string) => {
    const next = toggle(flipped, id)
    flip(next)
    try {
      localStorage.setItem(foldKey, JSON.stringify(next.slice(-500)))
    } catch {
      toast('Could not save which sections are open.')
    }
  }
  const firstGroup = sections.find((s) => s.group)?.id
  return (
    <>
      {sections.map((section) => {
        const { id, title, entries, closed, group } = section
        if (!title) return <Section key={id}>{entries.map((e) => render(e, section))}</Section>
        const open = !!closed === flipped.includes(id)
        const names = !group && !id.startsWith('repo:') && !id.startsWith('agent:')
        return (
          <div key={id}>
            {id === firstGroup && <h3 className="claw-groups-title">{uiText('Your groups')}</h3>}
            <Section
              className="claw-section"
              title={
                <button type="button" className="claw-fold" aria-expanded={open} onClick={() => change(id)}>
                  {open ? (
                    <ChevronDown size={13} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={13} aria-hidden="true" />
                  )}
                  <span className="ellipsis">{names ? uiText(title) : title}</span>
                  {!open && <small>{entries.length}</small>}
                </button>
              }
            >
              {open && entries.map((e) => render(e, section))}
              {open && group && canCreate && <NewInGroup group={group} bots={bots} />}
            </Section>
          </div>
        )
      })}
    </>
  )
}

function NewInGroup({ group, bots }: { group: ClawGroupName; bots: Pick<Bot, 'id' | 'name'>[] }) {
  const [menu, show] = useState<{ at: MenuPoint; trigger: HTMLElement }>()
  const [busy, wait] = useState(false)
  const start = async (profile: string) => {
    wait(true)
    try {
      const { sid } = await window.hq.call('clawSession', { action: 'create', profile, group: group.id })
      invalidateSessionCache({ profile, domain: 'sessions' })
      useSessionChanges.setState((s) => ({ version: s.version + 1 }))
      if (sid) await selectBot(profile, sid, false, undefined, true)
    } catch (error) {
      toast(error)
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="claw-new-chat"
        disabled={busy || !bots.length}
        aria-haspopup={bots.length > 1 ? 'menu' : undefined}
        onClick={(e) =>
          bots.length > 1 ? show({ at: anchor(e), trigger: e.currentTarget }) : void start(bots[0].id)
        }
      >
        <Plus size={14} aria-hidden="true" />
        <span className="ellipsis">{uiText('New chat in %@').replace('%@', () => group.name)}</span>
      </button>
      {menu && (
        <Menu
          {...menu}
          close={() => show(undefined)}
          items={bots.map((bot) => ({ label: bot.name, action: () => void start(bot.id) }))}
        />
      )}
    </>
  )
}
