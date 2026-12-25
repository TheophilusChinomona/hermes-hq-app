// The four starter layouts of the iPhone, card for card.
import { createAction, resizeAction, type QuickAction, type QuickKind, type QuickSize } from './quickActions'

export const favoriteLayouts = {
  commandCenter: {
    title: 'Command Center',
    detail: 'Needs You, Today’s tasks, live bot, quick strip, and status.',
  },
  dailyFocus: { title: 'Daily Focus', detail: 'Today’s tasks, active goal, quick capture, and voice.' },
  voiceFirst: { title: 'Voice & Capture', detail: 'One-tap Memo, Talk, Quick Ask, and Add Task.' },
  builderOps: { title: 'Builder & Ops', detail: 'Gateway, Usage, Active Now, Upcoming Jobs, and Kanban.' },
} as const
export type FavoriteLayout = keyof typeof favoriteLayouts
type Target = {
  page: string
  bot?: { id: string; name: string }
  goal?: { id: string; title: string }
  gatewayId?: string
}

export function layoutCards(layout: FavoriteLayout, { page, bot, goal, gatewayId }: Target): QuickAction[] {
  const card = (
    kind: QuickKind,
    name: string,
    size: QuickSize,
    extra: Partial<QuickAction> = {},
  ): QuickAction => {
    const { size: _, ...base } = createAction(kind, page, '')
    return {
      ...resizeAction({ ...base, bot: undefined, short: false }, size),
      name,
      ...(gatewayId ? { gatewayId } : {}),
      ...extra,
    }
  }
  const own = (kind: QuickKind, name: string, size: QuickSize, extra: Partial<QuickAction> = {}) =>
    card(kind, name, size, { bot: bot?.id, botName: bot?.name, ...extra })
  const today = (size: QuickSize) =>
    card('tasks', 'Today', size, { taskView: 'today', taskViewName: 'Today' })
  const usage = card('usage', 'Usage', 'small', { days: 7 })
  const needsYou = card('needs-you', 'Needs You', 'wide')
  switch (layout) {
    case 'commandCenter':
      return [
        ...(bot
          ? [
              own('memo', 'Memo', 'mini'),
              own('talk', 'Talk', 'mini'),
              own('quick-ask', 'Ask', 'mini', { flag: true }),
              card('add-task', 'Task', 'mini', { symbol: 'plus.circle.fill' }),
            ]
          : []),
        needsYou,
        today('wide'),
        ...(bot ? [own('bot-card', bot.name, 'wide')] : []),
        card('gateway-status', 'Gateway', 'small'),
        usage,
      ]
    case 'dailyFocus':
      return [
        today('large'),
        ...(goal ? [card('goal', goal.title, 'wide', { goalId: goal.id, goalName: goal.title })] : []),
        needsYou,
        card('add-task', 'Add Task', 'small'),
        bot ? own('memo', 'Memo', 'small') : card('search', 'Search Chats', 'small'),
      ]
    case 'voiceFirst':
      return [
        ...(bot
          ? [
              own('memo', 'Voice Memo', 'small'),
              own('talk', 'Talk', 'small'),
              own('quick-ask', 'Quick Ask', 'wide', { flag: true }),
              own('new-chat', 'New Chat', 'wide', { flag: true }),
              own('bot-card', bot.name, 'wide'),
            ]
          : []),
        card('add-task', 'Add Task', 'small'),
        card('search', 'Search Chats', 'small'),
      ]
    case 'builderOps':
      return [
        card('gateway-status', 'Gateway', 'small'),
        usage,
        card('active-runs', 'Active Now', 'wide'),
        card('job-card', 'Upcoming Jobs', 'wide'),
        card('kanban', 'Kanban', 'wide'),
        card('page', 'Terminal', 'small', {
          symbol: 'apple.terminal.fill',
          color: 'gray',
          page: 'terminal',
          pageName: 'Terminal',
        }),
        card('page', 'Changes', 'small', {
          symbol: 'plus.forwardslash.minus',
          color: 'green',
          page: 'review',
          pageName: 'Changes',
        }),
      ]
  }
}
