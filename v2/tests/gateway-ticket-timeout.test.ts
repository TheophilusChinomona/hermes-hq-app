import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gatewayBinding } from '../electron/connection'
import type { Hermes } from '../electron/gateway'
import { gatewayHttp } from '../electron/gatewayHttp'
import { reachability } from '../electron/gatewayReachability'
import { shellScript } from './support/platform'

test('a slow local ticket neither uses up the request time nor marks a healthy gateway as stalled', shellScript, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-ticket-'))
  const previous = process.env.HQ_BOT_HERMES
  let wait = 0
  const server = createServer((_, response) => {
    setTimeout(() => {
      response.setHeader('content-type', 'application/json')
      response.end('{"ok":true}')
    }, wait)
  }).listen(0, '127.0.0.1')
  try {
    await new Promise((done) => server.once('listening', done))
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    const bin = join(dir, 'hermes')
    const hello = JSON.stringify({ type: 'hello', protocol: 1, endpoint: { api_origin: origin, profile_id: 'jasper', instance_id: 'test' } })
    await writeFile(bin, `#!/bin/sh\nread -r request\nsleep 1\nprintf '%s\\n' '${hello}' '{"ok":true,"id":1,"ticket":"fixture"}'\n`, { mode: 0o700 })
    process.env.HQ_BOT_HERMES = bin
    const client = {}
    gatewayBinding.set(client as never, { origin, profile_id: 'jasper', instance_id: 'test' })
    reachability(client).socket(true)
    const service = gatewayHttp({ client: () => client, connectionId: () => 1 } as unknown as Hermes)
    const request = { profile: 'jasper', path: '/api/status', timeout: 600 }
    assert.deepEqual(await Promise.all([1, 2, 3].map(() => service(request))), Array(3).fill({ ok: true }))
    assert.equal(typeof reachability(client).admit(), 'function')
    // A gateway that really is slow still runs out of time.
    wait = 1500
    await assert.rejects(service(request), /could not confirm/)
  } finally {
    if (previous === undefined) delete process.env.HQ_BOT_HERMES
    else process.env.HQ_BOT_HERMES = previous
    server.closeAllConnections()
    server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
