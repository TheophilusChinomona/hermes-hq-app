/**
 * Real local Hermes + deterministic loopback chat provider. This script does
 * not attach to the user's gateway and launches no cron or messaging services.
 */
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { spawn, execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
  realpath,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { strict as assert } from 'node:assert'
import { bootstrap } from '../electron/connection'
import { verifyAgent } from './check-agent'
import { checkHermesDecisions, decisionCall, decisionReply, decisionTurn } from './check-hermes-decisions'
import { deviceCall, deviceCalls, deviceReply, deviceTurn } from './check-hermes-device'
import { checkHermesPlugins } from './check-hermes-plugins'
import { checkHermesSync } from './check-hermes-sync'
import { checkHermesScheduler } from './check-hermes-scheduler'
import { checkHermesImports } from './check-hermes-imports'
import { checkHermesRemote } from './check-hermes-remote'
import { checkHermesBackup } from './check-hermes-backup'
import { checkHermesWorkflows } from './check-hermes-workflows'
import { fakeInput } from '../tests/support/fake-input'
import { maxMemoSeconds, memoRate, parseMemo, readWave, wav } from '../src/shared/voiceMemo'
import { memoMeta } from '../electron/speech'
import { transcribeClip } from '../electron/transcribe'
import { Hermes } from '../electron/gateway'
import { profileRescanDelays } from '../electron/profiles'
import { cardsFor } from '../src/shared/chatCards'
import { gatewayHttp } from '../electron/gatewayHttp'
import { changeEndpoint, editEndpoint, endpoints } from '../electron/customEndpoints'
import { usage as gatewayUsage } from '../electron/gatewayUsage'
import { Files } from '../electron/files'
import { ArtifactLibrary } from '../electron/artifactLibrary'
import { Delivery } from '../electron/delivery'
import { Recovery } from '../electron/recovery'
import type {
  GroupsCapabilitiesResult,
  GroupsCreateResult,
  GroupsLogResult,
} from '../vendor/hermes/gateway-contract.generated'
import { roomAttachments } from '../src/shared/room-files'
import type { DesktopEvent } from '../src/shared/types'
import { asksForSuggestion, checkSuggestionEvent, checkSuggestionWindow, suggestedText, suggestionHost, suggestionUsage } from './check-suggestions'

const registryOnly = process.argv[2] === '--registry'
const providersOnly = process.argv[2] === '--providers'
const local = bootstrap('default')
if (!local)
  throw new Error('This integration test needs a local Hermes source install with the gateway bootstrap.')
const patchedProvider = providersOnly && process.argv[3] === '--patched'
const originalSource = resolve(local.script, '../../..')
const bootstrapPython = local.python
const root = patchedProvider ? resolve(process.argv[4]) : originalSource
const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-sandbox-')))
const home = join(dir, '.hermes')
const version = 'hq-test-chat'
const completedText = 'The test library closes at **six**.'
const run = promisify(execFile)
const args = ['-I', resolve('tests/support/isolated.py'), root, dir]
const env = {
  HOME: homedir(),
  ...(process.argv[2] === '--plugins' ? { HQ_HERMES_PLUGIN_FIXTURE: '1' } : {}),
  PATH: ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin', process.env.HQ_TEST_MEDIA_BIN]
    .filter(Boolean).join(':'),
  LANG: 'en_US.UTF-8',
  TMPDIR: dir,
}
// The patched copy has no package-manager record of its own. Use the
// interpreter already selected for the pristine fixture, keeping its imports
// pointed at the patched tree through tests/support/isolated.py.
const python = patchedProvider ? await dashboardPython() : bootstrapPython
const decisions = process.argv[2] === '--decisions'
const release = process.argv[2] === '--release'
const suggestions = process.argv[2] === '--suggestions'
let suggestionRequests = 0
const answered: string[] = []
const referenceTurns: string[] = []
const attachmentTurns: string[] = []
const taskTurns: string[] = []
let prompts = 0,
  fileSeen = false,
  skillExpanded = false,
  groupFileSeen = false
let heldRequests = 0
let releaseTurn!: () => void
const continueQueuedTurn = new Promise<void>((done) => {
  releaseTurn = done
})
const http = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ object: 'list', data: [{ id: version, object: 'model', owned_by: 'local' }] }))
    return
  }
  let data = ''
  for await (const chunk of req) data += chunk
  const payload = JSON.parse(data)
  const userTurn = JSON.stringify(payload.messages?.at(-1) ?? payload.input ?? '')
  if (userTurn.includes('HOLD-LOCAL-QUEUE')) {
    heldRequests++
    await Promise.race([continueQueuedTurn, new Promise<void>((done) => setTimeout(done, 60000).unref())])
  }
  // Hermes also requests an unstreamed title using the caption, without the files.
  if (payload.stream && userTurn.includes('Trial binding 7319')) taskTurns.push(userTurn)
  if (payload.stream && userTurn.includes('Verify sixteen attachments.')) attachmentTurns.push(userTurn)
  if (userTurn.includes('Check selected references.')) referenceTurns.push(userTurn)
  if (userTurn.includes('SAMPLE-148') && userTurn.length > 300) skillExpanded = true
  if (data.includes('TEST-NOTE-92837')) fileSeen = true
  // Hermes expands direct @file text but makes a retained path available to
  // each addressed room member. Verify that path while the turn holds it.
  for (const message of payload.messages ?? []) {
    if (typeof message.content !== 'string') continue
    const path = message.content.match(/\[Shared attachment\] file: ([^\n]+)/)?.[1]
    if (path?.startsWith(home + '/') && (await realpath(path)).startsWith(home + '/')) {
      groupFileSeen = (await readFile(path, 'utf8')) === 'GROUP-STUDIO-92837'
    }
  }
  const id = 'chatcmpl-test-' + ++prompts,
    created = Math.floor(Date.now() / 1000)
  const model = payload.model || version
  const lastMessage = payload.messages?.at(-1)
  const reply = decisions && lastMessage?.role === 'tool' && lastMessage.tool_call_id === decisionCall.id
  if (reply) answered.push(lastMessage.content)
  const deviceResult = release && lastMessage?.role === 'tool' && String(lastMessage.tool_call_id).startsWith('local-device-')
  if (deviceResult) deviceCalls.results.push(JSON.stringify(lastMessage.content))
  const guess = suggestions && asksForSuggestion(userTurn)
  if (guess) suggestionRequests++
  const text = guess ? suggestedText : reply ? decisionReply : deviceResult ? deviceReply : userTurn.includes('second turn')
    ? 'Second turn received.'
    : completedText
  const usage = { prompt_tokens: 56, completion_tokens: 11, total_tokens: 67, ...(suggestions ? suggestionUsage : {}) }
  if (payload.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    const send = (delta: object, finish_reason: string | null = null) =>
      res.write(
        'data: ' +
          JSON.stringify({
            id,
            created,
            model,
            object: 'chat.completion.chunk',
            choices: [{ delta, index: 0, finish_reason }],
            ...(finish_reason ? { usage } : {}),
          }) +
          '\n\n',
      )
    if (decisions && userTurn.includes(decisionTurn)) {
      assert(payload.tools?.some((tool: { function?: { name: string } }) => tool.function?.name === 'clarify'))
      send({ role: 'assistant', content: null, tool_calls: [{ index: 0, ...decisionCall }] }, 'tool_calls')
      res.end('data: [DONE]\n\n')
      return
    }
    if (release && lastMessage?.role === 'user' && userTurn.includes(deviceTurn)) {
      const terminal = payload.tools?.find((tool: { function?: { name: string } }) => tool.function?.name === 'terminal')
      assert(terminal, 'The terminal tool is missing')
      deviceCalls.offered.push(!!terminal.function.parameters?.properties?.device?.enum?.includes('user'))
      send({ role: 'assistant', content: null, tool_calls: [{ index: 0, ...deviceCall() }] }, 'tool_calls')
      res.end('data: [DONE]\n\n')
      return
    }
    send({ role: 'assistant', content: '' })
    for (const part of text.split(/(?<= )/)) {
      send({ content: part })
      await new Promise((done) => setTimeout(done, 90))
    }
    send({}, 'stop')
    res.end('data: [DONE]\n\n')
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        id,
        created,
        object: 'chat.completion',
        model,
        usage,
        choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      }),
    )
  }
})
http.listen(0, '127.0.0.1')
await once(http, 'listening')
const address = http.address()
assert(address && typeof address !== 'string')
const base = 'http://' + (suggestions ? suggestionHost : '127.0.0.1') + ':' + address.port + '/v1'
await mkdir(home, { recursive: true, mode: 0o700 })
await writeFile(join(dir, '.hq-test'), '1')
await writeFile(
  join(home, 'config.yaml'),
  [
    'model:',
    '  provider: custom',
    '  default: ' + version,
    '  base_url: ' + base,
    '  context_length: 128000',
    'agent:',
    '  api_max_retries: 1',
    '  max_turns: 2',
    'telemetry:',
    '  shared_metrics:',
    '    enabled: false',
    '    send: false',
    '    offer_version: 999',
    'stt:',
    '  provider: test_voice',
    '  providers:',
    '    test_voice:',
    '      type: command',
    '      command: "/bin/echo Voice connection test passed."',
    'gateway:',
    registryOnly || providersOnly ? '  multiplex_profiles: true' : '  standalone: true',
    'platform_toolsets:',
    decisions ? '  cli: [clarify]' : release ? '  cli: [terminal]' : '  cli: []',
    decisions ? '  gui: [clarify]' : release ? '  gui: [terminal]' : '  gui: []',
    '',
  ].join('\n'),
)
await writeFile(join(home, '.env'), 'OPENAI_API_KEY=local-test-only\nOPENAI_BASE_URL=' + base + '\n', {
  mode: 0o600,
})
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const shim = join(dir, 'hermes')
await writeFile(
  shim,
  '#!/bin/sh\ncd ' +
    quote(dir) +
    '\nexec /usr/bin/env -i ' +
    Object.entries(env)
      .map(([k, v]) => k + '=' + quote(v))
      .join(' ') +
    ' ' +
    [python, ...args].map(quote).join(' ') +
    ' "$@"\n',
  { mode: 0o700 },
)
let log = ''
function gateway(name: string) {
  const proc = spawn(python, [...args, '--profile', name, 'gateway', 'run', '--sessions-only'], {
    cwd: dir,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  proc.stdout.on('data', (data) => {
    log = (log + data).slice(-3500)
  })
  proc.stderr.on('data', (data) => {
    log = (log + data).slice(-3500)
  })
  return proc
}
const owners: ReturnType<typeof gateway>[] = []
process.env.HQ_BOT_HERMES = shim
process.env.HERMES_HOME = home
process.env.HERMES_KANBAN_HOME = home
const events: DesktopEvent[] = []
const service = new Hermes(new Files(dir), (e) => {
  events.push(e)
})
const delay = (ms: number) => new Promise((done) => setTimeout(done, ms))

// The dashboard starts fresh Python processes for maintenance. Once the fixture pins its own
// install-state directory they cannot discover dependencies activated only in the parent process.
async function dashboardPython() {
  const { stdout } = await run(bootstrapPython, ['-I', '-c', `
import sys
from pathlib import Path
root = Path(sys.argv[1])
sys.path.insert(0, str(root))
try:
    from pm.environments import project_python
except ImportError:
    pass  # Older source installs use the bootstrap interpreter.
else:
    interpreter = project_python(root)
    if interpreter.is_file():
        print(interpreter)
`, originalSource], { cwd: dir, env, timeout: 10000 })
  return stdout.trim() || bootstrapPython
}
const safeLog = (msg: string) => msg.replace(/\b(?:[a-z0-9_-]{25,})\b/gi, '[omitted]').slice(-2000)
async function startGateway(name: string, expected: string) {
  const proc = gateway(name)
  owners.push(proc)
  let ready = false
  // A fresh package-manager environment still has to discover the bundled
  // plugins. Bound startup by elapsed time, independent of fast attach failures.
  const deadline = performance.now() + 45000
  for (;;) {
    if (proc.exitCode !== null || proc.signalCode)
      throw new Error('Sessions-only gateway exited with ' + (proc.signalCode ?? proc.exitCode))
    try {
      const result = await run(shim, ['--profile', name, 'gateway', 'attach', '--json'], {
        cwd: dir,
        env,
        timeout: 12000,
      })
      const grant = JSON.parse(result.stdout)
      const profile = (grant.endpoint || grant).profile_id
      assert.equal(profile, expected, 'Unexpected target. Refusing to test.')
      ready = true
      break
    } catch (e) {
      if ((e as { code: string }).code === 'ERR_ASSERTION') throw e
      if (performance.now() >= deadline) {
        console.error('Attach failed', safeLog((e as { stderr: string }).stderr || ''))
        break
      }
      await delay(320)
    }
  }
  assert(ready, 'Could not start isolated gateway')
  console.log('Verified disposable sessions-only Hermes gateway for', name)
}
async function withWindow(bundle: string | undefined, verify: (page: Page, uiDir: string, app: ElectronApplication) => Promise<void>) {
  const uiDir = await mkdtemp(join(dir, 'app-'))
  const launchEnv: NodeJS.ProcessEnv = {
    ...process.env,
    HQ_BOT_HERMES: shim,
    HQ_BOT_TEST_HOME: uiDir,
    HQ_BOT_NAME: 'Local tester',
  }
  delete launchEnv.ELECTRON_RUN_AS_NODE
  let executablePath: string | undefined
  if (bundle) {
    const plist = resolve(bundle, 'Contents/Info.plist')
    const { stdout } = await run('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', plist])
    executablePath = resolve(bundle, 'Contents/MacOS', stdout.trim())
  }
  const app = await electron.launch({
    args: ['--use-mock-keychain', ...(executablePath ? ['--user-data-dir=' + uiDir] : [process.cwd()])],
    executablePath,
    env: launchEnv as Record<string, string>,
  })
  try {
    const page = await app.firstWindow()
    const sandbox = await app.evaluate(({ app }) => app.getPath('userData'))
    assert.equal(await realpath(sandbox), await realpath(uiDir))
    console.log(
      'Verified temporary desktop storage for the',
      executablePath ? 'packaged app.' : 'development build.',
    )
    page.setDefaultTimeout(25000)
    page.on('pageerror', (e) => console.error('Renderer', e.message.slice(0, 100)))
    await verify(page, uiDir, app)
  } finally {
    await app.close()
  }
}
async function verifyCommands() {
  await startGateway('default', home)
  await service.roster({})
  assert.equal(service.profiles.rows.get('default')?.path, home)
  const repo = join(dir, 'Studio')
  const folder = join(dir, 'Studio folder')
  await mkdir(repo)
  await mkdir(folder)
  await writeFile(join(folder, 'Folder-proof-784.txt'), 'Names only, no recursive reads.')
  await writeFile(join(dir, 'Studio Note.txt'), 'Selected-document-582')
  const git = (...args: string[]) =>
    run('/usr/bin/git', args, { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  await git('init', '-q')
  await writeFile(join(repo, 'example.txt'), 'Reviewed-change-317\n')
  await git('add', '--', 'example.txt')
  await writeFile(join(repo, 'example.txt'), 'Unreviewed-change-206\n')
  await withWindow(process.argv[3], async (page, uiDir, app) => {
    const box = page.getByRole('textbox', { name: 'Prompt' })
    const panel = page.getByRole('dialog').last()
    const tray = page.locator('.attachment-tray')
    const command = async (request: string, action: string) => {
      await box.fill(request)
      await box.press('Enter')
      await panel.getByRole('button', { name: action, exact: true }).click()
    }
    const close = async () => {
      await panel.getByRole('button', { name: 'Close dialog' }).click()
      await panel.waitFor({ state: 'detached' })
      assert.equal(await box.inputValue(), '')
    }
    await box.fill('Start a separate test conversation.')
    await box.press('Enter')
    await page.locator('.message.assistant').first().waitFor()
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
    const chat = await service.open({ profile: 'default' })
    const sid = chat.sid
    assert(sid && chat.cwd === dir)
    for (const [name, expected] of [
      ['status', /status/i], ['usage', /tokens/i], ['context', /context/i],
      ['tools', /\S/], ['reasoning', /Reasoning/],
    ] as const) {
      await command('/' + name, 'Run /' + name)
      await panel.locator('.report').waitFor()
      assert.match(await panel.locator('.report').innerText(), expected)
      await close()
    }
    console.log('Verified five command reports in a live, disposable chat.')
    for (const [request, action, expected] of [
      ['/side Check Friday', 'Ask on the side', 'Side question accepted.'],
      ['/background Check Monday', 'Start background task', 'Background task accepted.'],
    ]) {
      await command(request, action)
      await panel.getByText(expected, { exact: true }).first().waitFor()
      await close()
    }
    const read = () => page.evaluate((sid) => window.hq.call('commandHistory', { profile:'default', sid }), sid)
    for (let i = 0; i < 160 && (await read()).filter(row => row.state === 'done').length < 7; i++) await delay(150)
    const sides = (await read()).filter(row => ['btw', 'bg'].includes(row.kind))
    assert.deepEqual(sides.map(row => row.kind).sort(), ['bg','btw'])
    for (const row of sides) {
      assert.equal(row.state, 'done')
      assert.equal(row.text, completedText)
    }
    assert.equal((await readFile(join(uiDir, 'command-history.bin'))).includes('Check Friday'), false)
    assert.equal((await service.open({profile:'default',sid})).rows.filter(row=>row.role==='user').length,1)
    console.log('Verified two off-transcript, device-only side answers against the running gateway.')
    const controls = () => service.modelControls({profile:'default', sid})
    assert.equal((await controls()).fullAccess, false)
    for (const on of [true, false]) {
      await command('/yolo ' + (on?'on':'off'), 'Review full access')
      const confirm = panel.getByRole('button', { name: on?'Allow full access':'Turn off full access', exact: true })
      await confirm.waitFor()
      assert.equal((await controls()).fullAccess, !on)
      await confirm.click()
      await panel.getByText('Full access ' + (on?'enabled':'disabled') + ' for this chat.', {exact:true}).waitFor()
      assert.equal((await controls()).fullAccess, on)
      await close()
    }
    console.log('Verified explicit full-access review, session-only change and restoration in the disposable chat.')
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({canceled:false, filePaths:[folder]})
    }, repo)
    await box.fill('Check selected references. @file:Studio')
    await page.getByRole('option', {name:/Studio Note\.txt/}).click()
    await tray.getByText('Studio Note.txt', {exact:true}).waitFor()
    await box.fill('Check selected references. @folder:Studio')
    await page.getByRole('option', {name:/Studio folder.*Attach folder/}).click()
    await tray.getByText('Studio folder', {exact:true}).waitFor()
    await box.fill('Check selected references. @staged')
    await box.press('Enter')
    await panel.getByText(/Reviewed-change-317/).waitFor()
    assert.doesNotMatch(await panel.innerText(), /Unreviewed-change-206/)
    await panel.getByRole('button', { name:'Attach changes' }).click()
    await tray.getByText(/Staged changes/).waitFor()
    await box.fill('Check selected references.')
    await box.press('Enter')
    await page.locator('.message.assistant').nth(1).waitFor()
    await page.getByRole('button', { name:'Start voice chat' }).waitFor()
    assert.equal(referenceTurns.length, 1)
    assert.match(referenceTurns[0], /Reviewed-change-317/)
    assert.doesNotMatch(referenceTurns[0], /Unreviewed-change-206/)
    assert.match(referenceTurns[0], /Selected-document-582/)
    assert.match(referenceTurns[0], /Folder-proof-784/)
    await page.reload()
    await page.locator('.message.assistant').nth(1).waitFor()
    assert.equal((await read()).filter(row=>row.state==='done').length, 7)
    assert.doesNotMatch(await page.locator('.message.user').last().innerText(), /Reviewed-change|Selected-document|Folder-proof/)
    const history = await service.open({profile:'default',sid})
    const texts = history.rows.filter(row=>row.role==='user').map(row=>row.text)
    assert.equal(texts.length,2)
    assert.match(texts[1], /Staged changes/)
    assert.doesNotMatch(texts[1], /Reviewed-change|Selected-document|Folder-proof/)
    console.log('Verified live file and folder expansion and the reviewed Git patch in a single model request. The reloaded transcript kept the short labels.')
    // A task-bound chat should send only the reviewed message, then stay
    // accessible through its task without becoming an ordinary side chat.
    const {prepareTasks}=await import('../tests/support/tasks')
    await prepareTasks(home)
    const rail=page.getByRole('navigation',{name:'Workspace'})
    await rail.getByRole('button',{name:'More',exact:true}).click()
    await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Tasks',exact:true}).click()
    const tasks=page.getByRole('main',{name:'Tasks',exact:true})
    const bookTitle = 'Bind the trial book'
    await tasks.getByLabel('Task title',{exact:true}).fill(bookTitle)
    await tasks.getByRole('button',{name:'Task options'}).click()
    await tasks.getByRole('combobox',{name:'Assigned to'}).selectOption('together')
    await tasks.getByLabel('Notes',{exact:true}).fill('Trial binding 7319')
    await tasks.getByRole('button',{name:'Add and open chat'}).click()
    await page.waitForFunction(()=>document.querySelector<HTMLTextAreaElement>('#composer')?.value?.includes('Trial binding 7319'))
    assert.equal(taskTurns.length,0)
    const request = await box.inputValue()
    assert(request.includes('ask me which parts'))
    const saved=await page.evaluate(async title=>(await window.hq.call('tasks',{profile:'default'})).tasks.find(t=>t.title===title),bookTitle)
    const session=saved?.chat?.session_id
    assert(session && session!==sid && saved.chat?.profile==='default')
    await box.press('Enter')
    await page.locator('.message.assistant').first().waitFor()
    assert.equal(taskTurns.length,1)
    assert(taskTurns[0].includes('Trial binding 7319') && taskTurns[0].includes(saved.id))
    const stored = await service.open({profile:'default',sid:session})
    assert(taskTurns[0].includes(JSON.stringify(request).slice(1,-1)))
    assert.deepEqual(stored.rows.filter(r=>r.role==='user').map(r=>r.text),['Help me with “Bind the trial book”'])
    assert.doesNotMatch(await page.locator('.message.user').last().innerText(), /Trial binding 7319|Task id/)
    const ordinary=await service.sessions({profile:'default',scope:'stored',query:bookTitle})
    assert(!ordinary.sessions.some(item=>item.session_id===session))
    console.log('Verified an assigned task, one reviewed send to the isolated provider and the linked hidden conversation after reopening.')
  })
}

async function verifyHistory() {
  const profile = 'default'
  const paged = 'hq-index-sample'
  // This in-memory test vault lets the recovery journal reopen across instances.
  // Only random handles reach disk. The contents are entirely fictional.
  const memory = new Map<string, string>()
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => {
      const id = crypto.randomUUID()
      memory.set(id, text)
      return Buffer.from(id)
    },
    decryptString: (handle: Buffer) => {
      const text = memory.get(handle.toString())
      assert(text)
      return text
    },
  }
  const storage = join(dir, 'review')
  const journal = () => new Recovery(storage, cipher, () => home)
  const earlier = crypto.randomUUID()
  const latest = crypto.randomUUID()
  const absent = crypto.randomUUID()
  for (const [id, text] of [
    [earlier, 'Check the earlier example.'],
    [latest, 'Check the latest example.'],
    [absent, 'Nothing has arrived yet.'],
  ]) {
    await journal().track(
      { profile, id, text, files: [], sid: paged, after: 0 },
      async (assign) => {
        // Rows without an input ID match by text only when the entry has no digest of its own.
        assign(paged)
        return { accepted: false }
      },
      () => assert.fail('Could not retain the draft'),
    )
  }
  await run(shim, ['fixture-history'], { cwd: dir, env, timeout: 30000 })
  await startGateway('default', home)
  assert.equal((await service.roster({})).length, 1)
  assert.equal(service.profiles.rows.get('default')?.path, home)
  const library = new ArtifactLibrary(
    storage,
    cipher,
    () => home,
    (owner) => service.client(owner),
  )
  const index = await library.list({ profile })
  assert.equal(index.failed, 0)
  const files = index.items
    .filter((r) => r.sid === paged)
    .map((r) => r.file.name)
    .sort()
  assert.deepEqual(files, ['early-plan.md', 'latest-report.md'])
  const delivery = new Delivery(journal(), service, { rpc: async () => assert.fail('Unexpected group call') })
  const review = await delivery.review(profile, paged)
  assert.deepEqual(new Set(review.accepted), new Set([earlier, latest]))
  assert.deepEqual(review.waiting.map((r) => r.payload.id), [absent])
  assert.equal(await delivery.check(profile, absent), 'unconfirmed')
  assert.deepEqual(
    journal()
      .list()
      .map((item) => item.id),
    [absent],
  )
  assert(!service.hasChat(profile, paged))
  assert.equal(prompts, 0)
  console.log(
    'Verified two file references across 114 stored rows, two recovered deliveries and one retained draft.',
  )
  for (let pass = 0; pass < 2; pass++) {
    const voice = await service.open({profile, sid:'hq-voice-sample'})
    assert.deepEqual(voice.rows.map(row => row.text), [
      'Proof the index.', 'Two changes.', 'Voice Chat · 4:12\n\nYou: Proof the index.\n\nVoice: Two changes.',
    ])
    assert.deepEqual(voice.rows.at(-1)?.voiceFolds, ['u:22744bde+a:54e51af4'])
  }
  console.log('Verified a v1 voice transcript and its original turns across two Hermes opens.')
  const activity = await gatewayUsage(gatewayHttp(service), 365)
  assert.equal(activity.bots.length, 1)
  assert.ok(activity.sessions && activity.sessions > 1)
  assert.equal(activity.sessions, activity.daily.reduce((a, b) => a + (b.sessions || 0), 0))
  console.log('Verified daily activity against the isolated Hermes history database.')
  const longId = 'hq-long-outcomes'
  for (let pass = 0; pass < 2; pass++) {
    const reads: number[] = []
    const gateway = gatewayHttp(service)
    service.displayHistory.source = async request => {
      assert.equal(request.profile, profile)
      assert.equal(request.path, '/api/sessions/' + longId + '/messages')
      assert.equal(request.query?.inline_images, 'false')
      assert(Number(request.query?.limit) <= 270)
      reads.push(Number(request.query?.offset))
      return gateway(request)
    }
    const firstPage = await service.open({profile, sid:longId})
    const rows = [...firstPage.rows]
    let next = firstPage.next
    let pages = 1
    while (next) {
      assert(++pages <= 6)
      const page = await service.history({profile, sid:longId, cursor:next})
      assert(!page.reset)
      rows.unshift(...page.rows)
      next = page.next
    }
    assert.equal(pages,5)
    assert(reads.length > 1 && reads.length < pages && reads[0] === 0 && reads.at(-1)! >= 180)
    assert.equal(new Set(rows.map(row=>row.id)).size, rows.length)
    assert.equal(rows.filter(row => row.role === 'assistant').length, 190)
    assert.deepEqual(rows.filter(row=>row.role==='note').map(row=>row.text),
      [0,41,160,189].map(n=>'Model changed to section-'+n+' · fixture'))
    assert.equal(rows.filter(row => row.name === 'todo' && row.toolFailed).length,1)
    const cards = rows.flatMap(cardsFor)
    assert.equal(cards.filter(c => c.kind === 'task' && c.title === 'First chapter').length,1)
    assert.equal(cards.filter(c => c.kind === 'offer' && c.title === 'Last chapter').length,1)
    assert(!JSON.stringify(rows).includes('HIDDEN_RECEIPT_FIELD'))
  }
  service.displayHistory.source = gatewayHttp(service)
  console.log('Verified 390 stored messages across five bounded pages with four model changes, a failure, a receipt and a proposal.')
  {
    const {agentOperations,chatLinkStore} = await import('../electron/agent')
    const {taskChats}=await import('../electron/taskChat')
    const {createOwnedChat}=await import('../electron/ownedChat')
    const {prepareTasks}=await import('../tests/support/tasks')
    await prepareTasks(home)
    const api=agentOperations(service.profiles)
    const item=await api.taskCreate({profile,fields:{title:'Bind the catalogue',who:'together',bot:profile}})
    const open=taskChats({owner:name=>service.profiles.rows.get(name)?.path, list:api.tasks,
      create:(name,params,verify)=>createOwnedChat(service.client(name),name,params,verify),
      link:chatLinkStore(service.profiles)})
    const stored=await open({profile,bot:profile,id:item.id,rev:item.rev})
    assert(stored.chat?.session_id)
    const taskSession=stored.chat.session_id
    const chat=await service.open({profile,sid:taskSession})
    assert.equal(chat.sid,taskSession)
    assert(!chat.readonly && !chat.running && !chat.rows.length)
    assert.equal((await api.tasks({profile})).tasks.find(t=>t.id===item.id)?.chat?.session_id,taskSession)
    const visible=await service.sessions({profile,scope:'stored',query:item.title})
    assert(!visible.sessions.some(t=>t.session_id===taskSession))
    console.log('Verified dedicated hidden task chat creation and linked reopening in the installed Hermes add-on.')
  }
  const pagedId = 'hq-paged-receipts'
  for (let pass = 0; pass < 2; pass++) {
    const recent = await service.open({profile, sid:pagedId})
    assert(recent.next && !recent.reset && !recent.readonly)
    assert(recent.rows.some(row => row.role==='note' && row.text.includes('newer-model')))
    assert(!recent.rows.some(row => row.text.includes('previous-model')))
    assert(recent.rows.flatMap(cardsFor).some(c => c.kind==='offer' && c.title==='Later review'))
    const prior = await service.history({profile, sid:pagedId, cursor:recent.next})
    assert(!prior.next && !prior.reset)
    assert(prior.rows.some(row => row.name==='todo' && row.toolFailed))
    assert(prior.rows.flatMap(cardsFor).some(c => c.kind==='task' && c.title==='Earlier receipt'))
    const combined = [...prior.rows, ...recent.rows]
    assert.equal(new Set(combined.map(row=>row.id)).size,combined.length)
    assert.deepEqual(combined.filter(row=>row.role==='note').map(row=>row.text), [
      'Model changed to previous-model · fixture', 'Model changed to newer-model · fixture',
    ])
    assert(!JSON.stringify(combined).includes('HIDDEN_RECEIPT_FIELD'))
  }
  console.log('Verified 121 stored messages with both model changes, a tool failure, receipt and proposal across the 90-row boundary.')
  const sid = 'hq-history-sample'
  for (let pass = 0; pass < 2; pass++) {
    const chat = await service.open({ profile: 'default', sid })
    assert.equal(chat.sid, sid)
    assert(!chat.readonly && !chat.reset && !chat.next)
    const cards = chat.rows.flatMap(cardsFor)
    assert.equal(
      chat.rows.filter((r) => r.role === 'note' && r.text.includes('Model changed to mock-model')).length,
      1,
    )
    assert(chat.rows.some((r) => r.name === 'todo' && r.toolFailed))
    assert(cards.some((c) => c.kind === 'task' && c.title === 'File a sample'))
    assert(
      cards.some((c) => c.kind === 'offer' && c.title === 'Test list' && c.details.includes('Send a sample')),
    )
    assert(!JSON.stringify(chat.rows).includes('HIDDEN_RECEIPT_FIELD'))
  }
  console.log(
    'Verified a model change, a tool failure, a saved receipt and a proposal after Hermes storage and resume.',
  )
  await withWindow(process.argv[3], async (page, _uiDir, app) => {
    await page.getByRole('tab', { name: 'Sessions' }).click()
    const sessions = page.getByRole('tabpanel', { name: 'Sessions' })
    await sessions.getByRole('button', { name: /Example history/ }).click()
    const chat = page.locator('.chat .transcript')
    // Plain text can appear first while the full conversation loads.
    await chat.locator('.chat-history').getByText('The example is ready.', { exact: true }).waitFor()
    const shown = await chat.innerText()
    assert.match(shown, /Model changed to mock-model/)
    assert.match(shown, /File a sample/)
    assert.match(shown, /Test list/)
    assert.match(shown, /Send a sample/)
    assert.doesNotMatch(shown, /HIDDEN_RECEIPT_FIELD|active model for this chat/)
    assert(
      (await chat.locator('.tool-group details summary').allTextContents()).some((t) =>
        /todo.*Failed/i.test(t),
      ),
    )
    console.log('Verified the four recovered items in the Electron conversation.')
    await sessions.getByRole('button', {name:/Sample voice history/}).click()
    const record = chat.locator('.voice-record')
    await record.locator('summary').press('Enter')
    assert.match(await record.innerText(), /Voice Chat · 4:12/)
    assert.match(await record.innerText(), /You: Proof the index./)
    assert.doesNotMatch(await chat.innerText(), /NO_REPLY|From the app|folded:/)
    assert.equal(await chat.locator('.message').count(), 1)
    await record.getByRole('button', {name:'Show original messages (2)'}).press('Enter')
    await chat.getByText('Two changes.',{exact:true}).waitFor()
    assert.equal(await chat.locator('.message').count(), 3)
    await record.getByRole('button', {name:'Hide original messages (2)'}).press('Enter')
    await chat.getByText('Two changes.',{exact:true}).waitFor({state:'hidden'})
    assert.equal(await chat.locator('.message').count(), 1)
    console.log('Verified the Mac speech disclosure and both original rows without exposing metadata.')
    await sessions.getByRole('button', {name:/Long review/}).click()
    await chat.locator('.chat-history').getByText('Section 189 is ready.',{exact:true}).waitFor()
    const loadEarlier = chat.getByRole('button',{name:'Load earlier messages'})
    // A long chat draws only the rows near the view. Show every loaded row to check the whole history.
    const shows = async (text: string) => {
      const all = chat.getByRole('button',{name:'Show all loaded messages'})
      const row = chat.getByText(text,{exact:true})
      await all.or(row).first().waitFor()
      if (await all.count() && await all.getAttribute('aria-pressed') !== 'true') await all.press('Enter')
      await row.waitFor()
    }
    for (const n of [120,75,30,0]) {
      // Reaching the top also loads a page, so a press can bring more than one.
      if (!await chat.getByText('Section '+n+' is ready.',{exact:true}).count())
        await loadEarlier.press('Enter').catch(() => {})
      await shows('Section '+n+' is ready.')
    }
    assert.equal(await loadEarlier.count(),0)
    const book = await chat.innerText()
    for (const label of ['First chapter','Last chapter',...[0,41,160,189].map(n=>'Model changed to section-'+n)])
      assert.equal(book.split(label).length,2,label)
    assert.equal((book.match(/Section \d+ is ready\./g) || []).length,190)
    assert.doesNotMatch(book,/HIDDEN_RECEIPT_FIELD|active model for this chat/)
    console.log('Verified all five long history pages by keyboard in the Mac window, with one copy of each outcome.')
    await sessions.getByRole('button', {name:/Two pages of outcomes/}).click()
    await chat.getByText('The later review is ready.',{exact:true}).waitFor()
    await chat.getByRole('button',{name:'Load earlier messages'}).click()
    await shows('The earlier review is ready.')
    const both = await chat.innerText()
    for (const label of ['Earlier receipt','Later review','Model changed to previous-model','Model changed to newer-model'])
      assert.equal(both.split(label).length,2,label)
    assert.doesNotMatch(both, /HIDDEN_RECEIPT_FIELD|active model for this chat/)
    console.log('Verified scrolling back through both pages in Electron without leaking private fields or duplicating outcomes.')
    if (process.platform === 'darwin') {
      const openSearch = async () => {
        await app.evaluate(({ Menu }) => {
          const command = Menu.getApplicationMenu()?.items
            .flatMap(group => group.submenu?.items ?? [])
            .find(item => item.label === 'Search Sessions…')
          if (!command?.enabled) throw Error('Missing Mac session search command.')
          command.click()
        })
        const pageList = page.getByRole('main', { name: 'Sessions' })
        const field = pageList.getByRole('searchbox', { name: 'Search all chats' })
        await field.waitFor()
        return { pageList, field }
      }
      const { pageList, field } = await openSearch()
      await field.fill('persimmon')
      await field.press('Enter')
      const result = pageList.locator('.session-conversation').filter({ hasText: 'Two pages of outcomes' })
      await result.locator('mark').waitFor()
      assert.equal(await result.locator('mark').textContent(), 'persimmon')
      assert.doesNotMatch(await pageList.innerText(), /HIDDEN_RECEIPT_FIELD|active model for this chat|>>>|<<</)
      await result.press('Enter')
      await chat.getByText('The later review is ready.', { exact: true }).waitFor()
      await openSearch()
      assert.equal(await field.inputValue(), 'persimmon')
      await field.fill('cattleya')
      await field.press('Enter')
      await pageList.getByText('No matching chats.', { exact: true }).waitFor()
      assert.equal(await pageList.locator('.session-conversation').count(), 0)
      assert.doesNotMatch(await pageList.innerText(), /cattleya|interim interim/i)
      await field.fill('persimmon')
      await field.press('Enter')
      await result.locator('mark').waitFor()
      await field.fill('HIDDEN_RECEIPT_FIELD')
      await field.press('Enter')
      await pageList.getByText('No matching chats.', { exact: true }).waitFor()
      assert.equal(await pageList.locator('.session-conversation').count(), 0)
      console.log('Verified Mac search finds older message text, restores the query and excludes hidden tool data.')
      console.log('Verified a truncated index entry cannot reveal private reasoning in Mac search.')
    }
  })
}
async function verifyProviders() {
  const profile = 'fixture-provider'
  const named = join(home, 'profiles', profile)
  await mkdir(named, { recursive: true, mode: 0o700 })
  for (const file of ['.env', 'config.yaml']) await copyFile(join(home, file), join(named, file))
  await startGateway('default', home)
  await service.roster({})
  assert.equal(service.profiles.rows.get(profile)?.path, named)
  const api = gatewayHttp(service)
  const untouched = await endpoints(api, { profile: 'default' })
  const endpoint = {
    id: '', name: 'Fixture studio', url: base + '/sandbox', model: version,
    mode: 'chat_completions', discover: true,
  }
  const key = 'fixture-' + crypto.randomUUID()
  const read = async () => {
    const all = await endpoints(api, { profile })
    assert(!JSON.stringify(all).includes(key))
    return all.find((item) => item.name === endpoint.name)
  }
  const stored = async () => (await readFile(join(named, '.env'), 'utf8')).includes(key)
  const models = await editEndpoint(api, { profile, endpoint, key, test: true })
  assert.deepEqual(models?.models, [version])
  assert.equal(await read(), undefined)
  await editEndpoint(api, { profile, endpoint, key, test: false })
  const saved = await read()
  assert(saved && saved.keySet && !saved.current && await stored())
  await editEndpoint(api, { profile, endpoint: { ...saved, discover: false }, before: saved, key: '', test: false })
  const edited = await read()
  assert(edited && !edited.discover && edited.keySet && await stored())
  await assert.rejects(changeEndpoint(api, { profile, action: 'delete', before: saved }), /changed/)
  await editEndpoint(api, { profile, endpoint: edited, before: edited, removeKey: true, test: false })
  const cleared = await read()
  assert(cleared && !cleared.keySet && !(await stored()))
  await editEndpoint(api, { profile, endpoint: cleared, before: cleared, key, test: false })
  const rekeyed = await read()
  assert(rekeyed?.keySet && await stored())
  await changeEndpoint(api, { profile, action: 'activate', before: rekeyed })
  const active = await read()
  assert(active?.isDefault)
  const clearActive = () =>
    editEndpoint(api, { profile, endpoint: active, before: active, removeKey: true, test: false })
  if (active.canClearKey) {
    // The intent must still match the default inside the gateway's write lock.
    await assert.rejects(api({
      profile,
      path: '/api/providers/custom-endpoints',
      method: 'POST',
      body: { id: active.id, name: active.name, base_url: active.url, model: active.model, api_key: '',
              clear_current_key: false },
    }))
    assert((await read())?.keySet && await stored())
    await clearActive()
    const current = await read()
    assert(current?.isDefault && !current.keySet)
    assert(!(await stored()), 'An active model still has the endpoint credential')
    await changeEndpoint(api, { profile, action: 'delete', before: current })
    console.log('Verified removing the active model and provider key without changing the default.')
  } else {
    assert(!patchedProvider, 'The patched gateway did not offer active key removal')
    await assert.rejects(clearActive(), /another default/)
    assert((await read())?.keySet && await stored())
    const alternate = { ...endpoint, url: base + '/another', name: 'Other studio' }
    await editEndpoint(api, { profile, endpoint: alternate, test: false })
    const other = (await endpoints(api, { profile })).find((item) => item.name === alternate.name)
    assert(other)
    await changeEndpoint(api, { profile, action: 'activate', before: other })
    const previous = await read()
    assert(previous && !previous.current && previous.canClearKey)
    await editEndpoint(api, { profile, endpoint: previous, before: previous, removeKey: true, test: false })
    const current = await read()
    assert(current && !current.keySet && !current.current)
    await changeEndpoint(api, { profile, action: 'delete', before: current })
    assert((await endpoints(api, { profile })).find((item) => item.id === other.id)?.isDefault)
    console.log('Verified switching defaults before clearing an older gateway’s key.')
  }
  assert(!(await stored()), 'An active model still has the endpoint credential')
  assert.equal(await read(), undefined)
  await editEndpoint(api, { profile, endpoint, key, test: false })
  const replacement = await read()
  assert(replacement?.keySet && await stored())
  await changeEndpoint(api, { profile, action: 'activate', before: replacement })
  const withKey = await read()
  assert(withKey?.isDefault && withKey.keySet)
  await changeEndpoint(api, { profile, action: 'delete', before: withKey })
  assert.equal(await read(), undefined)
  assert(!(await stored()), 'Deleting the active provider must detach its key')
  assert.deepEqual(await endpoints(api, { profile: 'default' }), untouched)
  assert(!(await readFile(join(home, '.env'), 'utf8')).includes(key))
  console.log('Custom provider discovery, add, keep, stale edit, clear, default, delete and Bot isolation passed.')
}

async function verifyRegistry() {
  const suffix = crypto.randomUUID().slice(0, 8)
  const profile = 'fixture-old-' + suffix,
    next = 'fixture-new-' + suffix
  const named = join(home, 'profiles', profile)
  await mkdir(join(named, 'cron'), { recursive: true, mode: 0o700 })
  await copyFile(join(home, 'config.yaml'), join(named, 'config.yaml'))
  await copyFile(join(home, '.env'), join(named, '.env'))
  // A disabled fixture verifies the job file moves with its profile.
  // Sessions-only mode never starts a scheduler or a messaging platform.
  const paused = {
    id: 'example-paused',
    enabled: false,
    name: 'Fixture',
    prompt: 'Fixture',
    state: 'paused',
    schedule: { kind: 'cron', expr: '0 0 1 1 *' },
    deliver: 'local',
  }
  await writeFile(join(named, 'cron/jobs.json'), JSON.stringify({ jobs: [paused] }), { mode: 0o600 })
  await startGateway('default', home)
  const roster = await service.roster({})
  assert.equal(roster.length, 2)
  assert.equal(service.profiles.rows.get('default')?.path, home)
  assert.equal(service.profiles.rows.get(profile)?.path, named)
  assert.equal(await realpath(named), named)
  const before = await service.profiles.edit({ profile, changes: { name: 'Studio', pinned: true } })
  assert.equal(before.pinned, true)
  const opened = await service.open({ profile })
  const receipt = await service.send({
    profile,
    id: crypto.randomUUID(),
    sid: opened.sid,
    text: 'When does the test library close?',
    files: [],
  })
  const done = () =>
    events.some((e) => e.kind === 'chat' && e.type === 'message.complete' && e.sid === receipt.sid)
  for (let i = 0; i < 300 && !done(); i++) await delay(100)
  assert(done(), 'No synthetic reply')
  const original = await service.open({ profile })
  assert(original.rows.some((m) => m.text === completedText))
  const gateway = gatewayHttp(service)
  await service.roster({})
  const activity = await gatewayUsage(gateway, 30, roster.map(bot => bot.id))
  assert.equal(activity.totalBots, 2)
  assert.equal(activity.bots.length, 2)
  const namedReport = activity.bots.find(bot => bot.profile === profile)
  assert.ok(namedReport?.sessions && namedReport.sessions >= 1)
  const defaultReport = activity.bots.find(bot => bot.profile === 'default')
  assert.equal(defaultReport?.sessions, 0)
  assert.equal(namedReport.tokens, activity.tokens)
  assert.equal(activity.sessions, activity.daily.reduce((a, b) => a + (b.sessions || 0), 0))
  console.log('Verified independent usage for an active and an unused Bot on one gateway.')
  const bot = await service.profiles.changeHandle(
    { profile, displayName: 'Studio', confirmation: profile, next },
    gateway,
  )
  assert.equal(bot.id, next)
  assert.equal(bot.pinned, true)
  service.forgetProfile(profile)
  console.log('Verified handle and pin')
  const moved = join(home, 'profiles', next)
  assert.equal(await realpath(moved), moved)
  assert.equal(service.profiles.rows.get(next)?.path, moved)
  assert.deepEqual(JSON.parse(await readFile(join(moved, 'cron/jobs.json'), 'utf8')).jobs, [paused])
  const restored = await service.open({ profile: next })
  assert.equal(restored.sid, original.sid)
  assert.deepEqual(
    restored.rows.map((r) => r.text),
    original.rows.map((r) => r.text),
  )
  console.log('Verified renamed profile, same session, identical text and paused job')
  await service.roster({})
  assert(await service.profiles.canRemove({ profile: next, confirmation: next, displayName: 'Studio' }))
  assert.equal(await realpath(moved), moved)
  const deleted = await gateway({
    profile: next,
    path: '/api/profiles/' + encodeURIComponent(next),
    method: 'DELETE',
    purpose: 'native-profile-registry',
    timeout: 60000,
  })
  assert.equal(deleted.ok, true)
  service.forgetProfile(next)
  let left = await service.roster({})
  for (const ms of profileRescanDelays) {
    if (left.length === 1) break
    if (!ms) continue
    await delay(ms)
    left = await service.roster({})
  }
  assert.equal(left.length, 1)
  assert.equal(left[0].id, 'default')
  console.log('Verified removal of disposable named profile with a profile-specific ticket')
}
async function verifyMemo(
  page: Page,
  sid: string,
  storage: string,
  profile = 'page-turner',
  beforeSend?: () => Promise<void>,
) {
  // The only microphone is an in-memory tone. Everything after capture uses the
  // application's recorder, speech provider, file attachment and history APIs.
  const caption = 'Compare this tone with the original.'
  const words = 'Voice connection test passed.'
  // An explicit Hermes command disables direct source lookup. Use the gateway
  // in the disposable home, which has the same deterministic speech provider.
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  const relay = settings.getByRole('switch', { name: 'Gateway transcription' })
  assert.equal(await relay.getAttribute('aria-checked'), 'false')
  await relay.click()
  assert.equal(await relay.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  await settings.waitFor({ state: 'hidden' })
  await fakeInput(page)
  await page.getByRole('textbox', { name: 'Prompt' }).fill(caption)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  await dialog.getByRole('button', { name: 'Record voice memo' }).click()
  await dialog
    .locator('time')
    .filter({ hasText: /0:0[1-9]/ })
    .waitFor()
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await page.locator('html[data-live="0"]').waitFor()
  await dialog.getByRole('button', { name: 'Transcribe memo' }).click()
  const transcript = dialog.getByRole('textbox', { name: 'Transcript', exact: true })
  const failure = dialog.getByRole('alert')
  await transcript.or(failure).first().waitFor({ timeout: 50000 })
  if (await failure.isVisible()) throw new Error(await failure.innerText())
  assert.equal(await transcript.inputValue(), words)
  await dialog.getByRole('button', { name: 'Add to draft' }).click()
  await page.locator('.attachment-tray .memo-playback').waitFor()
  const attachments = join(storage, 'Attachments')
  const files = (await readdir(attachments, { recursive: true })).filter((p) => p.endsWith('/voice-memo.wav'))
  assert.equal(files.length, 1)
  const original = await readFile(join(attachments, files[0]))
  const seconds = readWave(Uint8Array.from(original).buffer)
  assert(seconds > 0.4 && original.subarray(44).some((b) => b !== 0))
  if (beforeSend) {
    await beforeSend()
    await page.locator('.attachment-tray .memo-playback').waitFor()
    assert.equal(await page.getByRole('textbox', { name: 'Prompt' }).inputValue(), caption)
  }
  const previous = await page.locator('.message.assistant').count()
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await page.locator('.message.assistant').nth(previous).waitFor()
  await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
  const restored = await service.open({ profile, sid })
  const rows = restored.rows.filter((r) => r.role === 'user' && r.text === caption)
  assert.equal(rows.length, 1)
  const file = rows[0].files?.[0]
  assert.equal(file?.memo?.transcript, words)
  assert(file?.path && (await realpath(file.path)).startsWith(dir + '/'))
  assert(
    !(await realpath(file.path)).startsWith(storage + '/'),
    'The sent memo must not depend on the desktop draft folder.',
  )
  assert(original.equals(await readFile(file.path)), 'The saved memo must contain the recorded WAV bytes.')
  await page.reload()
  await checkSentMemo(page, { caption, words })
  console.log('Verified voice recording, transcription, exact WAV bytes and text-only chat after reload.')
  return { caption, words }
}

async function checkSentMemo(page: Page, { caption, words }: { caption: string; words: string }) {
  const bubble = page.locator('.message.user .bubble').filter({ hasText: caption })
  await bubble.waitFor()
  assert.equal(await bubble.textContent(), words + '\n\n' + caption)
  assert.equal(await bubble.locator('audio, button, details, .memo-playback').count(), 0)
  assert.equal(await bubble.count(), 1)
}

async function verifyMemoReconnect() {
  const profile = 'default'
  await startGateway(profile, home)
  assert.equal((await service.roster({})).length, 1)
  assert.equal(service.profiles.rows.get(profile)?.path, home)
  const chat = await service.open({ profile })
  assert(!chat.sid)
  const sent = await service.send({
    profile,
    id: crypto.randomUUID(),
    files: [],
    text: 'Start a test recording.',
  })
  const sid = sent.sid!
  assert(sid)
  const complete = () =>
    events.some((e) => e.kind === 'chat' && e.type === 'message.complete' && e.sid === sid)
  for (let i = 0; i < 300 && !complete(); i++) await delay(100)
  assert(complete())
  assert.equal(prompts, 1)
  let memo: Awaited<ReturnType<typeof verifyMemo>> | undefined
  let prior: string | undefined
  await withWindow(process.argv[3], async (page, storage) => {
    prior = storage
    await page.getByText('Start a test recording.', { exact: true }).waitFor()
    memo = await verifyMemo(page, sid, storage, profile, async () => {
      await page.waitForFunction(async () =>
        (await window.hq.call('draftIndex', undefined)).some((d) =>
          d.labels.some((f) => f.name === 'voice-memo.wav'),
        ),
      )
      const running = owners[0]
      assert.equal(owners.length, 1)
      const closed = once(running, 'exit')
      assert(running.kill('SIGTERM'))
      await closed
      await page.reload()
      await page.getByRole('button', { name: 'Offline · Reconnect' }).waitFor()
      // Restore attachments only after the gateway confirms the Bot.
      const send = page.getByRole('button', { name: 'Send message', exact: true })
      assert.equal(await send.and(page.locator(':enabled')).count(), 0)
      assert.equal(prompts, 1)
      console.log('The gateway stopped while a memo was in drafts.')
      await startGateway(profile, home)
      await service.roster({ restart: true })
      const offline = page.getByRole('button', { name: 'Offline · Reconnect' })
      if (await offline.isVisible()) {
        try {
          await offline.click({ timeout: 3000 })
        } catch (error) {
          // The app may already have reconnected automatically.
          if (await offline.isVisible()) throw error
        }
      }
      await page.locator('.cached-chat').waitFor({ state: 'hidden' })
      await send.waitFor()
      assert.equal(prompts, 1)
    })
  })
  assert(memo && prior)
  assert.equal(prompts, 2)
  const item = memo
  // Remove the first disposable client's data before starting a second one.
  // A recording still present only in the draft directory must not pass.
  assert(prior.startsWith(dir + '/app-'))
  await rm(prior, { force: true, recursive: true, maxRetries: 4 })
  await withWindow(process.argv[3], async (page, storage) => {
    assert.notEqual(storage, prior)
    await checkSentMemo(page, item)
    assert.equal(await page.locator('.attachment-tray .memo-playback').count(), 0)
    assert.equal(prompts, 2)
  })
  console.log(
    'Verified a single send after reconnect and a text-only memo on a second client with empty storage.',
  )

  // Exercise the transport limit independently of real-time capture. Keep
  // the maximum-size upload out of the chat and the transcription service.
  const samples = new Float32Array(memoRate * maxMemoSeconds)
  samples[0] = 0.5
  samples[samples.length - 1] = -0.75
  const long = wav(samples)
  const draft = await service.files.memo(long, memoMeta(long, [], ''))
  const upload = await service.files.attach(service.client(profile), sid, [draft], crypto.randomUUID())
  const attached = parseMemo(upload.memo!)?.path
  assert(attached && attached !== draft.path && (await realpath(attached)).startsWith(home + '/'))
  assert(Buffer.from(long).equals(await readFile(attached)), 'Full-length WAV must survive file.attach')
  assert.equal(prompts, 2)
  console.log('Verified a ten-minute WAV upload with no additional message.')
}

async function verifyDesktop(installation: NonNullable<ReturnType<typeof bootstrap>>) {
  const tone = await run(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=343:duration=1.2',
      '-c:a',
      'libopus',
      '-f',
      'webm',
      'pipe:1',
    ],
    { cwd: dir, env, encoding: 'buffer' },
  )
  const transcript = await transcribeClip({ ...installation, home }, Uint8Array.from(tone.stdout).buffer, env)
  assert.equal(transcript, 'Voice connection test passed.')
  console.log('Verified WebM/Opus with Hermes transcription and a disposable speech provider.')
  await startGateway('default', home)
  const roster = await service.roster({})
  assert.equal(roster.length, 1)
  assert.equal(service.profiles.rows.get('default')?.path, home)
  if (process.argv[2] === '--plugins') return checkHermesPlugins(service, dir)
  const initial = await service.open({ profile: 'default' })
  assert(!initial.sid && !initial.rows.length)
  const turn = async (text: string, sid?: string, command = false) => {
    const since = events.length
    const receipt = await service.send({
      profile: 'default',
      id: crypto.randomUUID(),
      sid,
      text,
      files: [],
      command,
    })
    const completed = () =>
      events
        .slice(since)
        .find((e) => e.kind === 'chat' && e.type === 'message.complete' && e.sid === receipt.sid)
    for (let i = 0; i < 300 && !completed(); i++) await delay(100)
    const response = completed()
    const chatEvents = events.slice(since).filter((e) => e.kind === 'chat')
    console.log('Hermes events', chatEvents.map((e) => e.type).join(', '), 'model requests', prompts)
    if (!response || response.kind !== 'chat' || response.payload.status === 'error') {
      console.error('Local test event', safeLog(JSON.stringify(chatEvents.at(-1)?.payload || {})))
      throw new Error('No successful final answer')
    }
    assert(
      chatEvents.some((x) => x.type === 'message.delta'),
      'Expected streaming',
    )
    return { sid: receipt.sid, text: response.payload.text }
  }
  const first = await turn('When does the test library close?')
  assert.equal(first.text, completedText)
  const resumed = await service.open({ profile: 'default' })
  assert.equal(resumed.sid, first.sid)
  assert(resumed.rows.some((m) => m.text === completedText))
  const second = await turn('This is the second turn.', first.sid)
  assert.equal(second.text, 'Second turn received.')
  const after = await service.open({ profile: 'default' })
  assert.equal(after.rows.filter((m) => m.role === 'user').length, 2)
  assert.equal(after.rows.filter((m) => m.role === 'assistant').length, 2)
  console.log(
    'Created, streamed, resumed and continued a real Hermes chat using only the local test provider.',
  )
  if (decisions) return checkHermesDecisions(service, dir, first.sid, answered, () => heldRequests, releaseTurn)
  if (suggestions) {
    await checkSuggestionEvent(events)
    return withWindow(undefined, async (page) => {
      await page.getByText('Second turn received.', { exact: true }).waitFor()
      await checkSuggestionWindow(page, () => suggestionRequests)
    })
  }
  if (process.argv[2] === '--backup') return checkHermesBackup(service, dir)
  if (process.argv[2] === '--sync') return checkHermesSync(service, dir)
  if (process.argv[2] === '--scheduler') return checkHermesScheduler(service, dir)
  if (process.argv[2] === '--imports') return checkHermesImports(service, dir)
  if (process.argv[2] === '--workflows') return checkHermesWorkflows(service, dir, first.sid, turn, attachmentTurns)
  await withWindow(process.argv[2], async (page, uiDir) => {
    await page.getByText('Second turn received.', { exact: true }).waitFor()
    assert.equal(await page.locator('.message .bubble').count(), 4)
    await verifyAgent(page, home)
    const box = page.getByRole('textbox', { name: 'Prompt' })
    await box.fill('Third turn from the desktop')
    await box.press('Enter')
    await page.locator('.message.assistant').nth(2).waitFor()
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
    assert.equal(await page.locator('.message.assistant').count(), 3)
    assert.equal(
      (await page.locator('.message.assistant').last().locator('.bubble').innerText()).trim(),
      'The test library closes at six.',
    )
    assert.equal(await page.locator('.message.user').count(), 3)
    await page.reload()
    await page.getByText('Third turn from the desktop', { exact: true }).waitFor()
    assert.equal(await page.locator('.message.assistant').count(), 3)
    console.log('Electron sent and rendered a streamed turn, then reloaded it from Hermes.')
    await box.evaluate((el) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File(['TEST-NOTE-92837'], 'Sample note.txt', { type: 'text/plain' }))
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
      )
    })
    await page
      .getByRole('button', { name: 'Remove Sample note.txt' })
      .waitFor({ timeout: 4000 })
      .catch(async () => {
        throw new Error(
          'Paste did not stage a file. ' + (await page.locator('.toast').allTextContents()).join(' '),
        )
      })
    // Cached history can render before the reloaded conversation is writable.
    // Wait for the staged file and an enabled Send, then exercise Return.
    await box.fill('Use the sample note.')
    await page.locator('.composer-container button[aria-label="Send message"]:enabled').waitFor()
    await box.press('Enter')
    await page
      .locator('.message.assistant')
      .nth(3)
      .waitFor({ timeout: 12000 })
      .catch(async () => {
        throw new Error(
          'No reply after attachment. ' +
            JSON.stringify({
              fileSeen,
              turns: await page.locator('.message.user').count(),
              pending: !!(await box.inputValue()),
              status: await page.locator('.delivery,.toast,.queue,.typing').allTextContents(),
            }),
        )
      })
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
    const stored = await service.open({ profile: 'default' })
    const note = stored.rows.findLast((m) => m.role === 'user')
    assert(fileSeen, 'Hermes did not provide the attached note to the model')
    assert.equal(note?.text, 'Use the sample note.')
    assert.equal(note.files?.[0]?.name, 'Sample note.txt')
    const savedNote = await service.files.inspect(note.files[0].path!)
    assert.equal(savedNote.data, 'TEST-NOTE-92837')
    await page.reload()
    await page.locator('.message.user .file-chip button').last().click()
    await page.locator('.file-dialog pre').getByText('TEST-NOTE-92837').waitFor()
    await page.keyboard.press('Escape')
    console.log(
      'Pasted a local file. Verified expanded model context and a clean, reopenable attachment after reload.',
    )
    const source = stored.rows.find((m) => m.role === 'assistant')!
    const reply = await service.branch({
      profile: 'default',
      parent: first.sid,
      row: Number(source.id.slice(4)),
      id: crypto.randomUUID(),
      title: 'Opening hours',
    })
    assert(reply.sid && reply.sid !== first.sid && reply.cut)
    const fork = await service.open({ profile: 'default', sid: reply.sid })
    assert.equal(fork.rows.length, 2)
    assert.equal(fork.rows.at(-1)?.id, reply.cut)
    assert.equal(
      await service.rename({ profile: 'default', sid: reply.sid, title: 'Friday hours' }),
      'Friday hours',
    )
    await assert.rejects(
      service.rename({ profile: 'default', sid: first.sid, title: 'Rename primary' }),
      /main chat/,
    )
    assert.equal((await service.open({ profile: 'default', sid: reply.sid })).title, 'Friday hours')
    const special = await turn('This is a second turn on a branch.', reply.sid)
    assert.equal(special.text, 'Second turn received.')
    assert.equal((await service.open({ profile: 'default' })).rows.length, 8)
    console.log('Verified a real Hermes branch, rename and reply. The parent kept its own transcript.')
    await box.fill('Unsent draft for the main chat')
    const rail = page.getByRole('navigation', { name: 'Workspace' })
    const navigate = (name: string) => rail.getByRole('button', { name, exact: true }).click()
    await navigate('Kanban')
    await page.getByLabel('Kanban board').waitFor()
    await navigate('Jobs')
    await page.locator('.jobs-workspace .jobs-empty, .jobs-workspace .jobs-list').waitFor()
    await navigate('Files')
    await page.locator('.workspace-files').getByText('Sample note.txt', { exact: true }).waitFor()
    await navigate('Chat')
    assert.equal(await box.inputValue(), 'Unsent draft for the main chat')
    console.log(
      'Opened Kanban, Jobs and Files against the disposable Hermes profile and returned to the draft.',
    )
    await page.getByRole('tab', { name: 'Sessions' }).click()
    const details = page.getByRole('tabpanel', { name: 'Sessions' })
    await details.getByRole('button', { name: /Friday hours/ }).click()
    await page.locator('.chat-title').getByText('Friday hours', { exact: true }).waitFor()
    await page.locator('.chat').getByText('This is a second turn on a branch.', { exact: true }).waitFor()
    assert.equal(await box.inputValue(), '')
    await page
      .locator('.chat')
      .getByRole('button', { name: /^Back to / })
      .click()
    await page.getByText('Third turn from the desktop', { exact: true }).waitFor()
    assert.equal(await box.inputValue(), 'Unsent draft for the main chat')
    await box.fill('')
    await page.getByRole('tab', { name: 'Activity' }).click()
    console.log('Opened a live Hermes session from details and returned to the main draft.')
    const skillCommand = '/systematic-debugging Look at SAMPLE-148'
    await turn(skillCommand, reply.sid, true)
    const skillChat = await service.open({ profile: 'default', sid: reply.sid })
    assert.equal(skillChat.rows.filter((m) => m.role === 'user').at(-1)?.text, skillCommand)
    assert.ok(skillExpanded)
    console.log('Verified model-only skill expansion and the short command after a transcript reload.')
    await page.locator('.side-top').getByRole('button', { name: 'New Bot', exact: true }).click()
    const editor = page.locator('.bot-editor')
    await editor.getByRole('textbox', { name: 'Bot name' }).fill('Page Turner')
    await editor.getByRole('button', { name: 'Basic', exact: true }).click()
    await editor.getByRole('button', { name: 'heart shape', exact: true }).click()
    await editor.getByRole('button', { name: 'Teal', exact: true }).click()
    await editor.getByRole('button', { name: 'Create', exact: true }).click()
    await page
      .locator('.bot-editor')
      .waitFor({ state: 'hidden', timeout: 35000 })
      .catch(async () => {
        throw new Error(
          'Bot edit failed: ' + (await page.locator('.bot-editor .error').allInnerTexts()).join(' '),
        )
      })
    const edited = (await service.roster({})).find((b) => b.id === 'page-turner')
    assert.equal(edited?.name, 'Page Turner')
    assert.equal(edited.shape, 'heart')
    assert.equal(edited.color, '#13b8a5')
    console.log('Verified real profile creation, name, shape and color in the disposable home.')
    await page.locator('.empty-state h2,.empty-state.intro').first().waitFor()
    console.log(
      'Newly created profile:',
      (await page.locator('.empty-state h2').count()) ? 'needs a gateway' : 'online',
    )
    const saved = await service.profiles.edit({
      profile: 'page-turner',
      changes: { description: 'A reader for the studio.', pinned: true, section: 'Reading' },
    })
    assert.equal(saved.section, 'Reading')
    const check = (await service.roster({})).find((b) => b.id === 'page-turner')
    assert.equal(check?.pinned, true)
    assert.equal(check?.description, 'A reader for the studio.')
    console.log('Verified a real profile edit after reading back from Hermes.')
    const picture = await page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 64
      canvas.getContext('2d')!.fillRect(0, 0, 64, 64)
      return canvas.toDataURL('image/webp')
    })
    const photo = await service.profiles.edit({ profile: 'page-turner', changes: { photoData: picture } })
    assert(photo.photo)
    const avatar = await service
      .client('default')
      .request<{ data: string }>('profiles.get_asset', { name: 'page-turner', asset: 'avatar' })
    assert.equal(avatar.data, picture)
    const shape = await service.profiles.edit({
      profile: 'page-turner',
      changes: { photoData: null, shape: 'heart' },
    })
    assert(!shape.photo)
    assert.equal(
      (
        await service
          .client('default')
          .request<{ found: boolean }>('profiles.get_asset', { name: 'page-turner', asset: 'avatar' })
      ).found,
      false,
    )
    console.log('Saved and removed an avatar through the real profile asset API.')
    const namedHome = join(home, 'profiles', 'page-turner')
    assert.equal(await realpath(namedHome), namedHome)
    assert.equal(service.profiles.rows.get('page-turner')?.path, namedHome)
    await copyFile(join(home, 'config.yaml'), join(namedHome, 'config.yaml'))
    // These deliberately separate gateways use the supported mapping for
    // hosted rooms. Install it only after the real profile creation above.
    await appendFile(
      join(home, 'config.yaml'),
      '\nhosted_rooms:\n  profiles:\n    page-turner: ' + JSON.stringify(namedHome) + '\n',
    )
    // The host may have adopted the new profile before we installed the
    // standalone mapping. Resolve that race inside this disposable home.
    await run(python, [...args, 'fixture-rescan'], { cwd: dir, env, timeout: 60000 })
    await startGateway('page-turner', namedHome)
    // The profile can still be loading when the second gateway comes online.
    // Wait for that attempt to settle before deciding whether to reconnect.
    const intro = page.locator('.empty-state.intro')
    const reconnect = page.locator('.empty-state').getByRole('button', { name: 'Try again', exact: true })
    // The gateway can reconnect on its own between observing the button and clicking.
    // Resolve the current UI once and retry only if that element is still the button.
    await intro
      .or(reconnect)
      .first()
      .evaluate(
        (el) => {
          if (el instanceof HTMLButtonElement && el.isConnected) el.click()
        },
        undefined,
        { timeout: 45000 },
      )
    await intro.waitFor({ timeout: 45000 })
    assert.equal(await intro.locator('h1').innerText(), 'Page Turner')
    await box.fill('Check the new profile')
    await box.press('Enter')
    await page.locator('.message.assistant').first().waitFor({ timeout: 20000 })
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
    assert.equal(
      (await page.locator('.message.assistant .bubble').first().innerText()).trim(),
      'The test library closes at six.',
    )
    const newChat = await service.open({ profile: 'page-turner' })
    assert(newChat.sid && newChat.sid !== first.sid)
    assert.equal(newChat.rows.filter((m) => m.role === 'user').length, 1)
    assert.equal((await service.open({ profile: 'default' })).rows.filter((m) => m.role === 'user').length, 4)
    console.log('The new named profile connected, received a prompt and retained separate history.')

    // Fresh installs use Auto, which can steer a running turn. This exercise
    // needs a held, editable queue entry on steer-capable gateways too.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Typing & shortcuts', exact: true }).click()
    await settings.getByRole('combobox', { name: 'Send while replying' }).selectOption('queue')
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    // A provisioned Bot Chat can have a local, noninteractive launch source.
    // Only a chat created by an interactive client advertises replace_queued.
    await page.getByRole('button', { name: 'Chat actions', exact: true }).click()
    await page.getByRole('menuitem', { name: /^New chat\b/i }).click()
    await page
      .locator('.chat-title .chat-name')
      .filter({ hasText: /^New chat$/ })
      .waitFor()
    const queue = page.locator('.queue')
    try {
      await box.fill('HOLD-LOCAL-QUEUE')
      await page.getByRole('button', { name: 'Send message', exact: true }).click()
      await page.getByRole('button', { name: 'Stop reply' }).waitFor()
      // A submit acknowledgement can precede the worker starting the model turn.
      for (let i = 0; i < 250 && !heldRequests; i++) await delay(100)
      assert.equal(heldRequests, 1, 'Expected one active provider request before queueing')
      await box.fill('Unedited question')
      await page.getByRole('button', { name: 'Queue message', exact: true }).click({ timeout: 8000 })
      await queue.getByRole('button', { name: 'Edit queued message' }).click({ timeout: 8000 })
      const edit = queue.getByRole('textbox', { name: 'Queued message' })
      await edit.fill('Revised question')
      await edit.press('Enter')
      await queue.getByText(/Queued · Revised question/).waitFor({ timeout: 5000 })
    } catch (err) {
      console.log('Queue UI', {
        heldRequests,
        pendingDraft: !!(await box.inputValue()),
        state: await page.locator('.queue,.toast,.delivery,.empty-state h2,.empty-state p').allTextContents(),
      })
      throw err
    } finally {
      releaseTurn()
    }
    await page.locator('.message.assistant').nth(1).waitFor({ timeout: 15000 })
    await page.getByRole('button', { name: 'Start voice chat' }).waitFor()
    // Verify the exact chat from Session details. The stored picker can lag
    // behind a running or recently completed chat, or have other saved rows.
    await page.getByRole('button', { name: /^Model and controls for / }).click()
    const modelDialog = page.getByRole('dialog', { name: 'Model', exact: true })
    await modelDialog.getByRole('button', { name: 'Thinking & controls' }).click()
    const fact = (label: string) =>
      modelDialog
        .locator('.row-body')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('small')
    assert.equal(await fact('Bot').innerText(), 'page-turner')
    const queueSid = (await fact('Chat').innerText()).trim()
    assert(queueSid && queueSid !== newChat.sid)
    await page.keyboard.press('Escape')
    const continued = await service.open({ profile: 'page-turner', sid: queueSid })
    assert.equal(continued.sid, queueSid)
    assert.deepEqual(
      continued.rows.filter((m) => m.role === 'user').map((m) => m.text),
      ['HOLD-LOCAL-QUEUE', 'Revised question'],
    )
    const primary = await service.open({ profile: 'page-turner' })
    assert.deepEqual(
      primary.rows.filter((m) => m.role === 'user').map((m) => m.text),
      ['Check the new profile'],
    )
    console.log(
      'Verified an in-flight queued edit in the desktop. Only the replacement reached Hermes history.',
    )

    await verifyMemo(page, queueSid, uiDir)
    const imageFile = await service.files.stage(
      'Square.webp',
      Uint8Array.from(Buffer.from(picture.split(',')[1], 'base64')).buffer,
    )
    const imageTurn = await service.send({
      profile: 'default',
      text: 'Look at the image.',
      id: crypto.randomUUID(),
      files: [imageFile],
      fresh: true,
    })
    for (
      let i = 0;
      i < 200 &&
      !events.some((e) => e.kind === 'chat' && e.sid === imageTurn.sid && e.type === 'message.complete');
      i++
    )
      await delay(100)
    const host = service.client('default')
    const restored = await service.open({ profile: 'default', sid: imageTurn.sid })
    const imageMessage = restored.rows.find((r) => r.role === 'user')!
    assert.equal(imageMessage.text, 'Look at the image.')
    const preview = imageMessage.files?.[0].thumbnail
    assert(preview, 'The restored picture has no preview ticket')
    assert.equal(await service.files.thumbnails!.resolve(preview), picture)
    assert.equal((await service.files.inspect(imageMessage.files![0].path!)).type, 'image')
    console.log('Verified direct image upload, a clean caption and the restored image preview.')
    {
      const caps = await host.request<GroupsCapabilitiesResult>('groups.capabilities', {})
      assert(
        caps.driver && caps.methods.includes('groups.attachment.upload'),
        'Missing group file support in the isolated gateway',
      )
      assert.deepEqual(caps.seatable_profiles?.slice().sort(), ['default', 'page-turner'])
      const room_id = crypto.randomUUID(),
        id = crypto.randomUUID()
      const members = ['default', 'page-turner'].map((profile) => ({
        member_id: profile,
        profile,
        display_name: profile === 'default' ? 'Hermes' : 'Page Turner',
        handle: profile === 'default' ? 'hermes' : profile,
        target: { kind: 'local', profile },
      }))
      const created = await host.request<GroupsCreateResult>('groups.create', {
        room_id,
        name: 'Test readers',
        members,
      })
      assert.equal(created.room.members.length, 2)
      const sample = await service.files.stage(
        'Reading list.txt',
        new TextEncoder().encode('GROUP-STUDIO-92837').buffer,
      )
      const client = service.client('default')
      const result = await service.files.sendGroup(client, {
        profile: 'room:' + room_id,
        sid: room_id,
        id,
        files: [sample],
        text: '@hermes Please read this note.',
      })
      assert.notEqual(result.accepted, false)
      const history = await client.request<GroupsLogResult>('groups.log', {
        room_id,
        since_seq: 0,
        limit: 100,
      })
      const original = history.events.find((e) => e.kind === 'message.user')
      assert(original)
      const attachment = roomAttachments(room_id, original.event_id, original.payload.attachments)[0]
      assert(attachment?.roomFile)
      const localCopy = await service.files.getGroupFile(client, attachment.roomFile)
      assert.equal((await service.files.inspect(localCopy.path!)).data, 'GROUP-STUDIO-92837')
      console.log(
        'Verified a real two-profile group, a file upload, its committed entry and a download with matching contents.',
      )
      let events = history.events
      for (let i = 0; i < 100 && !events.some((e) => e.kind === 'message.member'); i++) {
        await delay(180)
        events = (await client.request<GroupsLogResult>('groups.log', { room_id, since_seq: 0, limit: 100 }))
          .events
        if (events.some((e) => e.kind === 'turn.failed')) break
      }
      console.log('Group driver events:', events.map((e) => e.kind).join(', '))
      const answer = events.find((e) => e.kind === 'message.member')
      if (!answer) console.error(safeLog(JSON.stringify(events.at(-1)?.payload || {})))
      assert(answer, 'Expected a group reply.')
      assert(groupFileSeen, 'The responding member did not receive a readable group document.')
      await page.reload()
      await page.getByTitle('Test readers', { exact: true }).click()
      await page.locator('.message.assistant .bubble').first().waitFor()
      assert.equal(
        (await page.locator('.message.assistant .bubble').first().innerText()).trim(),
        'The test library closes at six.',
      )
      console.log(
        'Verified group context, member response and display of the real room transcript in Electron.',
      )
    }
  })
}
try {
  if (['--remote', '--mcp', '--release'].includes(process.argv[2])) {
    // A Hermes dashboard passes chat on to the gateway for the same home. It runs no turns itself.
    await startGateway('default', home)
    const mcp = process.argv[2] === '--mcp'
    await checkHermesRemote(dir, mcp ? python : await dashboardPython(), args, env, mcp, release)
  }
  else if (process.argv[2] === '--history') await verifyHistory()
  else if (process.argv[2] === '--commands') await verifyCommands()
  else if (process.argv[2] === '--memo') await verifyMemoReconnect()
  else if (providersOnly) await verifyProviders()
  else if (registryOnly) await verifyRegistry()
  else await verifyDesktop(local)
} catch (e) {
  console.error('Isolated runner', safeLog(log))
  throw e
} finally {
  service.close()
  await Promise.all(
    owners.map(async (proc) => {
      if (proc.exitCode !== null || proc.signalCode !== null) return
      proc.kill('SIGTERM')
      const timeout = setTimeout(() => proc.kill('SIGKILL'), 8000)
      await once(proc, 'exit').catch(() => {})
      clearTimeout(timeout)
    }),
  )
  http.closeAllConnections()
  http.close()
  await rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 240 })
}
