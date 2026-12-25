import { destinations } from '../workspace'

type Page = Exclude<keyof typeof destinations, 'skills'>
const fixed = ['sessions', 'tasks', 'inbox', 'jobs']

/** The page to open at launch: a chosen one, or the one left open last time. Anything unknown is Chat. */
export function startPlace(choice: unknown, last: unknown): Page | 'chat' {
  if (choice === 'last')
    return typeof last === 'string' && last !== 'skills' && Object.hasOwn(destinations, last)
      ? (last as Page)
      : 'chat'
  return typeof choice === 'string' && fixed.includes(choice) ? (choice as Page) : 'chat'
}
