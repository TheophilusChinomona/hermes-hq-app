import { useRef, useState, type DragEvent } from 'react'
import type { ClawAction, ClawGroup, ClawRow } from '../../shared/clawTools'
import { Select } from '../ui'
import './clawBoard.css'

type Prefs = { layout: string; empty: string; density: string; done: string }
const defaults: Prefs = { layout: 'columns', empty: 'collapse', density: 'comfortable', done: 'all' }
const channel = 'application/x-hq-claw-card'
function read(key: string): Prefs {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }
  } catch {
    return defaults
  }
}
type Props = {
  groups: ClawGroup[]
  begin: (action: ClawAction) => void
  move: (action: ClawAction, target: string) => void
  busy: boolean
}
export function ClawBoard({ groups, begin, move, busy }: Props) {
  const key = 'hq.workboard.' + groups[0].lane?.scope
  const [prefs, set] = useState(() => read(key))
  const [target, over] = useState('')
  const dragging = useRef<ClawAction | undefined>(undefined)
  function update(changes: Partial<Prefs>) {
    const next = { ...prefs, ...changes }
    set(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {}
  }
  const list = prefs.layout === 'list'
  function card(entry: ClawRow, i: number) {
    const open = entry.actions?.[0],
      shift = entry.move
    const moveBy = (n: number) => {
      if (!shift) return
      const source = groups.findIndex((g) => g.rows.includes(entry))
      const dest = groups[source + n]?.lane?.target
      if (dest) move(shift, dest)
    }
    return (
      <div
        className="claw-card"
        key={i}
        draggable={!!shift && !busy}
        onDragStart={(e) => {
          if (!shift || busy) return
          dragging.current = shift
          e.dataTransfer.setData(channel, 'move')
          e.dataTransfer.effectAllowed = 'move'
        }}
        onDragEnd={() => {
          dragging.current = undefined
          over('')
        }}
      >
        <button
          className="claw-card-info"
          type="button"
          disabled={!open}
          onClick={() => open && begin(open)}
          aria-keyshortcuts={shift ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
          onKeyDown={(e) => {
            if (!e.altKey || !shift || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            moveBy(e.key === 'ArrowLeft' ? -1 : 1)
          }}
        >
          <strong>{entry.title}</strong>
          {entry.detail && <span>{entry.detail}</span>}
          {entry.body && prefs.density !== 'compact' && <span>{entry.body}</span>}
        </button>
        {shift && (
          <button
            type="button"
            className="secondary"
            aria-label={'Move ' + entry.title}
            onClick={() => begin(shift)}
          >
            Move
          </button>
        )}
      </div>
    )
  }
  const lanes = groups.map((group) => ({
    ...group,
    rows: group.rows.filter(
      (entry) => !entry.completedAt || prefs.done !== 'week' || Date.now() - entry.completedAt < 604800000,
    ),
  }))
  const ready = (event: DragEvent, field: string) =>
    !busy &&
    event.dataTransfer.types.includes(channel) &&
    dragging.current?.fields[0]?.options?.some(([v]) => v === field)
  return (
    <section
      className={
        'claw-board' + (list ? ' list-mode' : '') + (prefs.density === 'compact' ? ' compact-mode' : '')
      }
    >
      <div className="claw-actions">
        <Select
          label="Board layout"
          value={prefs.layout}
          options={[
            ['columns', 'Columns'],
            ['list', 'List'],
          ]}
          change={(layout) => update({ layout })}
        />
        <Select
          label="Card density"
          value={prefs.density}
          options={[
            ['comfortable', 'Comfortable'],
            ['compact', 'Compact'],
          ]}
          change={(density) => update({ density })}
        />
        <Select
          label="Empty columns"
          value={prefs.empty}
          options={[
            ['collapse', 'Fold empty'],
            ['show', 'Show empty'],
            ['hide', 'Hide empty'],
          ]}
          change={(empty) => update({ empty })}
        />
        {groups.some((g) => g.lane?.target === 'done') && (
          <Select
            label="Completed cards"
            value={prefs.done}
            options={[
              ['all', 'All completed'],
              ['week', 'Done this week'],
            ]}
            change={(done) => update({ done })}
          />
        )}
      </div>
      <div className="claw-lanes" tabIndex={list ? undefined : 0} role="region" aria-label="Board columns">
        {lanes.map((group) => {
          const id = group.lane!.target
          if (!group.rows.length && prefs.empty === 'hide') return null
          const folded = !group.rows.length && prefs.empty === 'collapse' && !list
          return (
            <section
              aria-label={group.title}
              key={id}
              className={'claw-lane' + (folded ? ' folded' : '') + (target === id ? ' drop-here' : '')}
              onDragOver={(e) => {
                if (ready(e, id)) {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  over(id)
                }
              }}
              onDragLeave={(e) => {
                if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) over('')
              }}
              onDrop={(e) => {
                if (!ready(e, id) || !dragging.current) return
                e.preventDefault()
                const action = dragging.current
                dragging.current = undefined
                over('')
                move(action, id)
              }}
            >
              <h4>
                {group.title} · {group.rows.length}
              </h4>
              {!folded && group.lane!.detail && <p>{group.lane!.detail}</p>}
              {group.rows.map(card)}
            </section>
          )
        })}
      </div>
      {!lanes.some((g) => g.rows.length > 0) && (
        <p className="agent-note">No matching items on this board.</p>
      )}
    </section>
  )
}
