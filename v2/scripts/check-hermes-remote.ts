/** Real password-authenticated Hermes. All processes, keys and records are disposable. */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import * as tls from 'node:tls'
import { promisify } from 'node:util'
import { checkHermesDevice } from './check-hermes-device'
import { checkHermesMcp } from './check-hermes-mcp'
import { checkHermesRelease } from './check-hermes-release'
import { GatewayAccounts } from '../electron/accounts'
import { gatewayBackup } from '../electron/gatewayBackup'
import {
  changeUpdate,
  lastUpdate,
  operationStatus,
  runMaintenance,
  updateActivity,
} from '../electron/maintenance'
import { MediaStreams } from '../electron/mediaStreams'
import { RemoteFiles } from '../electron/remoteFiles'
import { remoteJob } from '../electron/remoteJobs'
import { clientFor } from '../electron/connection'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { gatewayHttp } from '../electron/gatewayHttp'
import { usage as gatewayUsage } from '../electron/gatewayUsage'
import { searchMessages } from '../electron/sessionSearch'
import { storedId } from '../src/shared/identity'
import { inspectGateway, signInRemote } from '../electron/remoteAuth'
import { remoteAttach } from '../electron/remoteTransport'

const loopback = '127.0.0.1'

async function bind(server: Server) {
  server.listen(0, loopback)
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object' && address.address === loopback)
  return address.port
}

export async function checkHermesRemote(
  dir: string,
  python: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  mcp = false,
  release = false,
) {
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  const conf = join(dir, 'loopback.conf')
  await writeFile(
    conf,
    [
      '[req]',
      'prompt=no',
      'distinguished_name=name',
      'x509_extensions=test',
      '[name]',
      'CN=Isolated library',
      '[test]',
      'subjectAltName=IP:127.0.0.1',
      'basicConstraints=critical,CA:TRUE',
    ].join('\n'),
  )
  await promisify(execFile)(
    '/usr/bin/openssl',
    [
      'req',
      '-new',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-x509',
      '-days',
      '1',
      '-config',
      conf,
      '-out',
      cert,
      '-keyout',
      key,
    ],
    { cwd: dir, env },
  )
  const oldTrust = tls.getCACertificates()
  const certificate = await readFile(cert, 'utf8')
  const sockets = new Set<Socket>()
  const reservation = createServer()
  const port = await bind(reservation)
  await new Promise<void>((done) => reservation.close(() => done()))
  const password = randomBytes(32).toString('hex')
  const process = spawn(python, [...args, 'fixture-dashboard', String(port)], {
    cwd: dir,
    env,
    stdio: 'pipe',
  })
  process.stdin.end(password + '\n')
  process.stdout.resume()
  let diagnostic = ''
  process.stderr.on('data', (data) => {
    diagnostic = (diagnostic + data).slice(-2500)
  })
  const frontend = tls.createServer({ key: await readFile(key), cert: certificate }, (client) => {
    const backend = connect(port, loopback)
    for (const socket of [client, backend]) {
      sockets.add(socket)
      socket.on('error', () => socket.destroy())
      socket.on('close', () => {
        sockets.delete(socket)
        if (!client.destroyed) client.destroy()
        if (!backend.destroyed) backend.destroy()
      })
    }
    client.pipe(backend).pipe(client)
  })
  try {
    const base = 'https://' + loopback + ':' + (await bind(frontend))
    let ready = false
    for (let i = 0; i < 180; i++) {
      if (process.exitCode !== null) break
      const status = await fetch('http://' + loopback + ':' + port + '/api/status', {
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      })
        .then((response) => response.json())
        .catch(() => undefined)
      if (status) {
        assert.equal(status.auth_required, true)
        ready = true
        break
      }
      await wait(200)
    }
    if (!ready) {
      console.error('Fixture startup', diagnostic.replace(/\b[\w.-]{24,}\b/g, '[omitted]').slice(-550))
      throw Error('Protected loopback dashboard did not start')
    }
    const signal = AbortSignal.timeout(90000)
    await assert.rejects(inspectGateway(base, signal), /HTTPS gateway/)
    tls.setDefaultCACertificates([...oldTrust, certificate])
    const options = await inspectGateway(base, signal)
    assert.equal(options.password, true)
    const open = async () => {
      throw Error('No browser login expected')
    }
    const credentials = await signInRemote(base, open, signal, {
      method: 'password',
      username: 'fixture',
      password,
    })
    assert.equal(credentials.base, base)
    assert.equal(credentials.provider, 'basic')
    assert.ok(credentials.cookies && !JSON.stringify(credentials).includes(password))
    console.log('Verified TLS trust, password sign-in and signed session on authenticated Hermes.')
    const root = join(dir, 'remote')
    await mkdir(root)
    // Only the vault is simulated. Reopen the actual saved account index.
    const storage = new Map<string, string>()
    const vault = {
      isEncryptionAvailable: () => true,
      encryptString(value: string) {
        const key = crypto.randomUUID()
        storage.set(key, value)
        return Buffer.from(key)
      },
      decryptString: (data: Buffer) => storage.get(data.toString())!,
    }
    const first = new GatewayAccounts(root, vault)
    const id = first.add(credentials, 'Library')
    const old = first.session(id)
    first.close()
    await assert.rejects(old.authenticatedFetch('/api/status'), /sign-in changed/)
    const accounts = new GatewayAccounts(root, vault)
    assert.equal(accounts.list().active, id)
    const { authenticatedFetch } = accounts.session(id)
    const files = new Files(root, true)
    const service = new Hermes(
      files,
      () => {},
      (profile = 'default', _start = false, rooms = false) =>
        clientFor(profile, false, rooms, () =>
          remoteAttach(accounts.base(id), profile, authenticatedFetch, rooms),
        ),
    )
    try {
      const bots = await service.roster({})
      assert.deepEqual(
        bots.map((bot) => bot.id),
        ['default'],
      )
      const api = gatewayHttp(service, authenticatedFetch)
      const config = await api({ path: '/api/config', profile: 'default' })
      assert.equal((config.agent as { max_turns: number }).max_turns, 2)
      console.log('Verified an authenticated WebSocket, profile list and gateway settings.')
      if (release) {
        await checkHermesDevice(dir, service, (declaration) => (name = 'default', _start = false, rooms = false) =>
          clientFor(name, false, rooms, () => remoteAttach(accounts.base(id), name, authenticatedFetch, rooms), declaration))
        await checkHermesRelease(service, api, authenticatedFetch, (name) =>
          service.profiles.rows.has(name) ? id + '/' + name : undefined)
        return
      }
      const profile = 'default'
      const work = await updateActivity(api)
      assert.ok(work && work.count >= 0)
      assert.equal((await lastUpdate(api)).outcome, '')
      console.log('Verified authenticated active work and a first-run gateway with no update receipt.')
      const pending = { profile, operation: 'hermes-update' as const, actionId: 'fixture-update-0001' }
      const progress = await operationStatus(api, pending)
      assert.equal(progress.update?.id, pending.actionId)
      assert.equal(progress.update?.waiting, true)
      assert.equal(progress.update?.remaining, 120)
      assert.equal(progress.update?.canCancel, true)
      const cancel = { action: 'cancel' as const, actionId: pending.actionId }
      await assert.rejects(
        changeUpdate(api, { ...cancel, actionId: 'fixture-stale-update' }),
        /no longer active/,
      )
      assert.deepEqual(await changeUpdate(api, cancel), { action: 'cancel', pending: false })
      const cancelled = await operationStatus(api, pending)
      assert.equal(cancelled.update?.id, pending.actionId)
      assert.equal(cancelled.update?.cancelled, true)
      assert.equal(cancelled.running, false)
      await assert.rejects(changeUpdate(api, cancel), /no longer active/)
      console.log('Verified real Hermes update status and cancellation against a simulated waiting updater.')
      let audited = true
      for (const operation of ['security-audit', 'backup'] as const) {
        const run = await runMaintenance(api, { profile, operation })
        assert.ok(run.pid)
        let status = await operationStatus(api, run)
        for (let n = 0; n < 120 && status.running; n++) {
          await wait(250)
          status = await operationStatus(api, run)
        }
        // A disposable home has no dependency environment, so newer Hermes cannot start these commands there.
        if (status.code === 1 && /no dependency environment is committed/.test(status.lines.join(' '))) {
          audited = false
          console.log('Not checked: ' + operation + '. This Hermes needs an installed dependency environment for it.')
          continue
        }
        assert.equal(status.reason, '')
        assert.equal(status.running, false)
        assert.equal(status.code, 0, operation + ' did not finish successfully')
        assert.ok(!status.lines.join(' ').includes('local-test-only'))
      }
      if (audited) {
        const backups = join(dir, '.hermes', 'backups')
        const names = (await readdir(backups)).filter((name) => name.endsWith('.zip'))
        assert.equal(names.length, 1)
        const archive = join(backups, names[0])
        await promisify(execFile)('/usr/bin/unzip', ['-tqq', archive])
        const savedConfig = await promisify(execFile)('/usr/bin/unzip', ['-p', archive, 'config.yaml'])
        assert.ok(savedConfig.stdout === (await readFile(join(dir, '.hermes', 'config.yaml'), 'utf8')))
        console.log(
          'Verified a real security audit and a gateway backup, including process identity and archive integrity.',
        )
      }
      const owner = (name: string) =>
        service.profiles.rows.has(name) && accounts.list().gateways.some((account) => account.id === id)
          ? id + '/' + name
          : undefined
      if (mcp) await checkHermesMcp(dir, service, api, owner)
      const remote = new RemoteFiles(api, authenticatedFetch, new MediaStreams(), owner)
      files.trackRemote = remote.track.bind(remote)
      const document = join(root, 'Reading list.txt')
      const contents = 'Fictional book list 9134'
      await writeFile(document, contents)
      const attached = await files.pick(document)
      const text = 'Describe the book list for Wildflower.'
      const { sid } = await service.send({
        id: crypto.randomUUID(),
        profile,
        fresh: true,
        text,
        files: [attached],
      })
      const reopen = () => service.open({ profile, sid })
      let chat = await reopen()
      for (let i = 0; i < 180 && !chat.rows.some((r) => r.role === 'assistant'); i++) {
        await wait(150)
        chat = await reopen()
      }
      assert.equal(chat.rows.filter((r) => r.role === 'assistant').length, 1)
      await service.roster({ restart: true })
      const restored = await reopen()
      const sent = restored.rows.filter((r) => r.role === 'user')
      assert.equal(sent.length, 1)
      assert.equal(sent[0].text, text)
      const path = sent[0].files?.[0]?.path
      assert.ok(path && path !== document)
      assert.equal((await remote.preview(remote.check({ profile, sid, path }))).data, contents)
      console.log('Verified remote attachment upload, authenticated download, chat and reconnect.')
      const activity = await gatewayUsage(api, 7)
      assert.equal(activity.bots[0]?.profile, profile)
      assert.ok(activity.sessions && activity.sessions >= 1)
      assert.equal(activity.sessions, activity.daily.reduce((a, b) => a + (b.sessions || 0), 0))
      console.log('Verified remote daily usage against the authenticated gateway.')
      const found = await searchMessages(api, q => service.sessions(q), { profile, query: 'Wildflower' })
      assert.equal(found.partial, false)
      const match = found.matches.find(item => storedId(item.row) === sid)
      assert.ok(match, 'The message should resolve to the original visible conversation.')
      assert.match(match.excerpt, /Wildflower/i)
      assert.doesNotMatch(match.excerpt, />>>|<<</)
      console.log('Verified full-text session search against authenticated Hermes after reconnect.')
      const fields = {
        name: 'Fictional reading',
        schedule: '15 9 1 1 *',
        prompt: 'Reading list',
        deliver: 'local',
        model: '',
        provider: '',
      }
      const job = (await remoteJob({ profile, action: 'create', fields }, api)).id
      assert.ok(job)
      const previous = await remoteJob({ profile, action: 'get', id: job }, api)
      const edit = {
        profile,
        action: 'update' as const,
        id: job,
        expected: previous.revision!,
        fields: { name: 'Reading day' },
      }
      assert.equal((await remoteJob(edit, api)).id, job)
      await assert.rejects(remoteJob(edit, api), /changed/)
      assert.equal((await remoteJob({ profile, action: 'get', id: job }, api)).job?.name, 'Reading day')
      await service.rpc(profile, 'cron.manage', { action: 'remove', name: job })
      assert.equal((await remoteJob({ profile, action: 'choices' }, api)).choices?.length, 0)
      console.log('Verified remote job creation, revision check, edit and deletion.')
      const backup = join(root, 'Library.json')
      const disk = { pick: async () => backup, save: async () => backup }
      const exportClient = gatewayBackup(api, owner, disk)
      await exportClient({ profile, action: 'export' })
      const saved = await readFile(backup, 'utf8')
      assert.ok(!saved.includes(password))
      const raw = (config.dashboard as { basic_auth?: Record<string, unknown> })?.basic_auth
      for (const secret of [raw?.password_hash, raw?.secret])
        if (typeof secret === 'string' && secret.length > 10) assert.ok(!saved.includes(secret))
      const separate = await signInRemote(base, open, signal, {
        method: 'password',
        username: 'fixture',
        password,
      })
      const second = new GatewayAccounts(dir, vault)
      const peer = gatewayHttp(service, second.session(second.add(separate, 'Second')).authenticatedFetch)
      const restore = gatewayBackup(peer, owner, disk)
      const setTurns = (max_turns: number) =>
        api({ profile, path: '/api/config', method: 'PUT', body: { config: { agent: { max_turns } } } })
      const review = async () => {
        const { review } = await restore({ profile, action: 'import' })
        assert.ok(review)
        assert.deepEqual(
          review.changes.map((change) => change.field),
          ['agent.max_turns'],
        )
        return {
          profile,
          action: 'apply' as const,
          token: review.token,
          acceptSensitive: false,
          confirmToolRemoval: false,
        }
      }
      await setTurns(3)
      const stale = await review()
      await setTurns(4)
      await assert.rejects(restore(stale), /settings changed/)
      assert.match((await restore(await review())).status!, /Imported 1 setting/)
      assert.equal(
        ((await api({ profile, path: '/api/config' })).agent as { max_turns: number }).max_turns,
        2,
      )
      accounts.remove(id)
      await assert.rejects(authenticatedFetch('/api/auth/me'), /sign-in changed/)
      assert.equal(new GatewayAccounts(root, vault).list().gateways.length, 0)
      assert.ok((await peer({ profile, path: '/api/config' })).agent)
      second.close()
      console.log(
        'Verified protected two-client export and restore, stale refusal, credential masking, logout and peer isolation.',
      )
    } finally {
      service.close()
      accounts.close()
    }
  } finally {
    tls.setDefaultCACertificates(oldTrust)
    for (const socket of sockets) socket.destroy()
    frontend.close()
    if (process.exitCode === null && process.signalCode === null) {
      const exit = once(process, 'exit')
      process.kill('SIGTERM')
      const timer = setTimeout(() => process.kill('SIGKILL'), 8000)
      try {
        await exit
      } finally {
        clearTimeout(timer)
      }
    }
  }
}
