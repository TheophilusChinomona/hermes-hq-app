import assert from 'node:assert/strict'
import test from 'node:test'
import { shareDebugReport } from '../electron/debugShare'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'

const q = { profile: 'juno', confirmed: true as const }

test('a confirmed report sends only the private consent and returns a reference, never a link', async () => {
  const sent: HttpRequest[] = []
  const http: GatewayHttp = async (request) => {
    sent.push(request)
    return {
      ok: true, destination: 'nous', upload_id: 'dbg_01ABC', view_url: 'https://staff.example.com/dbg_01ABC',
      expires_at: '2030-01-15T00:00:00Z', redacted: true,
    }
  }
  assert.deepEqual(await shareDebugReport(http, q), { reference: 'dbg_01ABC', expires: '2030-01-15T00:00:00.000Z' })
  assert.deepEqual(sent.map((r) => [r.profile, r.method, r.path, r.body, r.includeDefaultProfile]), [
    ['juno', 'POST', '/api/ops/debug-share', { nous_consent: true, lines: 200 }, true],
  ])
  assert.ok(sent[0].timeout! >= 120000)
  await assert.rejects(shareDebugReport(http, { profile: 'juno', confirmed: false as unknown as true }), /Review what is shared/)
  assert.equal(sent.length, 1)
  assert.equal(allowsRead('shareDebugReport', q), false)
})

test('each refusal has its own words and is tried once', async () => {
  let tries = 0
  const fail = (status: number, message?: string): GatewayHttp => async () => {
    tries += 1
    throw Object.assign(new GatewayHttpError(status, message), { reason: { message } })
  }
  await assert.rejects(shareDebugReport(fail(404), q), /cannot share reports/)
  await assert.rejects(shareDebugReport(fail(405), q), /cannot share reports/)
  await assert.rejects(shareDebugReport(fail(400, 'needs consent'), q), /Update Hermes/)
  await assert.rejects(shareDebugReport(fail(502, 'Upload failed: timed out'), q), /Upload failed: timed out/)
  assert.equal(tries, 4)
  await assert.rejects(shareDebugReport(async () => ({ ok: true, destination: 'public', upload_id: 'x' }), q), /did not confirm/)
})
