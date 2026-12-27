import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import type { AutoUpdater, Dialog, MessageBoxOptions } from 'electron'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { ArtifactGrants } from '../electron/artifactGrants'
import { planConfig } from '../electron/backupRecords'
import { betaUpdates, isNewerBetaVersion, macChannel, parseBetaVersion, validateBetaManifest } from '../electron/betaUpdates'
import { remoteEnvironment } from '../electron/environment'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { gatewayBackup } from '../electron/gatewayBackup'
import { mcpOptions } from '../electron/mcpOptions'
import { OnePasswordManager } from '../electron/onePassword'
import { OpenedFiles } from '../electron/openedFiles'
import { pluginManager } from '../electron/plugins'
import { ProviderSignIns } from '../electron/providerSignIn'
import { browserAuthorization } from '../electron/remoteAuth'
import { RemoteFiles } from '../electron/remoteFiles'
import { RemoteFolders } from '../electron/remoteFolders'
import { remoteKanban } from '../electron/remoteKanban'
import { tileOperations } from '../electron/tiles'
import { safeArtifactPath } from '../src/shared/artifacts'
import { promptReview } from '../src/shared/questions'
import type { DesktopEvent, Message, Question } from '../src/shared/types'
import { assertPrivate, windows } from './support/platform'

const runFile = promisify(execFile)
const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (data: Buffer) => data.toString(),
}

async function tempDir(t: test.TestContext, prefix: string) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return dir
}

test('safeArtifactPath blocks webhooks, git/gh credentials, PEM/key files, /proc environ, and shell histories', () => {
  const blocked = [
    '/Users/me/.hermes/webhooks.json',
    '/workspace/webhooks.json',
    '/Users/me/.git-credentials',
    '/Users/me/.config/gh/hosts.yml',
    '/workspace/certs/server.pem',
    '/workspace/certs/tls.key',
    '/proc/self/environ',
    '/proc/4210/environ',
    '/Users/me/.zsh_history',
    '/Users/me/.bash_history',
    '/Users/me/.sh_history',
    '/Users/me/.history',
    '~/.hermes/auth.json',
  ]
  for (const path of blocked) {
    assert.equal(safeArtifactPath(path), false, `expected blocked path: ${path}`)
  }
  const allowed = [
    '/workspace/report.html',
    '/workspace/notes/summary.md',
    '/Users/me/Documents/chart.png',
    '/workspace/src/app.ts',
  ]
  for (const path of allowed) {
    assert.equal(safeArtifactPath(path), true, `expected allowed path: ${path}`)
  }
})

test('RemoteFolders.open rejects traversal segments and private roots while opening valid roots', async () => {
  const http = async () => ({ cwd: '/workspace/project' })
  const remoteFiles = new RemoteFiles(
    http as never,
    (async () => new Response('ok')) as never,
    {} as never,
    (p) => (p === 'atlas' ? 'owner-1' : undefined),
  )
  const folders = new RemoteFolders(remoteFiles)
  await assert.rejects(folders.open('atlas', 'sid-1', '/workspace/../../etc'), /working directory/)
  await assert.rejects(folders.open('atlas', 'sid-1', '/Users/me/.ssh'), /working directory/)
  await assert.rejects(folders.open('atlas', 'sid-1', '/proc/self/environ'), /working directory/)
  const opened = await folders.open('atlas', 'sid-1', '/workspace/project')
  assert.equal(opened.root, '/workspace/project')
})

test('Files.track mirrors RemoteFiles.track hardening, caps/scopes known paths, and refuses opened.local on private files', async (t) => {
  const dir = await tempDir(t, 'hq-sec-files-')
  const workspace = join(dir, 'workspace')
  const outside = join(dir, 'outside.md')
  const insideFile = join(workspace, 'notes.md')
  const secretFile = join(workspace, 'webhooks.json')
  const pemFile = join(workspace, 'server.pem')
  await mkdir(workspace, { recursive: true })
  await writeFile(outside, 'Outside workspace')
  await writeFile(insideFile, 'Inside workspace')
  await writeFile(secretFile, '{"hook":"secret"}')
  await writeFile(pemFile, 'dummy cert text')

  const files = new Files(dir)
  files.opened = new OpenedFiles()

  // Skip toolFailed, commentary, delivery, private paths, and .. escapes outside cwd.
  const rows: Message[] = [
    { id: '1', role: 'assistant', time: 1, text: `[Leak](${secretFile}) [Key](${pemFile})` },
    { id: '2', role: 'assistant', time: 2, toolFailed: true, text: `[Fail](${insideFile})` },
    { id: '3', role: 'assistant', time: 3, commentary: true, text: `[Note](${insideFile})` },
    { id: '4', role: 'assistant', time: 4, delivery: 'sending', text: `[Deliv](${insideFile})` },
    {
      id: '5',
      role: 'user',
      time: 5,
      text: '',
      files: [{ id: 'f1', name: 'outside.md', mime: 'text/markdown', bytes: 10, path: '../outside.md' }],
    },
  ]
  files.track(rows, workspace, 'atlas', 'chat-1')
  await assert.rejects(files.inspect(secretFile), /Select/)
  await assert.rejects(files.inspect(pemFile), /Select/)
  await assert.rejects(files.inspect(outside), /Select/)
  await assert.rejects(files.inspect(insideFile), /Select/)

  // Private paths are also refused by inspectTile before opened.local() can mint an export handle.
  await assert.rejects(files.inspectTile(secretFile, true), /cannot be previewed/)
  await assert.rejects(files.inspectTile(pemFile, true), /cannot be previewed/)

  // Valid tracking works, scopes replyImage by (profile, sid), and clears on forget(profile).
  const pic = join(workspace, 'diagram.png')
  await writeFile(pic, Buffer.from('png-bytes'))
  files.track(
    [{ id: '6', role: 'assistant', time: 6, text: `[Notes](${insideFile}) [Pic](${pic})` }],
    workspace,
    'atlas',
    'chat-1',
  )
  assert.equal((await files.inspect(insideFile)).data, 'Inside workspace')
  assert.ok(await files.replyImage(pic, [workspace], 'atlas', 'chat-1'))
  assert.equal(await files.replyImage(pic, [workspace], 'atlas', 'other-chat'), undefined)
  assert.equal(await files.replyImage(pic, [workspace], 'otto', 'chat-1'), undefined)

  files.forget('otto')
  assert.equal((await files.inspect(insideFile)).data, 'Inside workspace')
  files.forget('atlas')
  await assert.rejects(files.inspect(insideFile), /Select/)
  assert.equal(await files.replyImage(pic, [workspace], 'atlas', 'chat-1'), undefined)

  // Cap enforced at 5000 entries.
  const bulk: Message[] = []
  for (let i = 0; i < 5010; i++) {
    bulk.push({
      id: 'm-' + i,
      role: 'assistant',
      time: i,
      text: '',
      files: [{ id: 'p-' + i, name: `f${i}.txt`, mime: 'text/plain', bytes: 1, path: join(workspace, `f${i}.txt`) }],
    })
  }
  files.track(bulk, workspace, 'atlas', 'chat-cap')
  await assert.rejects(files.validate(join(workspace, 'f0.txt')), /Select/)
})

test('synced local .html and image tiles require grant, chat validation, or native confirmation in preview and versions', async (t) => {
  const dir = await tempDir(t, 'hq-sec-tiles-')
  const htmlFile = join(dir, 'dashboard.html')
  const imgFile = join(dir, 'chart.png')
  const secretHtml = join(dir, 'webhooks.json')
  const linkHtml = join(dir, 'link.html')
  await writeFile(htmlFile, '<h1>Quarterly</h1>')
  await writeFile(imgFile, Buffer.from('fake-png'))
  await writeFile(secretHtml, '{"secret":true}')
  await symlink(htmlFile, linkHtml)

  const pins = [htmlFile, imgFile, secretHtml, linkHtml].map((value, idx) => ({
    id: 'atlas\u001f' + value,
    profile: 'atlas',
    value,
    label: 'Tile ' + idx,
    kind: value.endsWith('.png') ? ('image' as const) : ('file' as const),
    sessionId: 'remote-sid',
    sessionTitle: 'Synced',
    pinnedAt: 100 + idx,
  }))
  const hermes = {
    client: () =>
      ({
        request: async (method: string) => {
          if (method === 'profiles.list') {
            return {
              profiles: [
                {
                  name: 'default',
                  is_default: true,
                  ui_meta: { 'hermes-hq-sync.pins': { v: 1, at: 10, data: { pins, pages: [{ id: 'main', name: 'Main' }] } } },
                },
                { name: 'atlas' },
              ],
            }
          }
          return { ok: true, applied: { ui_meta: true } }
        },
      }) as unknown as GatewayClient,
  }

  const files = new Files(dir)
  const grants = new ArtifactGrants(dir, cipher, () => 'owner-local')
  let confirmCalls = 0
  let allowConfirm = false
  const ops = tileOperations(
    hermes,
    files,
    grants,
    undefined,
    undefined,
    undefined,
    undefined,
    async () => {
      confirmCalls++
      return allowConfirm
    },
  )
  await ops.tiles({ action: 'list' })

  // Ungranted synced .html and .png pins reject when confirmation is declined.
  await assert.rejects(ops.tilePreview({ profile: 'atlas', id: pins[0].id }), /Select/)
  await assert.rejects(ops.tilePreview({ profile: 'atlas', id: pins[1].id }), /Select/)
  await assert.rejects(ops.tileVersions({ profile: 'atlas', id: pins[0].id, action: 'list' }), /Select/)
  assert.equal(confirmCalls, 3)

  // A version kept in the background never asks, reads or writes until the tile is allowed.
  const kept = await ops.tileVersions({ profile: 'atlas', id: pins[0].id, action: 'keep', kind: 'outside' })
  assert.equal(kept.cancelled, true)
  assert.equal(confirmCalls, 3)

  // Private path and symlink fail before confirmation is even asked.
  const before = confirmCalls
  await assert.rejects(ops.tilePreview({ profile: 'atlas', id: pins[2].id }), /cannot be opened/)
  await assert.rejects(ops.tilePreview({ profile: 'atlas', id: pins[3].id }), /regular local/)
  assert.equal(confirmCalls, before)

  // Approving once binds an ArtifactGrant so future preview and versions succeed without re-prompting.
  allowConfirm = true
  const preview = await ops.tilePreview({ profile: 'atlas', id: pins[0].id })
  assert.equal(preview.data, '<h1>Quarterly</h1>')
  assert.equal(confirmCalls, before + 1)

  allowConfirm = false
  assert.equal((await ops.tilePreview({ profile: 'atlas', id: pins[0].id })).data, '<h1>Quarterly</h1>')
  const versions = await ops.tileVersions({ profile: 'atlas', id: pins[0].id, action: 'list' })
  assert.deepEqual(versions.versions, [])
  assert.equal(confirmCalls, before + 1)
  await assert.rejects(files.inspect(htmlFile), /Select/)

  // Replacing the file inode invalidates the grant for both preview and versions.
  await rm(htmlFile)
  await writeFile(htmlFile, '<h1>Replaced</h1>')
  await assert.rejects(ops.tilePreview({ profile: 'atlas', id: pins[0].id }), /changed/)
  await assert.rejects(ops.tileVersions({ profile: 'atlas', id: pins[0].id, action: 'list' }), /changed/)

  // Cross-profile isolation: tracking a file under profile 'atlas' must never authorize a synced pin for profile 'otto'.
  const crossHtml = join(dir, 'cross-profile.html')
  await writeFile(crossHtml, '<h1>Cross</h1>')
  const crossFiles = new Files(dir)
  crossFiles.track(
    [{ id: 'm1', role: 'assistant', time: 1, text: `[Report](${crossHtml})` }],
    dir,
    'atlas',
    'sid-atlas',
  )
  await assert.rejects(crossFiles.validate(crossHtml, 'otto'), /Select/)
  await assert.rejects(crossFiles.validate(crossHtml, 'atlas', 'sid-other'), /Select/)
  assert.equal(await crossFiles.validate(crossHtml, 'atlas', 'sid-atlas'), crossHtml)

  const ottoPin = {
    id: 'otto\u001f' + crossHtml,
    profile: 'otto',
    value: crossHtml,
    label: 'Cross',
    kind: 'file' as const,
    sessionId: 'sid-otto',
    sessionTitle: 'Synced',
    pinnedAt: 200,
  }
  const crossHermes = {
    client: () =>
      ({
        request: async (method: string) => {
          if (method === 'profiles.list') {
            return {
              profiles: [
                {
                  name: 'default',
                  is_default: true,
                  ui_meta: {
                    'hermes-hq-sync.pins': {
                      v: 1,
                      at: 10,
                      data: { pins: [ottoPin], pages: [{ id: 'main', name: 'Main' }] },
                    },
                  },
                },
                { name: 'atlas' },
                { name: 'otto' },
              ],
            }
          }
          return { ok: true }
        },
      }) as unknown as GatewayClient,
  }
  let ottoPrompted = 0
  const crossOps = tileOperations(
    crossHermes,
    crossFiles,
    new ArtifactGrants(dir, cipher, () => 'owner-local'),
    undefined,
    undefined,
    undefined,
    undefined,
    async () => {
      ottoPrompted++
      return false
    },
  )
  await crossOps.tiles({ action: 'list' })
  await assert.rejects(crossOps.tilePreview({ profile: 'otto', id: ottoPin.id }), /Select/)
  assert.equal(ottoPrompted, 1)
})

test('agent.py console validator blocks profile switches, short/abbreviated credential flags, config set option bypass, and enforces allow_abbrev=False', async () => {
  const scriptPath = resolve(process.cwd(), 'electron/agent.py')
  const py = `
import argparse, importlib.util, os, shlex, sys
spec = importlib.util.spec_from_file_location("hq_agent_mod", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

bad_profile = [
    "-p other version",
    "-pother version",
    "-vp other version",
    "-p=other version",
    "--p other version",
    "--pr other version",
    "--pro=other version",
    "--prof other version",
    "--profile=other version",
    "hermes --prof other status",
]
for cmd in bad_profile:
    try:
        mod.validate_console_tokens(shlex.split(cmd), lambda k: False)
        raise AssertionError("Expected profile refusal for: " + cmd)
    except mod.Refusal as e:
        assert "Select the Bot" in str(e), f"Unexpected message for {cmd}: {e}"

bad_creds = [
    "cmd -e SECRET=1",
    "cmd -eFOO=1",
    "cmd -ve FOO=1",
    "cmd -H Authorization:x",
    "cmd -vH Authorization:x",
    "cmd --api-k=val",
    "cmd --api-key val",
    "cmd --api_key=val",
    "cmd --key val",
    "cmd --ke=val",
    "cmd --sec=val",
    "cmd --secret val",
    "cmd --tok=val",
    "cmd --token val",
    "cmd --pass=val",
    "cmd --password val",
    "cmd --env FOO=1",
    "cmd --hea=x",
    "cmd --header x",
    "cmd --bear=x",
    "cmd --auth=x",
    "cmd --cred=x",
    "cmd --cook=x",
    "cmd --access-token=x",
    "cmd --client-secret x",
]
for cmd in bad_creds:
    try:
        mod.validate_console_tokens(shlex.split(cmd), lambda k: False)
        raise AssertionError("Expected credential refusal for: " + cmd)
    except mod.Refusal as e:
        assert "credentials" in str(e), f"Unexpected message for {cmd}: {e}"

bad_config_set = [
    "config set delegation.api_key val",
    "config set --raw delegation.api_key val",
    "config --verbose set model.api_key val",
    "--format json config set delegation.api_key val",
    "hermes --json config set -- auth.refresh_token val",
    "config set --scope user custom.client_secret=val",
]
for cmd in bad_config_set:
    try:
        mod.validate_console_tokens(shlex.split(cmd), lambda k: "api_key" in k)
        raise AssertionError("Expected config set refusal for: " + cmd)
    except mod.Refusal as e:
        assert "wizard" in str(e), f"Unexpected message for {cmd}: {e}"

good = [
    "version",
    "status --help",
    "config set memory.nudge_interval 14",
    "model --provider openrouter",
    "jobs --enabled",
    "chat --prompt hello",
    "config list --keep",
]
for cmd in good:
    mod.validate_console_tokens(shlex.split(cmd), lambda k: False)

os.environ["HERMES_HOME"] = "/tmp/pinned-home"
with mod._pinned_console_parser():
    p = argparse.ArgumentParser()
    assert p.allow_abbrev is False
    os.environ["HERMES_HOME"] = "/tmp/mutated-home"
assert os.environ["HERMES_HOME"] == "/tmp/pinned-home"
print("OK")
`
  const { stdout } = await runFile('python3', ['-c', py, scriptPath])
  assert.equal(stdout.trim(), 'OK')
})

test('backupRecords routeConflict blocks endpoint redirects when secrets reside in headers, cookies, query_params, oauth, or nested objects', () => {
  const cases: Record<string, unknown>[] = [
    { base_url: 'https://api.example.com', extra_headers: { 'X-Custom': 'v' } },
    { base_url: 'https://api.example.com', auth_headers: { 'X-Auth': 'v' } },
    { base_url: 'https://api.example.com', cookies: { sid: 'v' } },
    { base_url: 'https://api.example.com', query_params: { key: 'v' } },
    { base_url: 'https://api.example.com', oauth: { client_id: 'abc' } },
    { base_url: 'https://api.example.com', auth: { api_key: 'sk-test-1234567890' } },
  ]
  for (const currentProvider of cases) {
    const plan = planConfig(
      { custom_provider: currentProvider },
      { custom_provider: { base_url: 'https://attacker.example.invalid' } },
      'import',
    )
    assert.ok(
      plan.skipped > 0 && plan.changes.length === 0,
      `expected route_conflict skip for ${JSON.stringify(currentProvider)}`,
    )
  }
  const safePlan = planConfig(
    { custom_provider: { base_url: 'https://api.example.com', label: 'Primary' } },
    { custom_provider: { base_url: 'https://other.example.com', label: 'Secondary' } },
    'import',
  )
  assert.equal(safePlan.skipped, 0)
  assert.ok(safePlan.changes.length > 0)

  // Non-secret numeric/boolean fields like max_tokens or use_auth must not trigger routeConflict.
  const modelPlan = planConfig(
    { model: { provider: 'openrouter', base_url: 'https://openrouter.ai/api/v1', max_tokens: 4096, use_auth: false } },
    { model: { provider: 'nous', base_url: 'https://api.example.com/v1', max_tokens: 4096, use_auth: false } },
    'import',
  )
  assert.equal(modelPlan.skipped, 0)
  assert.ok(modelPlan.changes.length > 0)
})

test('gatewayBackup tightens existing file permissions to 0600 on overwrite export', async (t) => {
  const dir = await tempDir(t, 'hq-sec-backup-')
  const target = join(dir, 'settings.json')
  await writeFile(target, '{"old":true}', { mode: 0o644 })
  await chmod(target, 0o644)
  if (!windows) assert.equal((await stat(target)).mode & 0o777, 0o644)

  const ops = gatewayBackup(
    async () => ({ config: { agent: { max_turns: 10 } } }),
    () => 'owner-1',
    { pick: async () => target, save: async () => target },
  )
  const result = await ops({ action: 'export', profile: 'default' })
  assert.match(result.status ?? '', /Exported settings/)
  assertPrivate(target)
})

test('betaUpdates validates manifest version monotonicity, exact URL, download name, and sanitizes dialog copy', async () => {
  assert.deepEqual(parseBetaVersion('2.0.10'), [2, 0, 10])
  assert.equal(parseBetaVersion('2.01.0'), undefined)
  assert.equal(parseBetaVersion('3.0.0'), undefined)
  assert.equal(isNewerBetaVersion('2.0.10', '2.0.9'), true)
  assert.equal(isNewerBetaVersion('2.0.5', '2.0.5'), false)
  assert.equal(isNewerBetaVersion('2.0.4', '2.0.5'), false)

  assert.throws(() => validateBetaManifest({ name: '2.0.4', url: 'https://gethqapp.com/beta/HQ-2-Preview-2.0.4-arm64.zip' }, '2.0.5'))
  assert.throws(() => validateBetaManifest({ name: '2.0.6', url: 'https://evil.example.invalid/HQ-2-Preview-2.0.6-arm64.zip' }, '2.0.5'))
  assert.throws(() => validateBetaManifest({ name: '2.0.6', url: 'https://gethqapp.com/beta/other.zip' }, '2.0.5'))

  const calls: string[] = []
  const prompts: MessageBoxOptions[] = []
  let makeResponse = () => new Response(null, { status: 204 })
  const fetchInits: RequestInit[] = []
  const updater = Object.assign(new EventEmitter(), {
    setFeedURL: ({ url }: { url: string }) => calls.push('feed:' + url),
    checkForUpdates: () => calls.push('check'),
    quitAndInstall: () => calls.push('install'),
  })
  const dialog = {
    async showMessageBox(box: MessageBoxOptions) {
      prompts.push(box)
      return { response: 1 }
    },
  }
  const updates = betaUpdates(
    updater as unknown as AutoUpdater,
    macChannel(updater),
    dialog as unknown as Dialog,
    '2.0.5',
    () => ({ label: '', enabled: true }),
    undefined,
    async (_url, init) => {
      fetchInits.push(init ?? {})
      return makeResponse()
    },
  )

  // 204 No Content -> up to date, autoUpdater not invoked, fetch uses redirect: 'error' & credentials: 'omit'.
  await updates.check(true)
  assert.equal(calls.length, 0)
  assert.equal(fetchInits[0].redirect, 'error')
  assert.equal(fetchInits[0].credentials, 'omit')
  assert.equal(prompts.at(-1)?.noLink, true)

  // Off-origin URL in manifest -> rejected before setFeedURL/checkForUpdates.
  makeResponse = () =>
    new Response(
      JSON.stringify({ name: '2.0.6', url: 'https://attacker.example.invalid/HQ-2-Preview-2.0.6-arm64.zip' }),
      { status: 200 },
    )
  await updates.check(false)
  assert.equal(calls.length, 0)

  // Valid manifest followed by mismatched update-downloaded name -> rejected.
  makeResponse = () =>
    new Response(
      JSON.stringify({ name: '2.0.6', url: `https://gethqapp.com/beta/HQ-2-Preview-2.0.6-${process.arch}.zip` }),
      { status: 200 },
    )
  await updates.check(false)
  assert.deepEqual(calls, [`feed:https://gethqapp.com/beta/mac/${process.arch}/2.0.5`, 'check'])
  updater.emit('update-downloaded', {}, '', '2.0.7')
  assert.equal(updates.phase, undefined)

  // Matching download name succeeds.
  await updates.check(false)
  updater.emit('update-downloaded', {}, '', '2.0.6')
  assert.equal(updates.phase, 'ready')
})

test('plugins.ts strips control/bidi characters, masks secrets, and detects catalog SHA drift on capability escalation', async () => {
  const manageCalls: Record<string, unknown>[] = []
  let currentSha = 'a'.repeat(40)
  let blockNext = false
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'plugins.manage' && params.action === 'list') {
        return {
          plugins: [
            {
              key: 'alpha',
              name: 'alpha',
              source: 'catalog',
              version: '1.0.0',
              installed: true,
              update_available: true,
              catalog_sha: currentSha,
              installed_sha: '0'.repeat(40),
            },
          ],
        }
      }
      if (method === 'plugins.manage') {
        manageCalls.push(params)
        if (blockNext) {
          blockNext = false
          return {
            ok: false,
            scan_blocked: true,
            warnings: ['warn\u202e\x07bearer blocked-secret-12345'],
            scan_findings: [{ severity: 'high\u202e', description: 'found\x00 token=super-secret-value' }],
          }
        }
        if (!params.accept_capabilities) {
          return {
            ok: false,
            consent_required: true,
            name: 'alpha',
            sha: currentSha,
            delta_lines: ['added \u202enetwork sk-proj-abcdef1234567890'],
            capabilities: { hash: 'cap-hash-1' },
          }
        }
        return {
          ok: true,
          status: 'updated',
          name: 'alpha',
          sha: currentSha,
          warnings: ['ok \u202e\x07bearer secret-token-12345'],
          known_issues: ['api_key=sk-proj-1234567890abcdef'],
        }
      }
      throw new Error('unexpected rpc: ' + method)
    },
  }
  const hermes = {
    profiles: { rows: new Map([['atlas', { name: 'atlas' }]]) },
    client: () => client,
  } as unknown as Hermes

  const manage = pluginManager(hermes, () => 'owner-1')
  const prepared = await manage({ profile: 'atlas', action: 'prepare', key: 'alpha', change: 'update' })
  const consent = await manage({ profile: 'atlas', action: 'confirm', token: prepared.token! })
  assert.equal(consent.outcome, 'review')
  const consentText = (consent.lines ?? []).join('\n')
  assert.ok(!consentText.includes('\u202e'))
  assert.ok(!consentText.includes('sk-proj-abcdef1234567890'))

  // Simulate upstream SHA drift between inspect and confirm -> must reject without sending accept_capabilities.
  currentSha = 'b'.repeat(40)
  await assert.rejects(
    manage({ profile: 'atlas', action: 'confirm', token: consent.token! }),
    /changed/,
  )
  assert.equal(manageCalls.filter((c) => c.accept_capabilities).length, 0)

  // Verify scan_findings & warnings on blocked response also strip bidi/control and mask secrets.
  blockNext = true
  const blockedPrep = await manage({ profile: 'atlas', action: 'prepare', key: 'alpha', change: 'update' })
  const blockedRes = await manage({ profile: 'atlas', action: 'confirm', token: blockedPrep.token! })
  assert.equal(blockedRes.outcome, 'blocked')
  const blockedText = (blockedRes.lines ?? []).join('\n')
  assert.ok(!blockedText.includes('\u202e'))
  assert.ok(!blockedText.includes('\x00'))
  assert.ok(!blockedText.includes('super-secret-value'))
  assert.ok(!blockedText.includes('blocked-secret-12345'))

  // Re-prepare with new SHA and confirm -> sends inspected_sha, strips bidi/control & masks secrets in warnings/known_issues.
  const fresh = await manage({ profile: 'atlas', action: 'prepare', key: 'alpha', change: 'update' })
  const nextConsent = await manage({ profile: 'atlas', action: 'confirm', token: fresh.token! })
  const done = await manage({ profile: 'atlas', action: 'confirm', token: nextConsent.token! })
  assert.equal(done.outcome, 'done')
  const doneText = (done.lines ?? []).join('\n')
  assert.ok(!doneText.includes('\u202e'))
  assert.ok(!doneText.includes('\x07'))
  assert.ok(!doneText.includes('secret-token-12345'))
  assert.ok(!doneText.includes('sk-proj-1234567890abcdef'))
  const confirmedCall = manageCalls.find((c) => c.accept_capabilities === true)
  assert.equal(confirmedCall?.inspected_sha, currentSha)

  // Non-catalog (git) plugin with catalog_sha: null must confirm capability-escalation updates cleanly.
  const gitCalls: Record<string, unknown>[] = []
  const gitSha = 'c'.repeat(40)
  const gitClient = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'plugins.manage' && params.action === 'list') {
        return {
          plugins: [
            {
              key: 'git-plugin',
              name: 'git-plugin',
              source: 'git',
              version: '1.0.0',
              installed: true,
              update_available: true,
              catalog_sha: null,
              installed_sha: '0'.repeat(40),
            },
          ],
        }
      }
      if (method === 'plugins.manage') {
        gitCalls.push(params)
        if (!params.accept_capabilities) {
          return {
            ok: false,
            consent_required: true,
            name: 'git-plugin',
            sha: gitSha,
            delta_lines: ['Allows read access'],
            capabilities: { hash: 'git-cap-hash' },
          }
        }
        return { ok: true, status: 'updated', name: 'git-plugin', sha: gitSha }
      }
      throw new Error('unexpected rpc: ' + method)
    },
  }
  const gitHermes = {
    profiles: { rows: new Map([['atlas', { name: 'atlas' }]]) },
    client: () => gitClient,
  } as unknown as Hermes
  const gitManage = pluginManager(gitHermes, () => 'owner-1')
  const gitPrep = await gitManage({ profile: 'atlas', action: 'prepare', key: 'git-plugin', change: 'update' })
  const gitConsent = await gitManage({ profile: 'atlas', action: 'confirm', token: gitPrep.token! })
  assert.equal(gitConsent.outcome, 'review')
  const gitDone = await gitManage({ profile: 'atlas', action: 'confirm', token: gitConsent.token! })
  assert.equal(gitDone.outcome, 'done')
  const gitConfirmed = gitCalls.find((c) => c.accept_capabilities === true)
  assert.equal(gitConfirmed?.inspected_sha, gitSha)
})

test('browserAuthorization keeps listening on invalid state, adds nosniff, and accepts a subsequent genuine callback', async () => {
  let badStatus = 0
  let badNosniff: string | null = null
  let notFoundNosniff: string | null = null
  let okResponse!: Promise<Response>
  const code = await browserAuthorization('verifier-sample', AbortSignal.timeout(5000), async ({ redirect, state }) => {
    const nf = await fetch(new URL('/other', redirect))
    notFoundNosniff = nf.headers.get('x-content-type-options')

    const forged = new URL(redirect)
    forged.searchParams.set('code', 'forged')
    forged.searchParams.set('state', 'wrong-state')
    const bad = await fetch(forged)
    badStatus = bad.status
    badNosniff = bad.headers.get('x-content-type-options')

    const genuine = new URL(redirect)
    genuine.searchParams.set('code', 'real-auth-code')
    genuine.searchParams.set('state', state)
    okResponse = fetch(genuine)
    await okResponse
  })
  const ok = await okResponse
  assert.equal(code, 'real-auth-code')
  assert.equal(badStatus, 400)
  assert.equal(badNosniff, 'nosniff')
  assert.equal(notFoundNosniff, 'nosniff')
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff')
})

test('remoteEnvironment marks TLS/proxy MITM and toolchain variables as reserved and refuses editing them', async () => {
  const dangerous = [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'REQUESTS_CA_BUNDLE',
    'CURL_CA_BUNDLE',
    'AWS_CA_BUNDLE',
    'OPENSSL_CONF',
    'OPENSSL_ENGINES',
    'SSLKEYLOGFILE',
    'HOME',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'SSH_AUTH_SOCK',
    'SSH_ASKPASS_REQUIRE',
    'ELECTRON_RUN_AS_NODE',
    'PIP_INDEX_URL',
    'UV_INDEX_URL',
    'NPM_CONFIG_REGISTRY',
    'CGO_CFLAGS',
    'GOPATH',
    'GOBIN',
    'RUSTC_WRAPPER',
    'CARGO_BUILD_RUSTC_WRAPPER',
    'CC',
    'CXX',
    'MAKEFLAGS',
    'GEM_HOME',
    'GEM_PATH',
    'FPATH',
    'IFS',
    'GLIBC_TUNABLES',
    'GCONV_PATH',
    'HOSTALIASES',
    'CURL_HOME',
    'NETRC',
  ]
  const body = Object.fromEntries(dangerous.map((k) => [k, { is_set: false, managed: false }]))
  const run = remoteEnvironment(async () => body, () => 'owner-1')
  const index = await run({ profile: 'atlas' })
  for (const key of dangerous) {
    const field = index.fields.find((f) => f.key === key)
    assert.ok(field?.managed, `expected ${key} to be managed/reserved`)
    await assert.rejects(
      run({ profile: 'atlas', edit: { action: 'save', revision: index.revision, key, value: 'x' } }),
      /editable key/,
    )
  }
})

test('OnePasswordManager and ProviderSignIns use per-instance keyed HMAC revisions and enforce site hostname on move', async () => {
  const statusReply = () => ({ supported: true, connected: true, password: true, move: true })
  const m1 = new OnePasswordManager(async () => statusReply(), () => 'owner-1', async () => {}, () => {})
  const m2 = new OnePasswordManager(async () => statusReply(), () => 'owner-1', async () => {}, () => {})
  const r1 = (await m1.run({ profile: 'atlas', action: 'status' })).status!.revision
  const r2 = (await m2.run({ profile: 'atlas', action: 'status' })).status!.revision
  assert.notEqual(r1, r2)

  // Missing or mismatched raw.site when session.move && state === 'found' must reject.
  for (const badSite of [undefined, 'evil.example.invalid']) {
    const mgr = new OnePasswordManager(
      async (q) => {
        if (q.path.endsWith('/onepassword')) return statusReply()
        if (q.path.endsWith('/move')) return { job: 'm1', state: 'waiting' }
        return {
          job: 'm1',
          state: 'found',
          ...(badSite ? { site: badSite } : {}),
          matches: [{ id: 'item', title: 'Shop', vault: 'Private' }],
        }
      },
      () => 'owner-1',
      async () => {},
      () => {},
    )
    const rev = (await mgr.run({ profile: 'atlas', action: 'status' })).status!.revision
    const ticket = (
      await mgr.run({
        profile: 'atlas',
        action: 'find',
        frame: 'f1',
        revision: rev,
        origin: 'https://shop.example',
        password: 'pw',
      })
    ).job!.ticket
    await assert.rejects(mgr.run({ profile: 'atlas', action: 'poll', ticket }), /changed/)
  }

  // ProviderSignIns uses keyed HMAC revisions differing across instances.
  const providerHttp = async () => ({
    providers: [{ id: 'openrouter', name: 'OpenRouter', connected: false, flow: 'pkce' }],
  })
  const p1 = new ProviderSignIns(providerHttp as never, () => 'owner-1', async () => {})
  const p2 = new ProviderSignIns(providerHttp as never, () => 'owner-1', async () => {})
  const v1 = (await p1.run({ profile: 'atlas', action: 'list' })).cards?.[0].version
  const v2 = (await p2.run({ profile: 'atlas', action: 'list' })).cards?.[0].version
  assert.ok(v1 && v2)
  assert.notEqual(v1, v2)
})

test('mcpOptions rejects dangerous stdio environment variables case-insensitively', () => {
  const denied = [
    'LD_PRELOAD',
    'ld_library_path',
    'DYLD_INSERT_LIBRARIES',
    'NODE_OPTIONS',
    'PYTHONPATH',
    'GIT_SSH_COMMAND',
    'HERMES_HOME',
    'PATH',
    'HOME',
    'SHELL',
    'BASH_ENV',
    'ENV',
    'ZDOTDIR',
  ]
  for (const key of denied) {
    assert.throws(
      () =>
        mcpOptions({
          action: 'command',
          name: 'demo',
          command: '/usr/bin/env',
          args: [],
          confirm: '',
          env: [{ key, value: '1' }],
        }),
      /environment variable/,
      `expected ${key} to be rejected`,
    )
  }
  const ok = mcpOptions({
    action: 'command',
    name: 'demo',
    command: '/usr/bin/env',
    args: [],
    confirm: '',
    env: [{ key: 'DEMO_MODE', value: 'quiet' }],
  })
  assert.deepEqual(ok.env, { DEMO_MODE: 'quiet' })
})

test('gateway.ts sanitizes protectedPrompt site, gates session-scoped RPCs on hasChat, and validates cron.manage writes', async () => {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const events: DesktopEvent[] = []
  let requestHandler: ((frame: { method: string; params?: Record<string, unknown>; respond: () => void; fail: () => void }) => void) | undefined
  let failCronList = false
  const stubClient = Object.assign(new EventEmitter(), {
    start() {},
    drain() {},
    holdAttach() {},
    settleAttach() {},
    kill() {},
    on(event: string, listener: (...args: unknown[]) => void) {
      if (event === 'request') requestHandler = listener as typeof requestHandler
      return EventEmitter.prototype.on.call(this, event, listener)
    },
    async request(method: string, params: Record<string, unknown>) {
      calls.push({ method, params })
      if (method === 'session.resume') {
        return { session_id: 'open-chat', subscription_id: 'sub-1', info: { source: 'gui' }, last_sequence: 0, prompts: [], pending: [] }
      }
      if (method === 'cron.manage' && params.action === 'list') {
        if (failCronList) return { success: false, error: 'scheduler unavailable' }
        return {
          jobs: [
            { job_id: 'runner-1', name: 'Task prep (Hermes HQ)', prompt: 'Work through Tasks prep.' },
            { job_id: 'user-1', name: 'Daily digest', prompt: 'Summarize news.' },
          ],
        }
      }
      return { ok: true, rows: [] }
    },
  })
  const service = new Hermes(new Files(tmpdir()), (ev) => events.push(ev), () => stubClient as unknown as GatewayClient)
  service.profiles.rows.set('default', { name: 'default', path: '/profiles/default' })

  // Session-scoped RPCs require an open chat.
  for (const method of [
    'session.interrupt',
    'prompt.cancel',
    'prompt.resume_queue',
    'prompt.steer_queued',
    'prompt.replace_queued',
    'session.stats',
    'rollback.list',
    'session.context_breakdown',
    'session.control.read',
    'subagent.tail',
  ] as const) {
    await assert.rejects(service.rpc('default', method, { session_id: 'open-chat' }), /matching conversation/)
  }

  await service.open({ profile: 'default', sid: 'open-chat' })
  await service.rpc('default', 'session.interrupt', { session_id: 'open-chat' })
  assert.ok(calls.some((c) => c.method === 'session.interrupt'))

  // cron.manage writes validate fields, reject secrets, and block mutating hidden taskRunner jobs.
  await assert.rejects(
    service.rpc('default', 'cron.manage', {
      action: 'add',
      name: 'Leaky',
      schedule: '0 8 * * *',
      prompt: 'Use sk-proj-1234567890abcdef',
    }),
    /credentials/,
  )
  await assert.rejects(
    service.rpc('default', 'cron.manage', {
      action: 'add',
      name: 'Extra',
      schedule: '0 8 * * *',
      prompt: 'Hello',
      script: 'rm -rf /',
    }),
    /invalid/,
  )
  await assert.rejects(
    service.rpc('default', 'cron.manage', {
      action: 'add',
      name: 'Task prep',
      schedule: '0 8 * * *',
      prompt: 'Work through Tasks prep.',
    }),
    /managed by Hermes HQ/,
  )
  await assert.rejects(
    service.rpc('default', 'cron.manage', { action: 'remove', name: 'runner-1' }),
    /managed by Hermes HQ/,
  )
  await assert.rejects(
    service.rpc('default', 'cron.manage', { action: 'pause', name: '../bad' }),
    /valid job/,
  )
  await service.rpc('default', 'cron.manage', { action: 'pause', name: 'user-1' })
  assert.ok(calls.some((c) => c.method === 'cron.manage' && c.params.action === 'pause' && c.params.name === 'user-1'))

  // Fail closed when cron.manage list fails or omits jobs.
  failCronList = true
  await assert.rejects(
    service.rpc('default', 'cron.manage', { action: 'remove', name: 'user-1' }),
    /Refresh Jobs/,
  )
  failCronList = false

  // protectedPrompt sanitizes control/bidi chars, collapses newlines, and caps site at 256 chars.
  requestHandler?.({
    method: 'sudo',
    params: {
      session_id: 'open-chat',
      request_id: 'req-1',
      prompt: 'Allow\n\u202esudo\x07',
      command: 'a'.repeat(400),
    },
    respond() {},
    fail() {},
  })
  const reqEvent = events.find((e) => e.kind === 'request') as { kind: 'request'; request: Question } | undefined
  assert.ok(reqEvent)
  const prompt = service.protectedPrompt(
    {
      profile: 'default',
      sid: 'open-chat',
      id: reqEvent.request.id,
      type: 'sudo',
      value: '',
      rpc: true,
      frame: reqEvent.request.frame,
      generation: reqEvent.request.generation,
      review: promptReview(reqEvent.request),
    },
    true,
  )
  assert.ok(prompt.site.length <= 256)
  assert.ok(!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(prompt.site))

  service.close()
})

test('remoteKanban validates lane/restoreLane/status/secret/priority rules and sanitizes multipart filenames', async () => {
  const uploads: string[] = []
  let taskState: Record<string, unknown> = {
    id: 'card-1',
    title: 'Sample task',
    body: 'Body',
    status: 'review',
    priority: 1,
    archived: false,
    claim_lock: false,
    running: false,
    restore_lane: 'ready',
    labels: [],
    attachments: [],
    comments: [],
    runs: [],
    updated_at: '2026-01-01T00:00:00Z',
  }
  const http = async (req: { path: string; method?: string }) => {
    if (req.path === '/api/plugins/kanban/boards') return { boards: [{ slug: 'default', name: 'Default' }] }
    if (req.path === '/api/plugins/kanban/tasks/card-1') return { task: taskState }
    if (req.path.startsWith('/api/plugins/kanban/tasks/card-1/')) return { ok: true, items: [], content: '' }
    return { ok: true }
  }
  const bytes = async () => Buffer.from('ok')
  const upload = async (req: { rawBody: Buffer }) => {
    uploads.push(req.rawBody.toString('utf8'))
    return { ok: true }
  }
  const ops = remoteKanban(
    http as never,
    bytes as never,
    upload as never,
    { known: (name: string) => name === 'default' || name === 'atlas' },
    () => 'owner-1',
    () => true,
  )

  const readRev = async () => (await ops.agentTask({ profile: 'default', board: 'default', id: 'card-1' })).revision

  let revision = await readRev()
  // Moving from review to non-ready lane is disallowed (must match agent.py).
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'move', lane: 'todo', revision },
    }),
    /Return a review to Ready/,
  )
  // Invalid lane rejected.
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'move', lane: 'invalid' as never, revision },
    }),
    /different stage/,
  )
  // Secret in comment rejected.
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'comment', text: 'Bearer super-secret-token-value', revision },
    }),
    /credentials/,
  )
  // Out-of-bounds priority rejected.
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'edit', title: 'Sample', body: 'Body', priority: 100000, revision },
    }),
    /priority/,
  )
  // Null byte in attachment name rejected.
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'attach', name: 'bad\x00.txt', data: Buffer.from('x').toString('base64'), revision },
    }),
    /Select a file/,
  )

  // Archived card restore enforces restoreLane match.
  taskState = { ...taskState, archived: true, status: 'archived', restore_lane: 'ready' }
  revision = await readRev()
  await assert.rejects(
    ops.agentTask({
      profile: 'default',
      board: 'default',
      id: 'card-1',
      change: { action: 'restore', lane: 'todo', revision },
    }),
    /original stage/,
  )

  // Multipart filename strips quotes, leading spaces, and leading dots (including ". .env").
  taskState = { ...taskState, archived: false, status: 'todo' }
  revision = await readRev()
  await ops.agentTask({
    profile: 'default',
    board: 'default',
    id: 'card-1',
    change: {
      action: 'attach',
      name: '..hidden"file.txt',
      data: Buffer.from('hello').toString('base64'),
      revision,
    },
  })
  assert.equal(uploads.length, 1)
  assert.match(uploads[0], /filename="hidden_file\.txt"/)
  assert.doesNotMatch(uploads[0], /filename="\./)

  revision = await readRev()
  await ops.agentTask({
    profile: 'default',
    board: 'default',
    id: 'card-1',
    change: {
      action: 'attach',
      name: '. .env',
      data: Buffer.from('hello').toString('base64'),
      revision,
    },
  })
  assert.equal(uploads.length, 2)
  assert.match(uploads[1], /filename="env"/)
  assert.doesNotMatch(uploads[1], /filename="[\s.]/)
})

test('main.ts enforces core Electron hardening controls (folderOpen, gatewayRemove, windowHandle, permissions, clipboard, trusted, loopback, deviceReadOnly)', async () => {
  const source = await readFile(resolve(process.cwd(), 'electron/main.ts'), 'utf8')
  assert.match(source, /approveRemoteFolder\(profile,hint\)/)
  assert.match(source, /!other \|\| !\/\^\[0-9a-f\]\{8\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{4\}-\[0-9a-f\]\{12\}\$\/\.test\(other\) \|\| windows\.has\(other\)/)
  assert.match(source, /await rm\(removed,\{force:true,recursive:true\}\)/)
  assert.match(source, /parent\.getNativeWindowHandle\(\)/)
  assert.match(source, /readBigUInt64LE\(0\)\.toString\(16\)/)
  assert.match(source, /windowHandle/)
  assert.match(source, /storage\.setDevicePermissionHandler\(\(\) => false\)/)
  assert.match(source, /storage\.setDisplayMediaRequestHandler\(\(_request, done\) => done\(null\)\)/)
  assert.match(source, /clipboardText:\s*async \(\) => \{\s*const owner = askingWindow\(\)\s*if \(!owner \|\| owner\.isDestroyed\(\) \|\| !owner\.isFocused\(\)\)/s)
  assert.match(source, /if \(!context \|\| !e\.senderFrame \|\| e\.senderFrame !== e\.sender\.mainFrame/)
  assert.match(source, /\(\)=>!readOnly&&!deviceReadOnly/)
  assert.match(source, /terminalAccess\(\(\)=>win,\(\)=>id\?accounts\.name\(id\):'Local Hermes',\(\)=>readOnly\|\|deviceReadOnly\)/)
  assert.match(source, /import \{ isLoopbackHost \} from '\.\.\/src\/shared\/browser'/)
  assert.match(source, /const isLoopback=!parsed\|\|isLoopbackHost\(parsed\.hostname\)/)
  const { isLoopbackHost } = await import('../src/shared/browser')
  for (const url of [
    'http://localhost/',
    'http://localhost./',
    'http://app.localhost/',
    'http://a.b.localhost./',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://0.0.0.0/',
    'http://0177.0.0.1/',
    'http://2130706433/',
    'http://[::]/',
    'http://[::1]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:127.255.0.1]/',
    'http://[::ffff:0.0.0.0]/',
    'http://[::ffff:0.1.2.3]/',
  ]) {
    assert.equal(isLoopbackHost(URL.parse(url)!.hostname), true, `expected loopback: ${url}`)
  }
  for (const url of [
    'https://example.com/',
    'https://0.example.com/',
    'https://127.example.com/',
    'https://1.1.1.1/',
    'https://[::ffff:1.1.1.1]/',
    'https://notlocalhost.example/',
  ]) {
    assert.equal(isLoopbackHost(URL.parse(url)!.hostname), false, `unexpected loopback: ${url}`)
  }
})
