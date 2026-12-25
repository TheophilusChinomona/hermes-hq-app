import { isRoomKey } from './identity'
import { createAction, resizeAction, type QuickAction, type QuickBoard, type QuickSize } from './quickActions'

/** Something a menu can put on Favorites. The cards are the ones the iPhone makes for the same items. */
export type FavoriteTarget =
  | { kind: 'bot'; bot: string; name: string }
  | { kind: 'group'; room: string; key?: string; name: string }
  | { kind: 'chat'; bot: string; botName: string; session: string; title: string }
  | { kind: 'job'; bot: string; job: string; name: string }
  | { kind: 'goal'; goal: string; name: string }
  | { kind: 'tile'; pin: string; name: string; size?: QuickSize }
  | { kind: 'tasks'; view: string; name: string }

/** The gateway in use, and the name the same gateway has on the iPhone when the two are paired. */
export type FavoriteScope = { gateway?: string; native?: string }

function sameTarget(tile: QuickAction, target: FavoriteTarget) {
  switch (target.kind) {
    case 'bot':
      return (tile.kind === 'bot-card' || tile.kind === 'open-chat') && tile.bot === target.bot
    case 'group':
      return (
        tile.kind === 'group-chat' &&
        !!tile.roomKey &&
        isRoomKey({ id: target.room, roomKey: target.key }, tile.roomKey)
      )
    case 'chat':
      return (
        tile.kind === 'chat-session' &&
        tile.sessionId === target.session &&
        (tile.bot || 'default') === target.bot
      )
    case 'job':
      return (
        (tile.kind === 'job-card' || tile.kind === 'run-job') && tile.job === target.bot + '|' + target.job
      )
    case 'goal':
      return tile.kind === 'goal' && tile.goalId === target.goal
    case 'tile':
      return tile.kind === 'dashboard-tile' && tile.pin === target.pin
    case 'tasks':
      return tile.kind === 'tasks' && (tile.taskView ?? 'today') === target.view
  }
}

/** The card for a target. A card made for another gateway is never the same item, even with the same id. */
export function findFavorite(board: QuickBoard, target: FavoriteTarget, { gateway, native }: FavoriteScope) {
  return board.tiles.find(
    (tile) =>
      !tile.unreadable &&
      sameTarget(tile, target) &&
      (!tile.gatewayId || tile.gatewayId === gateway || tile.gatewayId === native),
  )
}

function makeFavorite(target: FavoriteTarget): QuickAction {
  const { name } = target.kind === 'chat' ? { name: target.title } : target
  switch (target.kind) {
    case 'bot':
      return { ...resizeAction(createAction('bot-card', 'main', target.bot), 'wide'), name, botName: name }
    case 'group':
      return {
        ...createAction('group-chat', 'main', ''),
        name,
        roomKey: target.key || target.room,
        roomName: name,
      }
    case 'chat':
      return {
        ...createAction('chat-session', 'main', target.bot),
        name,
        bot: target.bot,
        botName: target.botName,
        sessionId: target.session,
        sessionTitle: name,
      }
    case 'job':
      return {
        ...resizeAction(createAction('job-card', 'main', target.bot), 'wide'),
        name,
        bot: undefined,
        job: target.bot + '|' + target.job,
        jobName: name,
      }
    case 'goal': {
      const title = name || 'Untitled Goal'
      return {
        ...resizeAction(createAction('goal', 'main', ''), 'wide'),
        name: title,
        goalId: target.goal,
        goalName: title,
      }
    }
    case 'tile':
      return {
        ...resizeAction(createAction('dashboard-tile', 'main', ''), target.size ?? 'small'),
        name,
        pin: target.pin,
        pinName: name,
      }
    case 'tasks':
      return {
        ...resizeAction(createAction('tasks', 'main', ''), 'wide'),
        name,
        taskView: target.view,
        taskViewName: name,
      }
  }
}

/** Adds a card to the page that is open in Favorites, or removes the card that is already there. */
export function toggleFavorite(
  board: QuickBoard,
  target: FavoriteTarget,
  scope: FavoriteScope,
  page = 'main',
) {
  const old = findFavorite(board, target, scope)
  if (old) return { added: false, board: { ...board, tiles: board.tiles.filter((tile) => tile !== old) } }
  const card = {
    ...makeFavorite(target),
    pageId: board.pages.some((p) => p.id === page) ? page : 'main',
    ...(scope.gateway ? { gatewayId: scope.gateway } : {}),
  }
  return { added: true, board: { ...board, tiles: [...board.tiles, card] } }
}
