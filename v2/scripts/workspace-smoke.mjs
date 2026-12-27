// Verify the packaged menu and offline recovery path with no profile or live gateway.
import { _electron as electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, realpath, rm, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { macArch } from './mac-arch.mjs'

const arch = macArch()
const preview = process.argv.includes('--mac-preview')
const localV2 = process.argv.includes('--local-v2')
const name = preview ? 'HQ 2 Preview' : localV2 ? 'HQ Bot 2 Local' : 'HQ Bot'
const bundle = preview
  ? resolve('release/mac-preview', arch === 'x64' ? 'x64' : '', name + '.app')
  : resolve('release', name + '-darwin-' + arch, name + '.app')
const routes = JSON.parse(await readFile('native/places.json', 'utf8'))
// Mirrors localRoutes in electron/workspace.ts: routes handled in-window are omitted from the helper menu.
const localRoutes = new Set(['home', 'workspace-gateways', 'usage', 'command-center', 'settings', 'config:voice', 'connectors', 'composio'])
const expectedGroups = Object.entries(routes).map(([group, items]) => [
  group,
  Object.entries(items).filter(([id]) => !localRoutes.has(id)).map(([, label]) => label),
])
const work = await realpath(await mkdtemp(join(tmpdir(), 'hq-workspace-smoke-')))
let app
try {
  const userData = preview
    ? join(work, 'Library/Application Support', name + ' Desktop')
    : join(work, 'desktop')
  const home = join(work, 'hermes')
  await mkdir(home)
  await mkdir(userData, { recursive: true })
  const env = {
    ...process.env,
    HOME: work,
    CFFIXED_USER_HOME: work,
    HQ_BOT_HERMES: '/usr/bin/false',
    HERMES_HOME: home,
    HQ_BOT_TEST_HOME: userData,
    HQ_BOT_NAME: 'Local tester',
  }
  delete env.ELECTRON_RUN_AS_NODE
  app = await electron.launch({
    executablePath: join(bundle, 'Contents/MacOS', name),
    args: [
      '--use-mock-keychain',
      ...(preview
        ? ['--hq-connect=https://studio.example.invalid:10000', '--hq-name=Studio']
        : ['--user-data-dir=' + userData]),
    ],
    env,
  })
  const page = await app.firstWindow({ timeout: 30000 })
  const state = await app.evaluate(({ app, Menu }) => {
    const launcher = Menu.getApplicationMenu()?.items.find((i) => i.label === 'HQ Workspace')
    const groups = launcher?.submenu?.items.map((group) => [
      group.label,
      group.submenu.items.map((i) => i.label.replaceAll('&&', '&')),
    ])
    const check = Menu.getApplicationMenu()?.getMenuItemById('beta-updates')?.label
    return { check, arch: process.arch, name: app.name, version: app.getVersion(), userData: app.getPath('userData'), groups }
  })
  assert.equal(state.arch, arch)
  assert.equal(state.name, name)
  if (localV2) assert.equal(state.version, JSON.parse(await readFile('scripts/beta.json', 'utf8')).version)
  const beta = process.argv.includes('--beta')
  if (preview) assert.equal(state.version, beta || process.argv.includes('--private') ? JSON.parse(await readFile('scripts/beta.json', 'utf8')).version : '2.0.4')
  assert.equal(state.check, beta ? 'Check for Updates…' : undefined)
  if (preview && process.argv.includes('--private')) {
    const apps = [
      [bundle, 'com.hqbot.preview2.mac'],
      [join(bundle, 'Contents/Helpers', name + ' Workspace ' + state.version + '.app'), 'com.hqbot.preview2.mac.workspace'],
    ]
    for (const [appPath, expectedId] of apps) {
      const identifier = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', join(appPath, 'Contents/Info.plist')], { encoding: 'utf8' }).trim()
      assert.equal(identifier, expectedId)
      const permissionXML = execFileSync('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', appPath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      assert.match(permissionXML, /<plist\b/)
      if (appPath === bundle && process.env.HQ_MAC_PUSH_PROFILE) {
        assert.match(permissionXML, /<key>com\.apple\.developer\.aps-environment<\/key>\s*<string>production<\/string>/)
        assert.match(permissionXML, /<key>com\.apple\.application-identifier<\/key>\s*<string>[A-Z0-9]+\.com\.hqbot\.preview2\.mac<\/string>/)
      } else {
        assert.doesNotMatch(permissionXML, /<key>(?:com\.apple\.developer\.)?aps-environment<\/key>/)
      }
    }
    console.log('Verified the private Mac push entitlements and disabled automatic updates.')
  }
  assert.equal(await realpath(state.userData), userData)
  assert.deepEqual(state.groups, expectedGroups)
  if (preview) {
    const dialog = page.getByRole('dialog', { name: 'Add gateway' })
    await dialog.waitFor({ timeout: 18000 })
    assert.equal(
      await dialog.getByLabel('Gateway address').inputValue(),
      'https://studio.example.invalid:10000',
    )
    assert.equal(await dialog.getByLabel('Gateway name (optional)').inputValue(), 'Studio')
    assert.equal(await dialog.getByRole('button', { name: 'Continue' }).isEnabled(), true)
    assert.equal(await dialog.getByRole('button', { name: 'Sign in with Nous' }).count(), 0)
    assert.equal(app.windows().length, 1)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    console.log('Verified the prefilled gateway form waits for an explicit address check.')
  }
  const offline = page.getByRole('button', { name: 'I have an address' })
  await offline.waitFor({ timeout: 18000 })
  await page.getByRole('button', { name: /Connect to OpenClaw/ }).click()
  const claw = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
  await claw.getByRole('button', { name: 'Setup code', exact: true }).click()
  const setup = { url: 'wss://studio.example.invalid/hq', bootstrapToken: 'sample-only' }
  await claw.getByLabel('OpenClaw setup code').fill(Buffer.from(JSON.stringify(setup)).toString('base64url'))
  assert.equal((await claw.getByRole('status').innerText()).trim(), setup.url)
  assert.equal(await claw.getByRole('button', { name: 'Connect', exact: true }).isEnabled(), true)
  await page.keyboard.press('Escape')
  await claw.waitFor({ state: 'hidden' })
  assert.equal(app.windows().length, 1)
  assert.deepEqual((await page.evaluate(() => window.hq.call('gatewayList', undefined))).gateways, [])
  console.log('Verified OpenClaw setup preview and cancellation in the packaged app.')
  console.log(
    'Verified offline workspace access and all',
    expectedGroups.reduce((total, [, items]) => total + items.length, 0),
    'native menu destinations in the packaged Mac app.',
  )
  if (process.argv.includes('--launch')) {
    await page.evaluate(() => window.hq.call('openWorkspace', { id: 'home' }))
    console.log('Opened the bundled workspace home.')
  }
} finally {
  await app?.close()
  await rm(work, { recursive: true, force: true, maxRetries: 5 })
}
