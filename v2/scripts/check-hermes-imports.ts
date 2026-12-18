/** End-to-end imports through the real gateway, using only this run's disposable HOME. */
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Hermes } from '../electron/gateway'
import type {
  SessionForeignListResult,
  SessionForeignPreviewResult,
  SessionForeignImportResult,
} from '../vendor/hermes/gateway-contract.generated'

export async function checkHermesImports(service: Hermes, dir: string) {
  const profile = 'default'
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  assert.equal(service.profiles.rows.get(profile)?.path, join(dir, '.hermes'))
  const list = (source?: string) =>
    service.rpc(profile, 'session.foreign.list', { source }) as Promise<SessionForeignListResult>
  const preview = (id: string) =>
    service.rpc(profile, 'session.foreign.preview', { id }) as Promise<SessionForeignPreviewResult>
  const transfer = (id: string) =>
    service.rpc(profile, 'session.foreign.import', { id }) as Promise<SessionForeignImportResult>
  assert.equal((await list()).sessions?.length, 0)
  const cwd = join(dir, 'reading-room')
  await mkdir(cwd)
  const sessions = new Set<string>()
  for (const source of ['claude', 'codex'] as const) {
    const sid = crypto.randomUUID()
    const path =
      source === 'claude'
        ? join(dir, '.claude', 'projects', '-test-reading-room', sid + '.jsonl')
        : join(dir, '.codex', 'sessions', '2026', '12', '17', 'rollout-2026-12-17-' + sid + '.jsonl')
    const turns = [
      { role: 'user', content: 'Which shelf is the ' + source + ' guide on?' },
      { role: 'assistant', content: 'The third shelf.' },
      { role: 'user', content: 'Which end?' },
      { role: 'assistant', content: 'Left of the window.' },
    ]
    const records: object[] = source === 'codex' ? [{ type: 'session_meta', payload: { id: sid, cwd } }] : []
    for (const { role, content } of turns) {
      if (source === 'claude') {
        records.push({
          type: role,
          cwd,
          sessionId: sid,
          message: { role, content: [{ type: 'text', text: content }] },
        })
        if (role === 'assistant')
          records.push({
            type: 'user',
            message: { role: 'user', content: [{ type: 'tool_result', content: 'omit tool-only content' }] },
          })
      } else {
        records.push({
          type: 'response_item',
          payload: {
            type: 'message',
            role,
            content: [{ type: role === 'user' ? 'input_text' : 'output_text', text: content }],
          },
        })
        records.push({
          type: 'response_item',
          payload: { type: 'function_call_output', output: 'omit tool-only content' },
        })
      }
    }
    const lines = records.map((r) => JSON.stringify(r)).join('\n') + '\n'
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, lines, { flag: 'wx' })
    const entries = (await list(source)).sessions!
    assert.equal(entries.length, 1)
    const [entry] = entries
    assert.equal(entry.source, source)
    assert.equal(entry.cwd, cwd)
    assert.equal(entry.turn_count, turns.length)
    assert.ok(entry.id && !entry.id.includes(path))
    const draft = await preview(entry.id)
    assert.deepEqual(draft.messages, turns)
    assert.ok(!draft.already_imported && !draft.truncated)
    const imported = await transfer(entry.id)
    assert.ok(imported.session_id && !imported.already_imported)
    sessions.add(imported.session_id)
    assert.equal((await preview(entry.id)).already_imported, imported.session_id)
    const repeat = await transfer(entry.id)
    assert.equal(repeat.session_id, imported.session_id)
    assert.equal(repeat.already_imported, true)
    const history = await service.open({ profile, sid: imported.session_id })
    assert.deepEqual(
      history.rows.map(({ role, text }) => ({ role, content: text })),
      turns,
    )
    assert.equal(await readFile(path, 'utf8'), lines)
    await assert.rejects(transfer(path))
  }
  assert.equal(sessions.size, 2)
  assert.equal((await list()).sessions?.length, 2)
  console.log(
    'Imported fictional Claude Code and Codex logs through Hermes, re-opened all eight turns, skipped tool rows and confirmed duplicate imports reuse each chat.',
  )
}
