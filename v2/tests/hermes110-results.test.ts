import assert from 'node:assert/strict'
import test from 'node:test'
import { compressionReceipt } from '../electron/compression'
import { GatewayHttpError, gatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { MediaStreams } from '../electron/mediaStreams'
import { RemoteFiles } from '../electron/remoteFiles'

const compress = (extra: Record<string, unknown>) =>
  compressionReceipt({ session_id: 'studio', operation: 'compress', ...extra } as never, 'studio', 4)

test('a compression that could not be saved says so, with private values masked', () => {
  assert.throws(
    () => compress({ status: 'ok', summary: { aborted: true, headline: 'Compression failed: no messages were removed',
      note: 'The compressed history could not be saved. token=hunter2private' } }),
    (e: Error) => /no messages were removed\nThe compressed history could not be saved\./.test(e.message) && !/hunter2/.test(e.message),
  )
})
test('an older gateway without the reason keeps the short sentence', () => {
  for (const extra of [{ summary: { aborted: true } }, { status: 'cancelled', summary: { headline: 'Compressed' } }])
    assert.throws(() => compress(extra), { message: 'Compression stopped before completion.' })
})
test('a saved compression the open chat did not take on is reported as saved, with its note', () => {
  const result = compress({ revision: 5, summary: { headline: 'Compressed and saved',
    note: 'This chat changed during compression, so the open session kept its 12 messages.' } })
  assert.equal(result.status, 'ok')
  assert.match(result.notice, /Compressed and saved\nThis chat changed during compression/)
})

function files(answer: (q: HttpRequest) => Record<string, unknown> | Error) {
  const calls: HttpRequest[] = []
  const http = async (q: HttpRequest) => {
    calls.push(q)
    const result = q.path === '/api/fs/stat' ? { size: 70 * 1024 * 1024 } : answer(q)
    if (result instanceof Error) throw result
    return result
  }
  const remote = new RemoteFiles(http, (async () => new Response('')) as never, new MediaStreams(), () => 'owner')
  return { calls, open: (path: string) => remote.preview({ profile: 'ivy', sid: 'studio', path }) }
}
test('only pages ask for the 64 MB read', async () => {
  const { calls, open } = files(() => ({ text: '<h1>Plan</h1>' }))
  for (const path of ['/srv/Plan.html', '/srv/Plan.HTM', '/srv/Plan.md', '/srv/html.txt']) await open(path)
  assert.deepEqual(calls.map(q => q.query?.full_html), ['true', 'true', undefined, undefined])
  assert.ok(calls[0].limit! >= 64 * 1024 * 1024)
  assert.equal(calls[2].limit, undefined)
})
test('a page an older gateway cuts short keeps its message', async () => {
  const { open } = files(() => ({ text: '<h1>', truncated: true }))
  await assert.rejects(open('/srv/Plan.html'), /too large for a complete preview\. Save a copy/)
})
test('a page over 64 MB opens with only Save a copy, and other failures still show', async () => {
  const large = await files(() => new GatewayHttpError(413)).open('/srv/Plan.html')
  assert.equal(large.type, 'other')
  assert.equal(large.size, 70 * 1024 * 1024)
  await assert.rejects(files(() => new GatewayHttpError(403)).open('/srv/Plan.html'))
  await assert.rejects(files(() => new GatewayHttpError(413)).open('/srv/Plan.md'))
})
test('the response limit is raised only for the request that asks', async () => {
  const text = 'x'.repeat(3 * 1024 * 1024)
  const http = gatewayHttp({ client: () => ({}) } as never, (async () => Response.json({ text })) as never)
  const read = { profile: 'ivy', path: '/api/fs/read-text' }
  await assert.rejects(http(read))
  assert.equal((await http({ ...read, limit: 8 * 1024 * 1024 })).text, text)
})
