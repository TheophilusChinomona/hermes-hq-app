/** Use of this Mac by a Bot on another machine, only on the disposable gateway started by isolated.ts. */
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { clientFor } from '../electron/connection'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { detectDeviceFacts, realDescriptorHost } from '../electron/userDevice/descriptor'
import { findOnPath, UserDevices, type DeviceLink } from '../electron/userDevice/service'
import { promptReview } from '../src/shared/questions'
import type { DesktopEvent, Question } from '../src/shared/types'

export const deviceTurn = 'Check the shelf on my computer.'
export const deviceReply = 'The shelf was checked.'
const secret = 'FIXTURE_SHELF_TOKEN'
export const deviceCalls = { offered: [] as boolean[], results: [] as string[], command: '' }
export const deviceCall = () => ({
  id: 'local-device-' + crypto.randomUUID(),
  type: 'function',
  function: { name: 'terminal', arguments: JSON.stringify({ command: deviceCalls.command, device: 'user' }) },
})

async function until(condition: () => boolean, failure: string) {
  for (let i = 0; i < 300; i++) {
    if (condition()) return
    await delay(100)
  }
  assert.fail(failure)
}

export async function checkHermesDevice(
  dir: string,
  phone: Hermes,
  connect: (declaration: DeviceLink['declaration']) => typeof clientFor,
) {
  const profile = 'default'
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const root = join(dir, 'device-client')
  const mark = join(root, 'ran')
  await mkdir(root)
  // The gateway shares this computer, so the parent process says which side ran the command.
  deviceCalls.command = `echo ran > '${mark}'; echo "shelf-$((40 + 2)) parent-$PPID \${${secret}:-withheld}"`
  const here = new RegExp(`shelf-42 parent-${process.pid} withheld`)
  process.env[secret] = 'fixture-value'
  const settings = join(root, 'user-device.json')
  const devices = new UserDevices(settings, (deviceId) =>
    detectDeviceFacts(realDescriptorHost({ appVersion: '0.0.0', findOnPath: (name) => findOnPath(name), hermesToolsDirs: [] }), deviceId))
  const events: DesktopEvent[] = []
  let readOnly = false
  const link = devices.connect({
    gateway: 'library', target: () => 'https://library.example.com', name: () => 'Library', allowed: () => !readOnly,
    redeclare: () => client.offerDevice(), settle: (gone) => client.settleDevice(gone),
    changed: () => {}, confirm: () => true,
  })
  const client: Hermes = new Hermes(new Files(root), (event) => { events.push(event) }, connect(link.declaration))
  client.device = link
  const cards = (sid: string) =>
    events.flatMap((e) => (e.kind === 'request' && e.sid === sid && e.request.type === 'device' ? [e.request] : []))
  const answer = (sid: string, q: Question, value: string) => client.answer({
    profile, sid, id: q.id, type: q.type, generation: q.generation, rpc: true, frame: q.frame, review: promptReview(q), value,
  })
  const ran = () => stat(mark).then(() => true, () => false)
  /** Send one turn and wait for what the tool told the model. */
  const turn = async (sender: Hermes, sid?: string, act?: (sid: string) => Promise<unknown>) => {
    await rm(mark, { force: true })
    const count = deviceCalls.results.length
    const sent = await sender.send({ id: crypto.randomUUID(), profile, ...(sid ? { sid } : { fresh: true }), text: deviceTurn, files: [] })
    await act?.(sent.sid)
    await until(() => deviceCalls.results.length > count, 'The gateway did not return the tool result')
    // The turn has to finish before the next one starts.
    for (let i = 0; i < 100 && (await sender.open({ profile, sid: sent.sid })).running; i++) await delay(100)
    return { sid: sent.sid, result: deviceCalls.results.at(-1)!, offered: deviceCalls.offered.at(-1) }
  }
  try {
    await client.roster({})
    client.client(profile)
    await until(() => client.deviceBridge, 'This Hermes did not offer to use a person’s own computer')

    const denied = await turn(client, undefined, async (sid) => {
      await until(() => cards(sid).length === 1, 'No card for the first request')
      const [q] = cards(sid)
      assert.equal(q.device?.gateway, 'Library')
      assert.equal(await ran(), false)
      // Opening the chat again must not lose or repeat the card.
      assert.equal((await client.open({ profile, sid })).prompts.filter((p) => p.type === 'device').length, 1)
      await answer(sid, q, 'deny')
    })
    assert.equal(denied.offered, true)
    assert.equal(await ran(), false, 'A refused command ran')
    assert.equal(link.mode(profile), 'off')
    console.log('Verified the first-use card and that Don’t Allow runs nothing.')

    link.setMode(profile, true)
    const allowed = await turn(client, denied.sid)
    assert.match(allowed.result, here)
    assert.equal(cards(denied.sid).length, 1, 'A Bot that is allowed was asked about again')
    assert.equal((await stat(settings)).mode & 0o777, 0o600)
    console.log('Verified a command on this Mac without the app’s own secrets.')

    // A phone offers no computer. In a chat this Mac has opened, its turn still reaches this Mac.
    await phone.open({ profile, sid: denied.sid })
    assert.match((await turn(phone, denied.sid)).result, here)
    // In a chat this Mac never opened, the model is not offered it and the call runs nothing here.
    const alone = await turn(phone)
    assert.equal(alone.offered, false)
    assert.doesNotMatch(alone.result, here)
    // Once this Mac opens that chat, the phone's next turn can use it.
    await client.open({ profile, sid: alone.sid })
    const joined = await turn(phone, alone.sid)
    assert.equal(joined.offered, true)
    assert.match(joined.result, here)
    console.log('Verified turns from a client without a computer, in a chat this Mac opened and in one it did not.')

    link.setMode(profile, false)
    assert.doesNotMatch((await turn(client, denied.sid)).result, here)
    assert.equal(await ran(), false, 'A command ran after access was turned off')
    link.setMode(profile, true)
    readOnly = true
    link.accessChanged()
    assert.doesNotMatch((await turn(phone, denied.sid)).result, here)
    assert.equal(await ran(), false, 'A read-only window ran a command')
    console.log('Verified that Off and a read-only window run nothing.')
  } catch (error) {
    console.error('Tool results', deviceCalls.results.map((text) => text.slice(0, 400)), deviceCalls.offered)
    throw error
  } finally {
    delete process.env[secret]
    link.close()
    client.close()
    devices.cancelAll()
  }
}
