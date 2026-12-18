import type { ProjectInfo } from '../../../vendor/hermes/gateway-contract.generated'
import { projectKey } from '../../shared/projectChats'
import type { QuickAction, QuickStep } from '../../shared/quickActions'
import type { Tile } from '../../shared/tiles'
import type { Bot } from '../../shared/types'

export function favoriteSize(a: QuickAction) {
  return a.size || (a.wide ? 'wide' : a.short ? 'mini' : 'small')
}

export function visibleFavoriteTile(pin: Tile, bots: Bot[], hidden: string[]) {
  return (
    bots.some((b) => b.id === pin.profile && !b.members && !b.hidden) &&
    !hidden.includes(JSON.stringify([pin.profile, pin.value]))
  )
}

export function gatewayIssue(action: QuickAction, current?: string, native?: string) {
  if (action.gatewayId && action.gatewayId !== current && action.gatewayId !== native)
    return 'Assigned to another gateway. Review a copy in Edit to use it here.'
}

// A copied Favorite is a new target. Never let a coincident handle, list, job
// or folder on this gateway inherit the original account's intent or consent.
export function copyForGateway(source: QuickAction, gatewayId: string): QuickAction {
  function reset<T extends QuickStep>(step: T) {
    return {
      ...step,
      bot: undefined,
      botName: undefined,
      job: undefined,
      jobName: undefined,
      pin: undefined,
      pinName: undefined,
    }
  }
  return {
    ...reset(source),
    id: crypto.randomUUID(),
    name: source.name + ' copy',
    gatewayId,
    project: undefined,
    projectId: undefined,
    projectName: undefined,
    goalId: undefined,
    goalName: undefined,
    roomKey: undefined,
    roomName: undefined,
    sessionId: undefined,
    sessionTitle: undefined,
    boardSlug: undefined,
    boardName: undefined,
    columnStatus: undefined,
    dashboardPageId: undefined,
    dashboardPageName: undefined,
    folderPath: undefined,
    folderName: undefined,
    promptId: undefined,
    ...(source.kind === 'prompt' ? { message: undefined } : {}),
    ...(source.taskView?.startsWith('list:') ? { taskView: undefined, taskViewName: undefined } : {}),
    steps: source.steps?.map(reset),
  }
}

// Native v1 stores a project folder key. Earlier desktop exports also use the
// project ID. Both must resolve uniquely in the selected Bot's own catalog.
export function favoriteProject(action: QuickAction, projects: ProjectInfo[]) {
  const { project, projectId, bot } = action
  if (!project && !projectId) return
  if (!bot || !project?.trim()) throw Error('Choose a project for this Bot in Edit.')
  const matches = projects.filter(
    (p) => (p.id === project || projectKey(p, bot) === project) && (!projectId || projectId === p.id),
  )
  if (matches.length !== 1 || !matches[0].id)
    throw Error('This project is missing or ambiguous for this Bot. Choose it again in Edit.')
  const row = matches[0]
  if (row.archived) throw Error('This project is archived. Restore it in Projects or choose another in Edit.')
  if (action.projectName && row.name !== action.projectName)
    throw Error('This project changed. Review the current project in Edit.')
  return { id: row.id, name: row.name, key: projectKey(row, bot) }
}

export type Delivery = 'stay' | 'open' | 'draft'
export function delivery(a: QuickAction): Delivery {
  // A prompt created in older desktop builds has no flag and opened a draft.
  if (a.draftOnly || (a.kind === 'prompt' && a.flag == null && a.draftOnly == null)) return 'draft'
  return a.flag ? 'open' : 'stay'
}

export function messageTemplate(a: QuickAction, snippets: { id: string; text: string }[]) {
  if (a.kind === 'prompt' && a.promptId) {
    const id = a.promptId.toLowerCase()
    const matches = snippets.filter((p) => p.id.toLowerCase() === id)
    if (matches.length !== 1 || !matches[0].text.trim())
      throw Error('This saved prompt is missing or empty. Choose a prompt in Edit.')
    return matches[0].text
  }
  if (!a.message?.trim()) throw Error('Enter a message in Edit.')
  return a.message
}

const variable = /\{\{([^{}\r\n]*)\}\}/g
export function messageFields(text: string) {
  return [...new Set(Array.from(text.matchAll(variable), (m) => m[1].trim()))]
}

export function fillMessage(text: string, values: Record<string, string>) {
  return text
    .replace(variable, (_, raw: string) => {
      const key = raw.trim()
      if (!key || !Object.hasOwn(values, key) || !values[key].trim())
        throw Error('Fill in each prompt field before continuing.')
      return values[key].trim()
    })
    .trim()
}

export type ReviewedMessage = { template: string; values: Record<string, string> }
export function reviewedText(
  a: QuickAction,
  snippets: { id: string; text: string }[],
  review?: ReviewedMessage,
) {
  const current = messageTemplate(a, snippets)
  if (review?.template !== current)
    throw Error('This message changed. Review the latest text before continuing.')
  return fillMessage(current, review.values)
}
