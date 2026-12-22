import { uiText } from '../../shared/localization'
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
  const [saved, setSaved] = useState(() => ({ key, prefs: read(key) }))
  const prefs = saved.key === key ? saved.prefs : read(key)
  const [target, over] = useState('')
  const dragging = useRef<ClawAction | undefined>(undefined)
  function update(changes: Partial<Prefs>) {
    const next = { ...prefs, ...changes }
    setSaved({ key, prefs: next })
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {}
  }
  const list = prefs.layout === 'list'
  const lanes = groups.map((group) => ({
    ...group,
    rows: group.rows.filter(
      (entry) => !entry.completedAt || prefs.done !== 'week' || Date.now() - entry.completedAt < 604800000,
    ),
  }))
  const visibleLanes = lanes.filter((group) => group.rows.length || prefs.empty !== 'hide')
  function card(entry: ClawRow, i: number) {
    const open = entry.actions?.[0],
      shift = entry.move
    const moveBy = (n: number) => {
      if (!shift || busy) return
      const source = visibleLanes.findIndex((g) => g.rows.includes(entry))
      if (source < 0) return
      const options = shift.fields[0]?.options
      for (let idx = source + n; idx >= 0 && idx < visibleLanes.length; idx += n) {
        const dest = visibleLanes[idx].lane?.target
        if (dest && (!options || options.some(([v]) => v === dest))) {
          move(shift, dest)
          return
        }
      }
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
            disabled={busy}
            aria-label={'Move ' + entry.title}
            onClick={() => begin(shift)}
          >
            {uiText("Move")}
          </button>
        )}
      </div>
    )
  }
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
          label={uiText("Board layout")}
          value={prefs.layout}
          options={[
            ['columns', uiText("Columns")],
            ['list', uiText("List")],
          ]}
          change={(layout) => update({ layout })}
        />
        <Select
          label={uiText("Card density")}
          value={prefs.density}
          options={[
            ['comfortable', uiText("Comfortable")],
            ['compact', uiText("Compact")],
          ]}
          change={(density) => update({ density })}
        />
        <Select
          label={uiText("Empty columns")}
          value={prefs.empty}
          options={[
            ['collapse', uiText("Fold empty")],
            ['show', uiText("Show empty")],
            ['hide', uiText("Hide empty")],
          ]}
          change={(empty) => update({ empty })}
        />
        {groups.some((g) => g.lane?.target === 'done') && (
          <Select
            label={uiText("Completed cards")}
            value={prefs.done}
            options={[
              ['all', uiText("All completed")],
              ['week', uiText("Done this week")],
            ]}
            change={(done) => update({ done })}
          />
        )}
      </div>
      <div className="claw-lanes" tabIndex={list ? undefined : 0} role="region" aria-label={uiText("Board columns")}>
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
        <p className="agent-note">{uiText("No matching items on this board.")}</p>
      )}
    </section>
  )
}
