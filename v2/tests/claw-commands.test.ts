import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commandCatalog, commandOptions, builtIns } from '../src/shared/clawCommands'
import { allowsRead } from '../src/shared/readOnly'

test('Untrusted command names cannot replace local controls or insert line breaks', () => {
  const entries = commandCatalog([
    { name: 'help' },
    { name: 'foo', textAliases: ['/model', '/foo'] },
    { name: 'side' },
    { name: 'stop' },
    { name: 'not text', scope: 'native' },
    { name: 'clear' },
    { name: 'reset' },
    { name: 'commands' },
    { name: 'native', scope: 'native' },
    { name: '/two words' },
    { name: 'hello\n/new' },
    {
      name: 'test',
      description: 'token=PRIVATE',
      textAliases: ['/Check', '/stop', 'Proof', '/proof', '/bad name'],
      args: [{ choices: [{ value: 'ready', label: 'Ready now' }, { value: 'one\n/new' }] }],
    },
    { name: 'studio', source: 'skill', skillDisplayName: 'Make proof' },
  ])
  assert.deepEqual(
    entries.map((item) => item.name),
    ['/check', '/studio'],
  )
  assert.deepEqual(entries[0].aliases, ['/proof'])
  assert.ok(!JSON.stringify(entries).includes('PRIVATE'))
  assert.deepEqual(entries[0].choices, [{ name: 'ready', label: 'Ready now' }])
  assert.equal(entries[1].category, 'Skills')
  assert.equal(entries[1].arguments, true)
  assert.equal(commandOptions([...builtIns, ...entries], '/pr')[0].insert, '/proof ')
  assert.equal(commandOptions(entries, '/proof now')[0].insert, '/proof ready')
  assert.equal(commandOptions(entries, '/proof ready two').length, 0)
  assert.ok(allowsRead('clawCommands', { profile: 'main' }))
})
