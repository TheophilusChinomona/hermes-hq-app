import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fieldLabel, matchField, type AgentField } from '../src/shared/agent'
import { settingChoice, settingHelp, settingNames } from '../src/shared/hermesSettings'
import { fieldMatches, schemaIndex } from '../src/shared/settingsIndex'

test('newer Hermes settings have a clear name and help', () => {
  for (const key of Object.keys(settingNames)) {
    assert.equal(fieldLabel(key), settingNames[key])
    assert.ok(settingHelp[key], key)
  }
  assert.ok(matchField({ key: 'cron.proactive', description: '' } as AgentField, 'suggest jobs'))
  assert.equal(settingChoice({ key: 'compression.codex_responses_native' }, 'on'), 'On')
  assert.equal(settingChoice({ key: 'other' }, 'on'), undefined)
})

test('a setting the gateway does not report is not offered', () => {
  const fields = schemaIndex({ fields: { 'agent.max_turns': { type: 'number' } } })
  assert.deepEqual(fieldMatches(fields, 'offline'), [])
})

test('Codex compaction shows one choice and saves the string or a real boolean', () => {
  const out = execFileSync('python3', ['-c', `
import json, runpy
m = runpy.run_path('electron/agent.py')
show, save = m['switch_choice'], m['switch_value']
print(json.dumps([[show(v) for v in ('auto', True, False)], [save(v) for v in ('auto', 'on', 'off')]]))`], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(out), [['auto', 'on', 'off'], ['auto', true, false]])
})
