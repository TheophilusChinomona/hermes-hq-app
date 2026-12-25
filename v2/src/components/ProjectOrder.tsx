import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, House, RotateCcw, Star } from 'lucide-react'
import { uiText } from '../shared/localization'
import { homeProject, manualOrder, mergedOrder, placedProjects } from '../shared/sessionProjects'
import { stringList } from '../shared/sync'
import { get, toggle, useHQ } from '../store'
import { ProjectLook } from './SessionMarks'
import { saveView } from './SessionView'
import { Button, Dialog, Row, Section } from './ui'

export type OrderedProject = { key: string; name: string; time: number }

// Moves stay inside Favorites or inside the rest. The whole order is saved, so
// a project that is not on the list right now keeps its place too.
export function ProjectOrder({ projects, close }: { projects: OrderedProject[]; close: () => void }) {
  const p = useHQ((s) => s.prefs.sessionPrefs)
  const order = stringList(p.projectOrder),
    favorites = new Set(stringList(p.favoriteProjects))
  const recent = placedProjects(
    projects.map((item) => ({ ...item, favorite: false, waiting: false })),
    [],
    [],
  )
  const items = manualOrder(recent, (item) => item.key, order)
  const starred = items.filter((item) => favorites.has(item.key)),
    others = items.filter((item) => !favorites.has(item.key))
  const [dragged, drag] = useState('')
  const [over, hover] = useState('')
  function place(lane: OrderedProject[], from: number, to: number) {
    if (from < 0 || to < 0 || to >= lane.length || from === to) return
    const moved = lane.slice()
    moved.splice(to, 0, ...moved.splice(from, 1))
    const members = new Set(lane.map((item) => item.key))
    let next = 0
    const keys = items.map((item) => (members.has(item.key) ? moved[next++].key : item.key))
    saveView({ projectOrder: mergedOrder(stringList(get().prefs.sessionPrefs.projectOrder), keys) })
  }
  const rows = (lane: OrderedProject[]) =>
    lane.map(({ key, name }, index) => {
      const from = lane.findIndex((item) => item.key === dragged)
      const favorite = favorites.has(key)
      return (
        <div
          className="project-pick"
          key={key}
          data-order={key}
          draggable
          data-drop={
            over === key && from >= 0 && from !== index ? (from < index ? 'after' : 'before') : undefined
          }
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-hq-project', key)
            e.dataTransfer.effectAllowed = 'move'
            drag(key)
          }}
          onDragOver={(e) => {
            if (from >= 0) {
              e.preventDefault()
              hover(key)
            }
          }}
          onDragEnd={() => {
            drag('')
            hover('')
          }}
          onDrop={(e) => {
            if (from >= 0) {
              e.preventDefault()
              place(lane, from, index)
            }
            drag('')
            hover('')
          }}
        >
          <GripVertical size={15} className="project-grip" aria-hidden />
          <Row leading={key === homeProject ? <House size={18} /> : <ProjectLook id={key} />}>{name}</Row>
          <Button
            plain
            size={15}
            icon={ArrowUp}
            label={uiText('Move up') + ': ' + name}
            disabled={!index}
            onClick={() => place(lane, index, index - 1)}
          />
          <Button
            plain
            size={15}
            icon={ArrowDown}
            label={uiText('Move down') + ': ' + name}
            disabled={index === lane.length - 1}
            onClick={() => place(lane, index, index + 1)}
          />
          <Button
            plain
            size={15}
            icon={Star}
            className="command-star"
            aria-pressed={favorite}
            label={(favorite ? uiText('Unfavorite') : uiText('Favorite')) + ' ' + name}
            onClick={() =>
              saveView({
                favoriteProjects: toggle(stringList(get().prefs.sessionPrefs.favoriteProjects), key),
              })
            }
          />
        </div>
      )
    })
  return (
    <Dialog header onClose={close} label={uiText('Reorder projects')}>
      <div className="dialog-body move-list project-picks">
        {starred.length > 0 && <Section title={uiText('Favorites')}>{rows(starred)}</Section>}
        {others.length > 0 && (
          <Section title={starred.length > 0 ? uiText('Projects') : undefined}>{rows(others)}</Section>
        )}
        <p>
          {uiText(
            'Drag a project by its handle to move it. A starred project is a Favorite and stays on top.',
          )}
        </p>
        {order.length > 0 && (
          <>
            <Section>
              <Row icon={RotateCcw} right={<></>} action={() => saveView({ projectOrder: [] })}>
                {uiText('Use default order')}
              </Row>
            </Section>
            <p>{uiText('The project with the newest chat first, Home last. Favorites stay on top.')}</p>
          </>
        )}
      </div>
    </Dialog>
  )
}
