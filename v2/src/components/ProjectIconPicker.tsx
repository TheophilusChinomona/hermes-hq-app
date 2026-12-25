import { uiText } from '../shared/localization'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { projectIcons, projectStyles, styleNames, type ProjectStyle } from '../icons/projects'
import { record, string } from '../shared/identity'
import { projectEmoji } from '../shared/projectChats'
import { get, useHQ } from '../store'
import { ProjectGlyph } from './ProjectGlyph'
import { colors, ProjectLook, sessionColor } from './SessionMarks'
import { saveView } from './SessionView'
import { Dialog, Row, Select } from './ui'

// A project that is not made yet keeps its look with the form.
export type LookDraft = { look: Record<string, unknown>; change: (look: Record<string, unknown>) => void }

/** Saves the look chosen before the project existed. */
export function saveNewLook(key: string, look: Record<string, unknown>) {
  const chosen = Object.fromEntries(Object.entries(look).filter(([, value]) => value !== undefined))
  if (Object.keys(chosen).length) saveView({ projectLooks: { ...record(get().prefs.sessionPrefs.projectLooks), [key]: chosen } })
}

function useProjectIcon(id: string, draft?: LookDraft) {
  const saved = useHQ((s) => record(s.prefs.sessionPrefs.projectLooks)[id])
  const look = draft?.look ?? record(saved)
  function update(change: Record<string, unknown>) {
    if (draft) return draft.change({ ...draft.look, ...change })
    const looks = record(get().prefs.sessionPrefs.projectLooks)
    saveView({ projectLooks: { ...looks, [id]: { ...record(looks[id]), ...change } } })
  }
  const emoji = string(look.emoji)
  const symbol = string(look.symbol)
  const style = emoji ? 'Emoji' : projectIcons.get(symbol)?.style ?? 'Outline'
  return {
    emoji, symbol, style, color: look.color,
    changeColor: (value: string) => update({ color: value ? Number(value) : undefined }),
    changeIcon: (choice: string, kind: ProjectStyle) => update({
      emoji: kind === 'Emoji' && choice ? choice : undefined,
      symbol: kind !== 'Emoji' && choice ? choice : undefined,
    }),
  }
}

function ProjectColor({ id, draft }: { id: string; draft?: LookDraft }) {
  const { color, changeColor } = useProjectIcon(id, draft)
  return (
    <Select label={uiText("Project color")} value={typeof color === 'number' ? String(color) : ''}
      options={[['', uiText("No color")], ...colors.map((c, i) => [String(i), c] as [string, string])]}
      change={changeColor} />
  )
}

function CustomEmoji({ id, draft }: { id: string; draft?: LookDraft }) {
  const { emoji, changeIcon } = useProjectIcon(id, draft)
  return (
    <Row right={
      <input className="field project-emoji" aria-label={uiText("Custom project emoji")} size={4} maxLength={64}
        value={emoji} onChange={(e) => changeIcon(projectEmoji(e.target.value, emoji), 'Emoji')} />
    }>{uiText("Custom emoji")}</Row>
  )
}

// One tab stop per grid. Arrow keys explore without changing the project.
function Choices({ label, items, selected, render, choose, styles = false }: {
  label: string
  items: { name: string; label: string }[]
  selected: string
  render: (name: string) => ReactNode
  choose: (name: string) => void
  styles?: boolean
}) {
  const [focus, setFocus] = useState(() => items.find((item) => item.name === selected)?.name ?? items[0].name)
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const grid = event.currentTarget
    const buttons = Array.from(grid.querySelectorAll('button'))
    const index = buttons.indexOf(event.target as HTMLButtonElement)
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length
    const next: Record<string, number> = {
      ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - columns,
      ArrowDown: index + columns, Home: 0, End: buttons.length - 1,
    }
    if (!Object.hasOwn(next, event.key)) return
    event.preventDefault()
    event.stopPropagation()
    buttons[next[event.key]]?.focus()
  }
  return (
    <div role="group" aria-label={label} className={styles ? 'project-styles' : 'project-icons'} onKeyDown={move}>
      {items.map((item) => (
        <button type="button" key={item.name} title={item.label} aria-label={item.label}
          aria-pressed={item.name === selected} tabIndex={focus === item.name ? 0 : -1}
          data-focus={styles && selected === item.name ? '' : undefined}
          onFocus={() => setFocus(item.name)} onClick={() => choose(item.name)}>
          {render(item.name)}
        </button>
      ))}
    </div>
  )
}

type Project = { id: string; name: string }

export function ProjectIconPicker({ id, name, draft, close }: Project & { draft?: LookDraft; close: () => void }) {
  const icon = useProjectIcon(id, draft)
  const selected = icon.emoji || icon.symbol
  const [style, browse] = useState<ProjectStyle>(icon.style)
  return (
    <Dialog header label={uiText("Project icon")} className="project-icon-picker" onClose={close}>
      <div className="dialog-body">
        <div className="project-icon-preview">
          <ProjectLook id={id} look={draft?.look} />
          <strong className="ellipsis" title={name}>{name}</strong>
          <ProjectColor id={id} draft={draft} />
          <button type="button" className="secondary" disabled={!selected}
            onClick={() => icon.changeIcon('', style)}>{uiText("Use folder")}</button>
        </div>
        <Choices styles label={uiText("Icon style")} items={styleNames.map((name) => ({ name, label: name }))}
          selected={style} choose={(name) => browse(name as ProjectStyle)}
          render={(name) => <>
            <ProjectGlyph name={name === 'Emoji' ? '⭐' : projectStyles[name as ProjectStyle][0].name} />
            {name}
          </>} />
        <div style={{ color: sessionColor(icon.color) }}>
          <Choices key={style} label={uiText("Project icons")} items={projectStyles[style]} selected={selected}
            render={(name) => <ProjectGlyph name={name} />}
            choose={(name) => icon.changeIcon(name === selected ? '' : name, style)} />
        </div>
        {style === 'Emoji' && <CustomEmoji id={id} draft={draft} />}
      </div>
    </Dialog>
  )
}

export function ProjectIconButton({ id, name, row = false }: Project & { row?: boolean }) {
  const [open, show] = useState(false)
  return <>
    {row ? (
      <Row label={uiText("Project icon")} leading={<ProjectLook id={id} />} action={() => show(true)}>{uiText("Project icon")}</Row>
    ) : (
      <button type="button" className="icon-button project-icon-edit" aria-label={uiText("Change project icon")}
        title={uiText("Change project icon")} aria-haspopup="dialog" onClick={() => show(true)}>
        <ProjectLook id={id} />
      </button>
    )}
    {open && <ProjectIconPicker id={id} name={name} close={() => show(false)} />}
  </>
}

/** The look of a project that is about to be made. */
export function NewProjectLook({ name, draft }: { name: string; draft: LookDraft }) {
  const [open, show] = useState(false)
  return <>
    <Row leading={<ProjectLook id="" look={draft.look} />} action={() => show(true)}>{uiText("Icon and color…")}</Row>
    {open && <ProjectIconPicker id="" name={name.trim() || uiText("New project")} draft={draft} close={() => show(false)} />}
  </>
}

export function ProjectAppearance({ id, name }: Project) {
  return <>
    <ProjectIconButton id={id} name={name} row />
    <CustomEmoji id={id} />
    <Row right={<ProjectColor id={id} />}>{uiText("Color")}</Row>
  </>
}
