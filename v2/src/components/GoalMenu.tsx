import { useState, type MouseEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BadgeCheck,
  CirclePause,
  CirclePlay,
  RotateCcw,
  Trash2,
  Users,
  Wind,
} from 'lucide-react'
import { uiText } from '../shared/localization'
import type { ListedGoal } from '../shared/tasks'
import { useHQ } from '../store'
import { favoriteAction } from './favoriteAction'
import type { ApplyTaskChange } from './TaskTools'
import { Dialog, Menu, menuGroups, type Action, type MenuPoint } from './ui'

/** What the menu says after each choice. The same words as the iPhone. */
const told = {
  active: 'Goal active',
  paused: 'Paused. It waits under Someday.',
  achieved: 'Achieved',
  let_go: 'Let go. It stays under Let Go.',
}

// A goal's right-click menu. Deleting always asks first. Its tasks are kept, with no goal.
export function useGoalMenu({
  goals,
  busy,
  apply,
  open,
  team,
  move,
  gone,
}: {
  goals?: ListedGoal[]
  busy: boolean
  apply: ApplyTaskChange
  open: (goal: ListedGoal) => void
  /** Opens the goal at its Bots. Missing when the add-on has no goal teams. */
  team?: (goal: ListedGoal) => void
  /** The ways a goal can move in its group. */
  move?: (goal: ListedGoal) => { up?: () => void; down?: () => void }
  gone: () => void
}) {
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const [menu, show] = useState<{ id: string; at: MenuPoint }>()
  const [asked, ask] = useState<string>()
  const [deleting, wait] = useState(false)
  const goal = goals?.find((g) => g.id === asked)
  const close = () => ask(undefined)
  async function remove(id: string) {
    wait(true)
    try {
      if (
        await apply({ kind: 'deleteGoal', id }, uiText('Goal deleted'), uiText('Couldn’t delete the goal.'))
      )
        gone()
    } finally {
      // A failure is explained on the page behind the dialog.
      wait(false)
      close()
    }
  }
  const chosen = menu && goals?.find((g) => g.id === menu.id)
  function states(goal: ListedGoal): Action[] {
    const { status } = goal
    const to = (next: ListedGoal['status'], label: string, icon: Action['icon']): Action => ({
      label,
      icon,
      disabled: busy,
      action: () =>
        void apply(
          { kind: 'goalAnswer', task: { id: goal.id, rev: goal.rev }, fields: { status: next } },
          uiText(told[next]),
        ),
    })
    return [
      status === 'active'
        ? to('paused', uiText('Pause'), CirclePause)
        : status === 'paused'
          ? to('active', uiText('Resume'), CirclePlay)
          : to('active', uiText('Make Active Again'), RotateCcw),
      ...(status === 'achieved' ? [] : [to('achieved', uiText('Mark Achieved'), BadgeCheck)]),
      ...(status === 'let_go' ? [] : [to('let_go', uiText('Let It Go'), Wind)]),
    ]
  }
  const places = !readOnly && chosen ? move?.(chosen) : undefined
  const view = (
    <>
      {menu && chosen && (
        <Menu
          at={menu.at}
          close={() => show(undefined)}
          items={menuGroups(
            [
              { label: uiText('Open Goal'), icon: ArrowUpRight, action: () => open(chosen) },
              ...(readOnly || !team
                ? []
                : [
                    {
                      label: chosen.lead || chosen.helpers.length ? uiText('Bots…') : uiText('Add Bots…'),
                      icon: Users,
                      action: () => team(chosen),
                    },
                  ]),
              favoriteAction({ kind: 'goal', goal: chosen.id, name: chosen.title }),
            ],
            readOnly ? [] : states(chosen),
            [
              ...(places?.up
                ? [{ label: uiText('Move Up'), icon: ArrowUp, disabled: busy, action: places.up }]
                : []),
              ...(places?.down
                ? [{ label: uiText('Move Down'), icon: ArrowDown, disabled: busy, action: places.down }]
                : []),
            ],
            readOnly
              ? []
              : [
                  {
                    label: uiText('Delete Goal…'),
                    icon: Trash2,
                    danger: true,
                    disabled: busy,
                    action: () => ask(chosen.id),
                  },
                ],
          )}
        />
      )}
      {goal && (
        <Dialog
          label={uiText('Delete “%@”?').replace('%@', () => goal.title)}
          header
          onClose={deleting ? () => {} : close}
          footer={
            <>
              <button type="button" className="secondary" data-focus disabled={deleting} onClick={close}>
                {uiText('Cancel')}
              </button>
              <button
                type="button"
                className="secondary danger"
                disabled={deleting || busy}
                onClick={() => void remove(goal.id)}
              >
                {uiText('Delete Goal')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>{uiText('Its tasks stay on your list, with no goal.')}</p>
          </div>
        </Dialog>
      )}
    </>
  )
  return {
    view,
    ask: readOnly ? undefined : ask,
    context: (goal: ListedGoal) => (event: MouseEvent<HTMLElement>) => {
      event.preventDefault()
      show({ id: goal.id, at: { x: event.clientX, y: event.clientY } })
    },
  }
}
