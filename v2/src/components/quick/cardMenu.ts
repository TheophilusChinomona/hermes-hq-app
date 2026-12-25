import {
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Layers,
  MinusCircle,
  SlidersHorizontal,
} from 'lucide-react'
import { uiText } from '../../shared/localization'
import {
  liveKinds,
  quickPageOf,
  quickSizes,
  sizeChoices,
  sizeOf,
  type QuickAction,
  type QuickBoard,
  type QuickSize,
} from '../../shared/quickActions'
import { menuGroups, type Action } from '../ui'

export type CardCommands = {
  open: () => void
  toggle: () => void
  resize: (size: QuickSize) => void
  shorten: (short: boolean) => void
  edit: () => void
  duplicate: () => void
  move: (page: string) => void
  remove: () => void
}

/** The same groups and order as holding a card on the iPhone and iPad. */
export function cardMenu(a: QuickAction, board: QuickBoard, run: CardCommands, canOpen: boolean): Action[] {
  const live = liveKinds.has(a.kind)
  const edit: Action = { label: uiText('Edit…'), icon: SlidersHorizontal, action: run.edit }
  const remove: Action = {
    label: uiText(a.kind === 'dashboard-tile' ? 'Remove from Favorites' : 'Remove'),
    icon: MinusCircle,
    danger: true,
    action: run.remove,
  }
  if (a.unreadable) return [edit, remove]
  if (a.kind === 'section')
    return menuGroups(
      [
        {
          label: uiText(a.collapsed ? 'Expand Section' : 'Collapse Section'),
          icon: a.collapsed ? ChevronDown : ChevronUp,
          action: run.toggle,
        },
      ],
      [edit, remove],
    )
  const page = quickPageOf(board, a)
  const size = sizeOf(a)
  return menuGroups(
    live ? [{ label: uiText('Open'), icon: ExternalLink, disabled: !canOpen, action: run.open }] : [],
    sizeChoices(a.kind).map((choice) => ({
      label: uiText(quickSizes[choice]),
      choice: 'radio',
      checked: choice === size,
      action: () => run.resize(choice),
    })),
    live
      ? []
      : [false, true].map((short) => ({
          label: uiText(short ? 'Short' : 'Tall'),
          choice: 'radio',
          checked: !!a.short === short,
          action: () => run.shorten(short),
        })),
    [
      edit,
      { label: uiText('Duplicate'), icon: Copy, action: run.duplicate },
      ...(board.pages.length > 1
        ? [
            {
              label: uiText('Move to Page'),
              icon: Layers,
              sub: board.pages.map((p): Action => ({
                label: p.name,
                choice: 'radio',
                checked: p.id === page,
                action: () => run.move(p.id),
              })),
            },
          ]
        : []),
      remove,
    ],
  )
}
