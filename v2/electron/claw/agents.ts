import { isDeepStrictEqual } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { record } from '../../src/shared/identity'
import {
  at,
  label,
  longField,
  parts,
  rows,
  safe,
  text,
  textField,
  toggle,
  type Data,
  type Values,
} from './fields'
import { row, screen, type Page } from './page'
import { catalog, modelPair, modelSelection } from './models'
import { agentFiles } from './agentFiles'
import { schedules } from './schedules'
import { decoded, picture } from './transfers'

const validId = (id: string) =>
  /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) && !Object.hasOwn(Object.prototype, id)
const nameOf = (agent: Data) => text(at(agent, 'identity', 'name')) || label(agent, 'name', 'id')
const summary = (agent: Data) => [
  agent.id,
  agent.kind,
  agent.name,
  agent.workspace,
  agent.identity,
  agent.model,
  agent.agentRuntime,
]
async function roster(p: Page) {
  const r = await p.call('agents.list')
  const agents = rows(r.agents).filter((a) => validId(text(a.id)) && a.kind !== 'system')
  return { agents, primary: text(r.defaultId) || 'main' }
}
// Some gateways acknowledge the configuration write before reloading
// their roster. Retry only the read, never the create or delete request.
async function observed(p: Page, id: string, present: boolean, workspace?: string) {
  try {
    for (const wait of [0, 80, 180, 350, 650]) {
      if (wait) await delay(wait, undefined, { signal: p.signal })
      const { agents } = await roster(p)
      const matches = agents.filter(a => a.id === id)
      if (!present && !matches.length) return true
      if (matches.length > 1) return false
      if (present && matches.length)
        return !workspace || !matches[0].workspace || matches[0].workspace === workspace
    }
  } catch {
    // The write was already accepted. Leave recovery to a fresh inspection.
  }
  return false
}
async function verify(p: Page, agent: Data, removing = false) {
  const { agents, primary } = await roster(p)
  const matches = agents.filter((a) => a.id === agent.id)
  if (matches.length !== 1 || !isDeepStrictEqual(summary(matches[0]), summary(agent)))
    throw Error('This agent changed. Refresh the agent list.')
  if (
    removing &&
    (agents.length < 2 ||
      agent.id === primary ||
      agent.id === p.profile ||
      p.wire.busyAgent?.(text(agent.id)))
  )
    throw Error('Choose a different, inactive agent. The default and selected agents must stay available.')
}
function create(p: Page) {
  return p.edit(
    'Create agent',
    'agents.create',
    [
      textField('name', 'Agent name', '', false, 'Use letters, numbers, dashes and underscores.'),
      textField(
        'workspace',
        'Workspace folder',
        '',
        true,
        'A path on the gateway. Leave empty to use its default.',
      ),
      textField('model', 'Model', '', true, 'Use provider/model.'),
      textField('emoji', 'Emoji', '', true),
      ...(p.can('agents.files.set', 'admin') && p.can('agents.files.get')
        ? [
            longField(
              'soul',
              'Instructions for SOUL.md',
              '',
              true,
              'Only written if the new agent has no existing instructions.',
              160000,
            ),
          ]
        : []),
    ],
    'Create a shared agent on this gateway. The current conversation and profile will stay selected.',
    async (v) => {
      const before = await roster(p)
      if (before.agents.some((a) => text(a.id).toLowerCase() === v.name.toLowerCase()))
        throw Error('This gateway already has an agent with that name.')
      const params: Data = { name: v.name }
      for (const key of ['model', 'emoji', 'workspace']) if (v[key]) params[key] = v[key]
      const response = await p.call('agents.create', params, 'admin', 40000)
      const id = label(response, 'agentId', 'id') || v.name
      const ready = validId(id) && id.toLowerCase() === v.name.toLowerCase() &&
        !before.agents.some(a => a.id === id) && await observed(p, id, true, v.workspace)
      p.wire.changedAgent?.()
      if (!ready)
        return 'Creation requested. Refresh the agent list before trying again. No instructions were added.'
      const notice = 'Created @' + safe(id) + '.'
      if (!v.soul?.trim()) return notice
      try {
        const old = await p.call('agents.files.get', { agentId: id, name: 'SOUL.md' })
        const file = record(old.file ?? old)
        if (
          (old.agentId && old.agentId !== id) ||
          (file.agentId && file.agentId !== id) ||
          (file.name && file.name !== 'SOUL.md') ||
          file.missing !== true ||
          file.content
        )
          throw Error()
        await p.call(
          'agents.files.set',
          { agentId: id, name: 'SOUL.md', expectedMissing: true, content: v.soul },
          'admin',
        )
        return notice + ' Instructions saved.'
      } catch {
        return (
          notice +
          ' Check SOUL.md in Manage agent files before adding instructions. Existing files are preserved.'
        )
      }
    },
    {
      sensitive: true,
      validate: (v) => {
        if (!validId(v.name))
          throw Error('Use an agent name beginning with a letter or number, up to 128 characters.')
      },
    },
  )
}
export const avatarOf = (identity: Data) =>
  [identity.avatar, identity.avatarUrl].find(
    (s): s is string =>
      typeof s === 'string' &&
      s.length < 3 * 1024 * 1024 &&
      /^data:image\/(jpeg|png|gif|webp);base64,[a-z0-9+/]+=*$/i.test(s),
  )
async function identity(p: Page, agent: Data) {
  const info = await p.optional('agent.identity.get', { agentId: agent.id })
  if (info?.agentId && info.agentId !== agent.id)
    throw Error('The gateway returned another agent’s identity.')
  return info ?? record(agent.identity)
}
async function imageControls(p: Page, agent: Data) {
  const agentId = text(agent.id)
  const info = await identity(p, agent)
  const image = avatarOf(info)
  const change = async (avatar: string) => {
    await verify(p, agent)
    const fresh = await identity(p, agent)
    if (avatarOf(fresh) !== image) throw Error('The photo changed. Refresh this agent.')
    const result = await p.call('agents.update', { agentId, avatar }, 'admin')
    if (result.agentId && result.agentId !== agentId)
      throw Error('The gateway did not confirm this agent’s photo.')
    p.wire.changedAgent?.()
    return 'Agent photo updated.'
  }
  const emoji = Array.from(text(info.emoji) || text(info.name) || agentId)[0]
  p.group('Gateway photo', [
    row(
      image ? 'Agent photo' : 'No shared photo',
      '@' + agentId,
      !!image &&
        !!p.host.picture &&
        p.edit(
          'View photo',
          'agents.list',
          [],
          'View this agent’s photo in a private window.',
          async () => {
            await picture(p, 'Agent photo', decoded(image.slice(image.indexOf(',') + 1)))
            return 'Photo opened.'
          },
          { grant: 'read' },
        ),
      !!p.host.avatar &&
        p.edit(
          'Choose photo',
          'agents.update',
          [],
          'Select a picture to share with everyone who sees @' + agentId + ' on this gateway.',
          async () => {
            const b64 = await p.host.avatar!()
            if (!b64) return 'No photo selected.'
            return change('data:image/jpeg;base64,' + b64)
          },
          { sensitive: true },
        ),
      !!image &&
        p.edit(
          'Remove photo',
          'agents.update',
          [],
          'Replace the shared photo of @' + agentId + ' with a text avatar.',
          () => change(/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(emoji) ? emoji : agentId[0]),
          { danger: true },
        ),
    ),
  ])
}
async function changeModel(p: Page, agent: Data, model: string, runtime?: string) {
  await verify(p, agent)
  const result = await p.call('agents.update', {
    agentId: agent.id, model, ...(runtime ? { agentRuntime: runtime } : {}),
  }, 'admin')
  if (result.agentId !== undefined && result.agentId !== agent.id)
    throw Error('OpenClaw returned a different Bot. Refresh to check the model.')
  p.wire.changedAgent?.()
  return 'Agent model updated.'
}

// The common picker gets exactly one scoped action. The roster snapshot stays
// in the main process and is verified again after the user confirms.
export async function botModel(p: Page) {
  p.assert('agents.update', 'admin')
  p.assert('models.list', 'read')
  const { agents } = await roster(p)
  const matches = agents.filter((a) => a.id === p.profile)
  if (matches.length !== 1) throw Error('Reopen Bot Info and choose an available Bot.')
  const agent = matches[0]
  const current = modelPair(agent.model)
  const edit = p.edit(
    'Change default model',
    'agents.update',
    [textField('provider', 'Provider', current.provider), textField('model', 'Model', current.model)],
    'Change the shared default for @' + p.profile + '. Existing chat overrides will stay in place.',
    async ({ provider, model }) => {
      const data = await p.call('models.list', { agentId: p.profile, includeDetails: true })
      const choice = modelSelection(catalog(data, current), model, provider)
      return changeModel(p, agent, choice.model)
    },
  )
  p.group('Model', [row(nameOf(agent), '@' + p.profile, edit)])
}

function profile(agentId: string) {
  return screen('Gateway agent', async (p) => {
    p.watch('agents.changed')
    const { agents, primary } = await roster(p)
    const agent = agents.find((a) => a.id === agentId)
    if (!agent) throw Error('This agent is no longer available.')
    const model = text(at(agent, 'model', 'primary')) || text(agent.model)
    p.group('Agent', [
      {
        ...row(
        nameOf(agent),
        parts('@' + agentId, agentId === primary ? 'Default' : '', model, agent.agentRuntime),
        p.link(
          'Identity and files',
          screen('Agent files', (next) => agentFiles(next, agentId)),
        ),
        p.can('cron.list') &&
          p.link(
            'Scheduled jobs',
            screen('Scheduled jobs', (next) => schedules(next, agentId)),
          ),
        p.edit(
          'Change model',
          'agents.update',
          [
            textField('model', 'Model', model, false, 'Use provider/model.'),
            textField('runtime', 'Agent runtime', agent.agentRuntime, true),
          ],
          'Change the shared model settings for @' + agentId + '.',
          (v: Values) => changeModel(p, agent, v.model, v.runtime),
        ),
        ),
        bot: agentId,
      },
    ])
    await p.part('Gateway photo', () => imageControls(p, agent))
    if (
      agents.length > 1 &&
      agentId !== primary &&
      agentId !== p.profile &&
      p.can('agents.delete', 'admin')
    ) {
      p.group('Remove agent', [
        row(
          '@' + agentId,
          agent.workspace ? text(agent.workspace) : 'The gateway may also remove associated bindings.',
          p.edit(
            'Delete agent',
            'agents.delete',
            [
              textField('confirm', 'Type the agent ID', '', false, agentId),
              toggle('files', 'Also remove workspace files'),
            ],
            'Remove @' + agentId + ' from this gateway. Removing files is permanent.',
            async (v) => {
              await verify(p, agent, true)
              const result = await p.call(
                'agents.delete',
                { agentId, deleteFiles: v.files === 'true' },
                'admin',
              )
              const removed = await observed(p, agentId, false)
              p.wire.changedAgent?.()
              const warning =
                result.failed === true ||
                result.purgeFailed === true ||
                [result.failed, result.purgeFailed].some((a) => Array.isArray(a) && a.length)
              return {
                notice: warning
                  ? 'Some items could not be removed. Review the agent and files on the gateway.'
                  : removed ? 'Agent removed.' : 'Removal requested. Refresh the agent list to check the result.',
                next: 'back',
              }
            },
            {
              danger: true,
              validate: (v) => {
                if (v.confirm !== agentId) throw Error('Enter the exact agent ID to continue.')
              },
            },
          ),
        ),
      ])
    }
  })
}

export async function agentManager(p: Page) {
  p.watch('agents.changed')
  const { agents, primary } = await roster(p)
  p.group('Gateway agents', [
    p.can('agents.create', 'admin') && row('New agent', 'Create a Bot on this OpenClaw gateway.', create(p)),
    ...agents.map((a) => ({
      ...row(
        nameOf(a),
        parts('@' + text(a.id), at(a, 'model', 'primary') || a.model),
        p.link('Manage agent', profile(text(a.id))),
      ),
      bot: text(a.id),
      status: a.id === primary ? { label: 'Default' } : a.id === p.profile ? { label: 'Selected' } : undefined,
    })),
  ])
}
