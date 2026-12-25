import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { GatewayAccounts } from '../electron/accounts'
import { assertPrivate } from './support/platform'

const credentials = {
  base: 'https://studio.example.invalid:10000',
  accessToken: 'example-access',
  refreshToken: 'example-refresh',
  userId: 'example-account',
  obtainedAt: 1000,
  expiresAt: 3000,
}

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hq-test-vault-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  // Simulate an opaque OS vault so any plaintext fallback is detected.
  const vault = new Map<string, string>()
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (plain: string) => {
      const ref = 'vault-entry-' + vault.size
      vault.set(ref, plain)
      return Buffer.from(ref)
    },
    decryptString: (data: Buffer) => {
      const value = vault.get(data.toString())
      if (!value) throw new Error('Missing test item')
      return value
    },
  }
  const open = (changed?: (available: boolean) => void) => new GatewayAccounts(root, cipher, changed)
  return { open, cipher, file: join(root, 'gateways.bin') }
}

test('gateway switching follows the first saved remote and the last removal', (t) => {
  const { open } = fixture(t)
  const changes: boolean[] = []
  const app = open((available) => changes.push(available))
  assert.equal(app.canSwitchGateways, false)
  const first = app.add(credentials, 'Studio')
  assert.equal(open().canSwitchGateways, true)
  const second = app.add({ ...credentials, userId: 'second' }, 'Other')
  app.rename(first, 'Home')
  app.remove(first)
  assert.deepEqual(changes, [true])
  app.remove(second)
  assert.deepEqual(changes, [true, false])
  assert.equal(open().canSwitchGateways, false)
})

test('saved gateways restore the selected account and expose only labels, IDs and origins', (t) => {
  const { open, file } = fixture(t)
  const app = open()
  const first = app.add(credentials, 'Studio')
  const second = app.add({ ...credentials, userId: 'second' }, 'Studio work')
  assert.notEqual(first, second)
  assert.equal(open().list().active, second)
  assert.equal(app.add({ ...credentials, accessToken: 'next' }, ''), first)
  assert.deepEqual(open().list(), {
    active: first,
    gateways: [
      { id: first, name: 'Studio', base: credentials.base },
      { id: second, name: 'Studio work', base: credentials.base },
    ],
  })
  assertPrivate(file)
  assert.match(readFileSync(file, 'utf8'), /^vault-entry-\d+$/)
  app.remove(first)
  assert.equal(open().list().active, '')
  assert.throws(() => open().session(first), /saved gateway/)
  assert.equal(open().name(second), 'Studio work')
})

test('directory grants survive a rename but revoke even when reauthentication reuses a credential object', async t => {
  const {open} = fixture(t)
  const account = open()
  let changes = 0
  account.onDirectoryChange = () => { changes++ }
  const id = account.add(credentials, 'Studio')
  const first = account.directoryGrant(id)
  account.rename(id, 'Archive')
  account.select('')
  assert.equal(account.directoryGrant(id), first)
  assert.equal(account.add(credentials, 'Archive'), id)
  assert.notEqual(account.directoryGrant(id), first)
  account.remove(id)
  assert.throws(() => account.directoryGrant(id), /saved gateway/)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(changes, 5)
})

test('locked storage cannot drop, replace or select another saved account', (t) => {
  const { open, cipher, file } = fixture(t)
  const app = open()
  const id = app.add(credentials, 'Studio')
  const before = readFileSync(file)
  cipher.isEncryptionAvailable = () => false
  assert.throws(() => app.remove(id), /securely/)
  assert.throws(() => app.select(''), /securely/)
  assert.equal(app.list().active, id)
  cipher.decryptString = () => {
    throw new Error('private OS detail')
  }
  assert.throws(() => open().add(credentials, 'Replace'), /Unlock Keychain/)
  assert.deepEqual(readFileSync(file), before)
})

test('a late token rotation cannot restore a removed gateway', async (t) => {
  const { open } = fixture(t)
  const app = open()
  const id = app.add(credentials, 'Studio')
  t.mock.method(globalThis, 'fetch', async () => {
    app.remove(id)
    return Response.json({
      access_token: 'next-access',
      refresh_token: 'next-refresh',
      user_id: credentials.userId,
      provider: 'nous',
      expires_at: Date.now() / 1000 + 3600,
    })
  })
  await assert.rejects(app.session(id).authenticatedFetch('/api/auth/me'), /renewed sign-in/)
  assert.deepEqual(open().list(), { active: '', gateways: [] })
})

test('rename preserves two identities on one endpoint, including a session that refreshes after the change',t=>{
  const {open}=fixture(t)
  const account=open()
  const a=account.add(credentials,'One')
  const b=account.add({...credentials,userId:'new-user'},'Two')
  const live=account.session(a)
  account.rename(a,'  Work  ')
  assert.equal(account.session(a),live)
  assert.equal(open().name(a),'Work')
  assert.equal(open().name(b),'Two')
  assert.equal(open().list().active,b)
  assert.throws(()=>account.rename(a,'   '))
  assert.throws(()=>account.rename(b,'Bad\nname'))
  account.remove(a)
  assert.equal(open().name(b),'Two')
})

test('SSH keys stay in the encrypted gateway index, reconnect to the pinned account and are released',async t=>{
 const {open,file}=fixture(t)
 const {SSHGateway}=await import('../electron/sshGateway')
 const {default:SSH}=await import('ssh2')
 const store=open()
 const login={host:'lab.invalid',port:22,user:'fixture-artist',dashboard:9119,fingerprint:'SHA256:'+'q'.repeat(43),privateKey:SSH.utils.generateKeyPairSync('ed25519').private}
 const record={base:'ssh://lab.invalid:22',ssh:login}
 const connection=new SSHGateway(login)
 const id=store.saveSSH(record,'Lab',connection)
 assert.equal(store.session(id).ssh,connection)
 const reopened=open()
 assert.equal(reopened.sshRecord(id)?.fingerprint,login.fingerprint)
 assert.doesNotMatch(JSON.stringify(reopened.list()),/PRIVATE KEY|fixture-artist|fingerprint/)
 assert.doesNotMatch(readFileSync(file,'utf8'),/PRIVATE KEY|fixture-artist|fingerprint/)
 assert.equal(reopened.list().gateways[0].transport,'ssh')
 assert.equal(reopened.nativeAccount(id),undefined)
 const other={...login,user:'other'}
 assert.throws(()=>reopened.saveSSH({...record,ssh:other},'Lab',new SSHGateway(other),id),/original/)
 store.release(id)
 await assert.rejects(connection.start(),/again/)
 reopened.remove(id)
 assert.deepEqual(open().list().gateways,[])
})

test('removal cancels in-flight and queued cookie requests, and reauthentication retires the previous session', async t => {
  const {open} = fixture(t)
  const app = open()
  const passwordSession = {
    ...credentials, provider:'basic', accessToken:'', refreshToken:'', expiresAt:0,
    cookies:{hermes_session_at:'fixture-session'},
  }
  const id = app.add(passwordSession,'Library')
  const original = app.session(id)
  const requested: string[] = []
  let started!: () => void
  const pending = new Promise<void>(done => { started = done })
  t.mock.method(globalThis,'fetch', async (url: string,init: RequestInit) => {
    requested.push(url)
    if (requested.length === 1) {
      started()
      return new Promise<Response>((_,reject) => {
        init.signal!.addEventListener('abort',() => reject(Error('aborted')), {once:true})
      })
    }
    return Response.json({ok:true})
  })
  const first = original.authenticatedFetch('/api/config')
  await pending
  const second = original.authenticatedFetch('/api/config',{method:'PUT',body:'{}'})
  const settled = Promise.allSettled([first, second])
  app.remove(id)
  assert.deepEqual((await settled).map(row => row.status), ['rejected','rejected'])
  await assert.rejects(original.authenticatedFetch('/api/status'), /sign-in changed/)
  assert.deepEqual(requested,[credentials.base+'/api/config'])
  const renewed = app.add(passwordSession,'Library')
  const active = app.session(renewed)
  assert.equal(app.add({...passwordSession,cookies:{hermes_session_at:'new-session'}},'Library'),renewed)
  await assert.rejects(active.authenticatedFetch('/api/status'), /sign-in changed/)
  const latest = app.session(renewed)
  assert.ok((await latest.authenticatedFetch('/api/status')).ok)
  app.close()
  await assert.rejects(latest.authenticatedFetch('/api/status'), /sign-in changed/)
  assert.equal(requested.length,2)
})

test('a Cloudflare Access token can be added, changed and removed without signing in again', async (t) => {
  const { open, file } = fixture(t)
  const app = open()
  const id = app.add(credentials, 'Studio')
  const cloud = app.add({ ...credentials, base: 'https://otto.agents.nousresearch.com', userId: 'cloud' }, 'Cloud')
  const access = { client: 'fixture-client', secret: 'fixture-secret' }
  const row = () => app.list().gateways.find((g) => g.id === id)!
  assert.equal(row().access, undefined)
  const before = app.session(id)
  await app.setAccess(id, access)
  assert.equal(row().access, true)
  assert.notEqual(app.session(id), before)
  assert.deepEqual(app.session(id).access, access)
  // The old connection stops, and the sign-in itself is unchanged.
  await assert.rejects(before.authenticatedFetch('/api/status'), /sign-in changed/)
  assert.equal(app.name(id), 'Studio')
  assert.deepEqual(open().access(id), access)
  assert(!readFileSync(file).includes('fixture-secret') && !JSON.stringify(app.list()).includes('fixture-'))
  for (const bad of [{ client: '', secret: 'x' }, { client: 'a b', secret: 'x' }, { client: 'x', secret: 'a\r\nb' }])
    await assert.rejects(app.setAccess(id, bad), /client ID and secret/)
  await assert.rejects(app.setAccess(cloud, access), /doesn’t use/)
  assert.deepEqual(app.access(id), access)
  await app.setAccess(id, null)
  await assert.rejects(app.setAccess(id, { client: 'x', secret: '' }), /client ID and secret/)
  assert.equal(row().access, undefined)
  assert.equal(open().session(id).access, undefined)
})

test('changing the Access token waits for a renewed sign-in to be saved', async (t) => {
  const { open } = fixture(t)
  const app = open()
  const id = app.add({ ...credentials, obtainedAt: 1, expiresAt: 2 }, 'Studio')
  let answer!: () => void
  const waiting = new Promise<void>((resolve) => { answer = resolve })
  t.mock.method(globalThis, 'fetch', async (url: string | URL) => {
    if (!String(url).includes('/api/auth/me')) {
      await waiting
      return Response.json({ access_token: 'next-access', refresh_token: 'next-refresh', user_id: credentials.userId, provider: 'nous',
        expires_at: Math.floor(Date.now() / 1000) + 3600 })
    }
    return Response.json({})
  })
  const request = app.session(id).authenticatedFetch('/api/auth/me').catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 5))
  const change = app.setAccess(id, { client: 'fixture-client', secret: 'fixture-secret' })
  answer()
  await Promise.all([request, change])
  const saved = (app as unknown as { saved: { accounts: { credentials: { refreshToken: string; access?: object } }[] } }).saved.accounts[0].credentials
  assert.equal(saved.refreshToken, 'next-refresh')
  assert(saved.access)
})
