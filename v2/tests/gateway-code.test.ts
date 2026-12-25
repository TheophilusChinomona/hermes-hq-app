import assert from 'node:assert/strict'
import test from 'node:test'
import catalog from '../src/shared/chinese.json'
import { setupProblems } from '../src/shared/connectHelp'
import { codeErrors, firstGatewayCode, gatewayCode } from '../src/shared/gatewayCode'

const setup = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
const code = (change: object = {}) =>
  setup({ url: 'wss://studio.example.com', bootstrapToken: 'fixture-boot', ...change })

test('a gateway QR code is told apart by what it holds', () => {
  assert.deepEqual(gatewayCode('hermes://connect?url=https%3A%2F%2Fstudio.example.com%3A8443'), {
    kind: 'hermes',
    address: 'https://studio.example.com:8443',
    link: true,
  })
  assert.deepEqual(gatewayCode(' https://studio.example.com/ '), {
    kind: 'hermes',
    address: 'https://studio.example.com',
  })
  assert.deepEqual(gatewayCode(code()), { kind: 'openclaw', setup: code() })
  assert.deepEqual(gatewayCode('oc-pair://' + code()), { kind: 'openclaw', setup: 'oc-pair://' + code() })
  assert.deepEqual(gatewayCode('wss://studio.example.com'), {
    kind: 'openclaw',
    address: 'wss://studio.example.com/',
  })
  assert.deepEqual(gatewayCode('ws://192.168.1.20:18789'), {
    kind: 'openclaw',
    address: 'ws://192.168.1.20:18789/',
  })
})

test('a code HQ can’t use says why', () => {
  const refuse = (text: string, reason: string) =>
    assert.throws(() => gatewayCode(text), { message: reason }, text)
  refuse(code({ expiresAtMs: 1000 }), codeErrors.expired)
  refuse(code({ url: 'ws://studio.example.com' }), codeErrors.insecure)
  refuse('ws://studio.example.com', codeErrors.insecure)
  for (const text of [
    '',
    'hello',
    'http://studio.example.com',
    'javascript:alert(1)',
    'https://otto:pass@studio.example.com',
    'https://studio.example.com/?key=1',
    'hermes://connect?url=http%3A%2F%2Fstudio.example.com',
    'hermes://run?command=x',
  ])
    refuse(text, codeErrors.gateway)
})

test('the first usable code in a picture wins, and the most telling refusal is shown', () => {
  const taken: string[] = []
  const accept = (found: ReturnType<typeof gatewayCode>) => {
    taken.push(found.kind)
  }
  assert.equal(firstGatewayCode(['menu', 'https://studio.example.com', code()], accept), undefined)
  assert.deepEqual(taken, ['hermes'])
  assert.equal(firstGatewayCode([], accept), codeErrors.none)
  assert.equal(firstGatewayCode(['menu', code({ expiresAtMs: 1000 })], accept), codeErrors.expired)
  assert.equal(firstGatewayCode(['menu'], accept), codeErrors.gateway)
  assert.equal(
    firstGatewayCode(['https://studio.example.com'], () => codeErrors.openClaw),
    codeErrors.openClaw,
  )
})

test('setup problems and QR errors are translated with their commands intact', () => {
  const words = catalog as Record<string, string[]>
  const typed = (text: string) => text.match(/`[^`]+`/g)
  for (const text of [
    ...setupProblems.flatMap(({ problem, fix }) => [problem, fix]),
    ...Object.values(codeErrors),
  ]) {
    assert(words[text], text)
    for (const translated of words[text]) assert.deepEqual(typed(translated), typed(text))
  }
})
