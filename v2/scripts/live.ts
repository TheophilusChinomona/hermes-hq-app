import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { Hermes } from '../electron/gateway'
import { agentOperations } from '../electron/agent'
import { localSource } from '../electron/connection'
import { Files } from '../electron/files'
const app = new Hermes(new Files(tmpdir()), () => {})
try {
  const roster = await app.roster({})
  assert(
    roster.find((b) => b.id === 'default'),
    'Missing default profile',
  )
  console.log('Connected through local Hermes. Profiles:', roster.length)
  const groups = (await app.rpc('default', 'groups.capabilities', {})) as {
    driver: boolean
    seatable_profiles?: string[]
    methods: string[]
  }
  console.log(
    'Group driver:',
    groups.driver,
    'Available local members:',
    groups.seatable_profiles?.length,
    'group files:',
    groups.methods.includes('groups.attachment.upload'),
    groups.methods.includes('groups.attachment.download'),
  )
  const seen = new Set<string>()
  for (const bot of roster) {
    const start = Date.now()
    const preview = await app.preview(bot.id)
    if (preview.session) {
      const key = bot.id + ':' + preview.session
      assert(!seen.has(key))
      seen.add(key)
    }
    console.log(
      'Profile',
      roster.indexOf(bot) + 1,
      'main chat',
      !!preview.session,
      'has preview',
      !!preview.preview,
      Date.now() - start + 'ms',
    )
  }
  const chat = await app.open({ profile: 'default' })
  assert(!chat.readonly, chat.readonly)
  if (chat.sid && chat.next) {
    const more = await app.page('default', chat.sid, chat.next)
    assert(!more.rows.some((m) => chat.rows.some((c) => c.id === m.id)), 'repeated message while paging')
    console.log('Loaded earlier history:', more.rows.length)
  }
  console.log('Default conversation:', chat.rows.length, 'rows,', chat.prompts.length, 'pending requests')
  if (localSource()) {
    const ops = agentOperations(app.profiles)
    const profile = 'default'
    const settings = await ops.agentConfig({ profile })
    const restricted = settings.fields.filter((f) => !!f.disabled)
    assert(settings.fields.length > 900)
    assert(
      restricted
        .filter((f) => ['reference', 'protected', 'unknown'].includes(f.disabled || ''))
        .every((f) => !Object.hasOwn(f, 'value') && !Object.hasOwn(f, 'original')),
    )
    const commands = await ops.agentCommands({ profile })
    const keys = await ops.agentKeys({ profile })
    assert(keys.fields.every((f) => !Object.hasOwn(f, 'value') && !Object.hasOwn(f, 'redacted_value')))
    const platforms = await ops.agentChannels({ profile })
    const catalog = await app
      .client(profile)
      .request<{ pairs: string[][] }>('commands.catalog', { session_id: chat.sid })
    console.log('Installed Hermes coverage', {
      settings: settings.fields.length,
      inline: settings.fields.length - restricted.length,
      protected: restricted.filter((f) => f.disabled === 'protected').length,
      dedicated: restricted.filter((f) => f.disabled === 'special').length,
      environmentVariables: keys.fields.length,
      channelTypes: platforms.items.length,
      optional: platforms.optional.length,
      channelFields: platforms.items.reduce((sum, c) => sum + c.fields.length, 0),
      consoleCommands: commands.length,
      chatCommands: catalog.pairs.length,
    })
  }
  console.log('No prompts submitted or settings changed.')
} finally {
  app.close()
}
