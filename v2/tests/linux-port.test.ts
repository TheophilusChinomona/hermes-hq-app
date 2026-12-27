import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { linuxKeyringSwitch } from '../electron/linuxKeyring'
// @ts-expect-error Build scripts are plain JavaScript.
import { linuxArch } from '../scripts/package-linux.mjs'

function quotedExec(path: string) {
  const escaped = path
    .replaceAll('%', '%%')
    .replaceAll('\\', '\\\\\\\\')
    .replaceAll('"', '\\\\"')
    .replaceAll('`', '\\\\`')
    .replaceAll('$', '\\\\$')
  return `"${escaped}" %U`
}
function toolPath(name: string) {
  return execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim()
}

function runAsync(file: string, args: string[], options: { env: NodeJS.ProcessEnv; cwd?: string }) {
  return new Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(file, args, { env: options.env, cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => resolve({ status: 1, signal: null, stdout, stderr: String(error) }))
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }))
  })
}
async function waitForPath(path: string, timeout = 8000) {
  const start = Date.now()
  while (!existsSync(path)) {
    if (Date.now() - start > timeout) throw Error('Timed out waiting for ' + path)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
function tinyBuild(dir: string, version: string) {
  mkdirSync(join(dir, 'share/icons/hicolor/512x512/apps'), { recursive: true })
  writeFileSync(join(dir, 'hq-bot'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(dir, 'hq-bot'), 0o755)
  writeFileSync(join(dir, 'version.txt'), version)
  writeFileSync(join(dir, 'payload.txt'), 'payload-' + version)
  writeFileSync(join(dir, 'hq-bot.desktop'), '[Desktop Entry]\nType=Application\nName=HQ Bot\nExec=hq-bot\nTryExec=hq-bot\n')
  writeFileSync(join(dir, 'share/icons/hicolor/512x512/apps/hq-bot.png'), 'png')
}
function assertTinyApp(home: string, versions: readonly string[]) {
  const data = join(home, '.local', 'share')
  const installed = join(data, 'hq-bot')
  assert.ok(existsSync(installed), 'app folder must exist')
  assert.ok(statSync(installed).isDirectory() && !lstatSync(installed).isSymbolicLink())
  const version = readFileSync(join(installed, 'version.txt'), 'utf8')
  assert.ok(versions.includes(version), `unexpected version ${version}`)
  assert.equal(readFileSync(join(installed, 'payload.txt'), 'utf8'), 'payload-' + version)
  assert.ok(statSync(join(installed, 'hq-bot')).isFile())
  assert.ok(statSync(join(data, 'applications', 'com.hqbot.linux.desktop')).isFile())
  assert.equal(existsSync(join(data, 'hq-bot.lock')), false)
}
function writeApp(dir: string, version: string) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'hq-bot'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(dir, 'hq-bot'), 0o755)
  writeFileSync(join(dir, 'version.txt'), version)
}
function printedRestoreCommands(stderr: string) {
  const lines = stderr.split('\n')
  const start = lines.indexOf('To restore it, first make sure no installer is running, then run:')
  assert.notEqual(start, -1, stderr)
  return lines.slice(start + 1).filter((line) => /^  (rmdir|mv|rm) /.test(line))
}
function makeBuild(dir: string, version: string) {
  mkdirSync(dir)
  writeFileSync(join(dir, 'hq-bot'), '#!/bin/sh\nexit 0\n')
  chmodSync(join(dir, 'hq-bot'), 0o755)
  writeFileSync(join(dir, 'hq-bot.desktop'), 'placeholder')
  writeFileSync(join(dir, 'version.txt'), version)
}

test('Linux keyring selection avoids basic_text on unrecognised desktops and honours explicit switches', () => {
  assert.equal(linuxKeyringSwitch({ platform: 'darwin', env: {} }), undefined)
  assert.equal(linuxKeyringSwitch({ platform: 'linux', env: {} }), 'gnome-libsecret')
  assert.equal(
    linuxKeyringSwitch({ platform: 'linux', env: { XDG_CURRENT_DESKTOP: 'Hyprland' } }),
    'gnome-libsecret',
  )
  assert.equal(
    linuxKeyringSwitch({ platform: 'linux', env: { XDG_CURRENT_DESKTOP: 'sway' } }),
    'gnome-libsecret',
  )
  assert.equal(
    linuxKeyringSwitch({ platform: 'linux', env: { XDG_CURRENT_DESKTOP: 'KDE' } }),
    undefined,
  )
  assert.equal(
    linuxKeyringSwitch({ platform: 'linux', env: { XDG_CURRENT_DESKTOP: 'plasma' } }),
    undefined,
  )
  assert.equal(
    linuxKeyringSwitch({
      platform: 'linux',
      env: { XDG_CURRENT_DESKTOP: 'Hyprland' },
      hasPasswordStoreSwitch: true,
    }),
    undefined,
  )
  assert.equal(
    linuxKeyringSwitch({
      platform: 'linux',
      env: { HQ_BOT_TEST_KEYRING: 'gnome-libsecret' },
      hasPasswordStoreSwitch: true,
    }),
    'gnome-libsecret',
  )
})

test('Linux packaging assets and desktop entry are present', () => {
  const root = join(import.meta.dirname, '..')
  assert.ok(existsSync(join(root, 'packaging/linux/hq-bot.desktop')))
  assert.ok(existsSync(join(root, 'packaging/linux/install.sh')))
  assert.ok(existsSync(join(root, 'packaging/linux/icons/hq-bot.png')))
  assert.ok(existsSync(join(root, 'scripts/package-linux.mjs')))
  assert.equal(linuxArch([], 'x64'), 'x64')
  assert.equal(linuxArch([], 'arm64'), 'arm64')
  assert.equal(linuxArch(['--arch=arm64'], 'x64'), 'arm64')
  assert.equal(linuxArch(['--arch', 'x64'], 'arm64'), 'x64')
  assert.throws(() => linuxArch(['--arch=ia32'], 'x64'), /x64 or arm64/)
  const desktop = readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8')
  assert.match(desktop, /StartupWMClass=com\.hqbot\.linux/)
  assert.match(desktop, /Exec=hq-bot/)
})

test('install.sh --uninstall keeps HQ Bot data unless --purge is explicit', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-test-'))
  try {
    const build = join(temp, 'build')
    mkdirSync(build)
    writeFileSync(join(build, 'hq-bot'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(build, 'hq-bot'), 0o755)
    writeFileSync(
      join(build, 'hq-bot.desktop'),
      readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'),
    )
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const config = join(home, '.config', 'HQ Bot')
    mkdirSync(config, { recursive: true })
    const sentinel = join(config, 'gateways.bin')
    writeFileSync(sentinel, 'keep me')
    const env = {
      ...process.env,
      HOME: home,
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: join(home, '.config'),
    }
    const run = (...args: string[]) => execFileSync('bash', [script, ...args], { env, encoding: 'utf8' })
    const assertRemoved = () => {
      assert.equal(existsSync(join(data, 'hq-bot')), false)
      assert.equal(existsSync(join(home, '.local', 'bin', 'hq-bot')), false)
      assert.equal(existsSync(join(data, 'applications', 'com.hqbot.linux.desktop')), false)
      assert.equal(existsSync(join(data, 'icons', 'hicolor', '512x512', 'apps', 'hq-bot.png')), false)
    }

    run(build)
    assert.ok(existsSync(join(data, 'hq-bot', 'hq-bot')))
    assert.ok(existsSync(join(home, '.local', 'bin', 'hq-bot')))
    assert.ok(existsSync(join(data, 'applications', 'com.hqbot.linux.desktop')))
    assert.ok(existsSync(join(data, 'icons', 'hicolor', '512x512', 'apps', 'hq-bot.png')))
    const desktop = readFileSync(join(data, 'applications', 'com.hqbot.linux.desktop'), 'utf8')
    assert.ok(desktop.includes(`Exec=${quotedExec(join(home, '.local', 'bin', 'hq-bot'))}\n`))
    assert.doesNotMatch(desktop, /sed -i/)
    const command = join(home, '.local', 'bin', 'hq-bot')
    assert.equal(lstatSync(command).isSymbolicLink(), false)
    assert.match(readFileSync(command, 'utf8'), /systemd-run --user --scope/)

    copyFileSync(script, join(data, 'hq-bot', 'install.sh'))
    chmodSync(join(data, 'hq-bot', 'install.sh'), 0o755)
    writeFileSync(join(data, 'hq-bot', 'keep-me'), 'installed')
    execFileSync('bash', [join(data, 'hq-bot', 'install.sh')], { env, encoding: 'utf8' })
    assert.equal(readFileSync(join(data, 'hq-bot', 'hq-bot'), 'utf8'), '#!/bin/sh\nexit 0\n')
    assert.equal(readFileSync(join(data, 'hq-bot', 'keep-me'), 'utf8'), 'installed')

    const kept = run('--uninstall')
    assertRemoved()
    assert.ok(existsSync(sentinel), 'default uninstall must keep ~/.config/HQ Bot')
    assert.match(kept, /--purge/)

    run(build)
    const purged = run('--uninstall', '--purge')
    assertRemoved()
    assert.equal(existsSync(config), false, 'explicit purge must remove ~/.config/HQ Bot')
    assert.match(purged, /deleted/)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh reruns from its installed copy through a symlink or trailing slash', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-rerun-'))
  try {
    const build = join(temp, 'build')
    mkdirSync(build)
    writeFileSync(join(build, 'hq-bot'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(build, 'hq-bot'), 0o755)
    writeFileSync(join(build, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    copyFileSync(script, join(build, 'install.sh'))
    chmodSync(join(build, 'install.sh'), 0o755)
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const env = {
      ...process.env,
      HOME: home,
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: join(home, '.config'),
    }
    const installed = join(data, 'hq-bot')
    const installedScript = join(installed, 'install.sh')
    const link = join(temp, 'hq-bot-install-link')
    symlinkSync(installedScript, link)
    const marker = join(installed, 'keep-me')

    // Installing from a build path with a trailing slash resolves to the same tree.
    execFileSync('bash', [script, build + '/'], { env, encoding: 'utf8' })
    assert.equal(realpathSync(join(data, 'hq-bot')), realpathSync(installed))
    writeFileSync(marker, 'kept')

    // Running the installed script through a symlink must keep the installed copy.
    execFileSync('bash', [link], { env, encoding: 'utf8' })
    assert.equal(readFileSync(marker, 'utf8'), 'kept')
    assert.ok(existsSync(join(installed, 'hq-bot')))

    // Running the installed script with its own path and a trailing slash is a no-op.
    execFileSync('bash', [installedScript, installed + '/'], { env, encoding: 'utf8' })
    assert.equal(readFileSync(marker, 'utf8'), 'kept')
    assert.ok(existsSync(join(installed, 'hq-bot')))
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh restores the old app when an update fails midway', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-rollback-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const newBuild = join(temp, 'new-build')
    for (const dir of [oldBuild, newBuild]) {
      mkdirSync(dir)
      writeFileSync(join(dir, 'hq-bot'), '#!/bin/sh\nexit 0\n')
      chmodSync(join(dir, 'hq-bot'), 0o755)
      writeFileSync(join(dir, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    }
    writeFileSync(join(oldBuild, 'version.txt'), 'old')
    writeFileSync(join(newBuild, 'version.txt'), 'new')
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: join(home, '.config'),
    }
    const installed = join(data, 'hq-bot')
    execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
    assert.equal(readFileSync(join(installed, 'version.txt'), 'utf8'), 'old')

    // Fail after the new tree has replaced the old one, while writing the desktop file.
    const fakeBin = join(temp, 'bin')
    mkdirSync(fakeBin)
    const fakeMktemp = join(fakeBin, 'mktemp')
    writeFileSync(
      fakeMktemp,
      '#!/bin/sh\ncase "$*" in\n  *com.hqbot.linux.desktop*) exit 1 ;;\nesac\nexec /usr/bin/mktemp "$@"\n',
    )
    chmodSync(fakeMktemp, 0o755)
    let failed = false
    try {
      execFileSync('bash', [script, newBuild], {
        env: { ...env, PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}` },
        encoding: 'utf8',
        stdio: 'pipe',
      })
    } catch {
      failed = true
    }
    assert.equal(failed, true, 'the simulated update must fail')
    assert.equal(existsSync(join(installed, 'version.txt')), true)
    assert.equal(readFileSync(join(installed, 'version.txt'), 'utf8'), 'old')
    assert.equal(readFileSync(join(installed, 'hq-bot'), 'utf8'), '#!/bin/sh\nexit 0\n')
    assert.equal(existsSync(join(home, '.local', 'bin', 'hq-bot')), true)

    // After the failure clears, the next update succeeds and replaces the old tree.
    execFileSync('bash', [script, newBuild], { env, encoding: 'utf8' })
    assert.equal(readFileSync(join(installed, 'version.txt'), 'utf8'), 'new')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh escapes Exec paths and replaces a dangling destination symlink', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-exec-'))
  try {
    const build = join(temp, 'build')
    mkdirSync(build)
    writeFileSync(join(build, 'hq-bot'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(build, 'hq-bot'), 0o755)
    writeFileSync(join(build, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    const home = join(temp, 'home $ ` \\ " 100')
    const data = join(home, '.local', 'share')
    mkdirSync(data, { recursive: true })
    const installed = join(data, 'hq-bot')
    symlinkSync(join(temp, 'missing-target'), installed)
    const env = {
      ...process.env,
      HOME: home,
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: join(home, '.config'),
    }
    execFileSync('bash', [script, build], { env, encoding: 'utf8' })
    assert.equal(lstatSync(installed).isSymbolicLink(), false)
    assert.ok(existsSync(join(installed, 'hq-bot')))
    const desktop = readFileSync(join(data, 'applications', 'com.hqbot.linux.desktop'), 'utf8')
    const binPath = join(home, '.local', 'bin', 'hq-bot')
    const expected = quotedExec(binPath)
    assert.ok(expected.includes('\\$'))
    assert.ok(expected.includes('\\`'))
    assert.ok(expected.includes('\\\\'))
    assert.ok(expected.includes('\\"'))
    assert.ok(desktop.includes(`Exec=${expected}\n`), desktop)
    const tryExec = binPath.replaceAll('\\', '\\\\')
    assert.ok(desktop.includes(`TryExec=${tryExec}\n`), desktop)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh cleans stale staging folders but keeps old backups and symlinks safe', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-stale-'))
  try {
    const build = join(temp, 'build')
    mkdirSync(build)
    writeFileSync(join(build, 'hq-bot'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(build, 'hq-bot'), 0o755)
    writeFileSync(join(build, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const stale = join(data, 'hq-bot.install.stale')
    const oldKeep = join(data, 'hq-bot.old.keep', 'old')
    const target = join(temp, 'important-target')
    mkdirSync(join(stale, 'nested'), { recursive: true })
    writeFileSync(join(stale, 'nested', 'junk'), 'remove')
    mkdirSync(oldKeep, { recursive: true })
    writeFileSync(join(oldKeep, 'version.txt'), 'only copy')
    mkdirSync(target)
    writeFileSync(join(target, 'keep.txt'), 'keep symlink target')
    symlinkSync(target, join(data, 'hq-bot.install.link'))
    const env = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    execFileSync('bash', [script, build], { env, encoding: 'utf8' })
    assert.equal(existsSync(stale), false)
    assert.equal(readFileSync(join(oldKeep, 'version.txt'), 'utf8'), 'only copy')
    assert.equal(readFileSync(join(target, 'keep.txt'), 'utf8'), 'keep symlink target')
    assert.equal(lstatSync(join(data, 'hq-bot.install.link')).isSymbolicLink(), true)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh --uninstall and --purge honor the lock and touch nothing', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-uninstall-lock-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'old')
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const config = join(home, '.config', 'HQ Bot')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    execFileSync('bash', [script, build], { env, encoding: 'utf8' })
    mkdirSync(config, { recursive: true })
    writeFileSync(join(config, 'gateway.json'), 'keep')
    const lock = join(data, 'hq-bot.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, 'owner'), 'someone')
    for (const args of [['--uninstall'], ['--uninstall', '--purge']]) {
      const result = spawnSync('bash', [script, ...args], { env, encoding: 'utf8' })
      assert.notEqual(result.status, 0)
      assert.match(result.stderr, /Another HQ Bot install or removal is running/)
      assert.ok(result.stderr.includes(lock))
      assert.match(result.stderr, /rmdir/)
      assert.equal(readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8'), 'old')
      assert.ok(existsSync(join(data, 'applications', 'com.hqbot.linux.desktop')))
      assert.equal(readFileSync(join(config, 'gateway.json'), 'utf8'), 'keep')
      assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), 'someone')
      assert.equal(existsSync(join(home, '.local', 'bin', 'hq-bot')), true)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh printed restore commands restore a valid backup, including special paths', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-restore-commands-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'build')
    const special = 'data space $dollar "double" \'single\' \\ slash'
    for (const [name, data] of [
      ['plain', join(temp, 'home-plain', '.local', 'share')],
      ['special', join(temp, 'home-special', special)],
    ] as const) {
      const home = join(temp, name === 'plain' ? 'home-plain' : 'home-special')
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
      const lock = join(data, 'hq-bot.lock')
      const backup = join(data, 'hq-bot.old.saved')
      const saved = join(backup, 'old')
      const dest = join(data, 'hq-bot')
      mkdirSync(data, { recursive: true })
      writeApp(saved, 'saved-' + name)
      mkdirSync(lock)
      const result = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
      assert.notEqual(result.status, 0, result.stderr)
      assert.match(result.stderr, /Another HQ Bot install or removal is running/)
      assert.match(result.stderr, /first make sure no installer is running/i)
      assert.doesNotMatch(result.stderr, /rm -rf/)
      const commands = printedRestoreCommands(result.stderr)
      assert.equal(commands.length, 3, result.stderr)
      assert.match(commands[0], /^  rmdir /)
      assert.match(commands[1], /^  mv -- /)
      assert.match(commands[2], /^  rmdir /)
      const run = spawnSync('bash', ['-e', '-c', commands.join('\n')], { env, encoding: 'utf8' })
      assert.equal(run.status, 0, run.stderr + '\n' + commands.join('\n') + '\n' + result.stderr)
      assert.equal(readFileSync(join(dest, 'version.txt'), 'utf8'), 'saved-' + name)
      assert.equal(statSync(join(dest, 'hq-bot')).isFile(), true)
      assert.equal(existsSync(lock), false)
      assert.equal(existsSync(backup), false)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh does not offer restore commands when DEST exists, even as a dangling symlink', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-restore-dest-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'build')
    for (const dangling of [false, true]) {
      const home = join(temp, dangling ? 'home-link' : 'home-present')
      const data = join(home, '.local', 'share')
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
      const lock = join(data, 'hq-bot.lock')
      const backup = join(data, 'hq-bot.old.saved')
      const saved = join(backup, 'old')
      const dest = join(data, 'hq-bot')
      mkdirSync(data, { recursive: true })
      writeApp(saved, 'saved')
      if (dangling) symlinkSync(join(temp, 'missing'), dest)
      else writeApp(dest, 'working')
      mkdirSync(lock)
      const result = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
      assert.notEqual(result.status, 0, result.stderr)
      assert.ok(result.stderr.includes(saved), `stderr must name ${saved}: ${result.stderr}`)
      assert.doesNotMatch(result.stderr, /rm -rf/)
      assert.doesNotMatch(result.stderr, /mv --/)
      assert.doesNotMatch(result.stderr, /^  rmdir .*hq-bot\.old/m)
      assert.equal(readFileSync(join(saved, 'version.txt'), 'utf8'), 'saved')
      if (dangling) {
        assert.equal(lstatSync(dest).isSymbolicLink(), true)
        assert.equal(existsSync(join(temp, 'missing')), false)
      } else {
        assert.equal(readFileSync(join(dest, 'version.txt'), 'utf8'), 'working')
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh says nothing for an empty backup and only names a half-deleted backup', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-restore-incomplete-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'build')
    for (const kind of ['empty', 'half'] as const) {
      const home = join(temp, 'home-' + kind)
      const data = join(home, '.local', 'share')
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
      const lock = join(data, 'hq-bot.lock')
      const backup = join(data, 'hq-bot.old.' + kind)
      mkdirSync(data, { recursive: true })
      if (kind === 'empty') mkdirSync(backup)
      else {
        mkdirSync(join(backup, 'old'), { recursive: true })
        writeFileSync(join(backup, 'old', 'partial.txt'), 'partial')
      }
      mkdirSync(lock)
      const result = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
      assert.notEqual(result.status, 0, result.stderr)
      assert.doesNotMatch(result.stderr, /rm -rf/)
      assert.doesNotMatch(result.stderr, /mv --/)
      assert.doesNotMatch(result.stderr, /To restore it/)
      if (kind === 'empty') {
        assert.equal(result.stderr.includes('hq-bot.old.empty'), false, result.stderr)
      } else {
        assert.ok(result.stderr.includes(join(backup, 'old')), result.stderr)
        assert.equal(readFileSync(join(backup, 'old', 'partial.txt'), 'utf8'), 'partial')
      }
      assert.equal(existsSync(join(data, 'hq-bot')), false)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh names all valid backups and prints no commands when several exist', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-restore-many-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'build')
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    const lock = join(data, 'hq-bot.lock')
    const first = join(data, 'hq-bot.old.first')
    const second = join(data, 'hq-bot.old.second')
    const empty = join(data, 'hq-bot.old.empty')
    mkdirSync(data, { recursive: true })
    writeApp(join(first, 'old'), 'first')
    writeApp(join(second, 'old'), 'second')
    mkdirSync(empty)
    mkdirSync(lock)
    const result = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
    assert.notEqual(result.status, 0, result.stderr)
    assert.ok(result.stderr.includes(join(first, 'old')), result.stderr)
    assert.ok(result.stderr.includes(join(second, 'old')), result.stderr)
    assert.equal(result.stderr.includes('hq-bot.old.empty'), false, result.stderr)
    assert.doesNotMatch(result.stderr, /^\s+(rmdir|mv|rm) /m, result.stderr)
    assert.doesNotMatch(result.stderr, /rm -rf/)
    assert.equal(existsSync(join(data, 'hq-bot')), false)
    assert.equal(existsSync(lock), true)
    assert.equal(readFileSync(join(first, 'old', 'version.txt'), 'utf8'), 'first')
    assert.equal(readFileSync(join(second, 'old', 'version.txt'), 'utf8'), 'second')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh reports an unwritable data folder instead of another installer', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-unwritable-'))
  try {
    const build = join(temp, 'build')
    tinyBuild(build, 'old')
    const home = join(temp, 'home')
    mkdirSync(home, { recursive: true })
    const dataFile = join(home, 'data-file')
    writeFileSync(dataFile, 'not a directory')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: dataFile, XDG_CONFIG_HOME: join(home, '.config') }
    const fileResult = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
    assert.notEqual(fileResult.status, 0)
    assert.match(fileResult.stderr, /data folder is not writable/i)
    assert.doesNotMatch(fileResult.stderr, /Another HQ Bot install or removal is running/)
    if (typeof process.getuid === 'function' && process.getuid() !== 0) {
      const home2 = join(temp, 'home2')
      const data = join(home2, '.local', 'share')
      mkdirSync(data, { recursive: true })
      chmodSync(data, 0o555)
      try {
        const env2: NodeJS.ProcessEnv = { ...process.env, HOME: home2, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home2, '.config') }
        const result = spawnSync('bash', [script, build], { env: env2, encoding: 'utf8' })
        assert.notEqual(result.status, 0)
        assert.match(result.stderr, /The HQ Bot data folder is not writable/)
        assert.doesNotMatch(result.stderr, /Another HQ Bot install or removal is running/)
        assert.equal(existsSync(join(data, 'hq-bot.lock')), false)
      } finally {
        chmodSync(data, 0o755)
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh refuses a percent sign in the launcher path with a clear message', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-percent-'))
  try {
    const build = join(temp, 'build')
    mkdirSync(build)
    writeFileSync(join(build, 'hq-bot'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(build, 'hq-bot'), 0o755)
    writeFileSync(join(build, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    const home = join(temp, 'home 100%')
    const data = join(home, '.local', 'share')
    const old = join(data, 'hq-bot')
    mkdirSync(old, { recursive: true })
    writeFileSync(join(old, 'version.txt'), 'old')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    const result = spawnSync('bash', [script, build], { env, encoding: 'utf8' })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /home path contains "%"/)
    assert.match(result.stderr, /without "%"/)
    assert.equal(readFileSync(join(old, 'version.txt'), 'utf8'), 'old')
    assert.equal(existsSync(join(data, 'hq-bot.lock')), false)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh restores the old app on INT, TERM and HUP in the swap window', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const mv = toolPath('mv')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-signal-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const newBuild = join(temp, 'new-build')
    makeBuild(oldBuild, 'old')
    makeBuild(newBuild, 'new')
    for (const signal of ['INT', 'TERM', 'HUP'] as const) {
      const home = join(temp, `home-${signal}`)
      const data = join(home, '.local', 'share')
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
      execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
      const installed = join(data, 'hq-bot')
      const fakeBin = join(temp, `bin-${signal}`)
      mkdirSync(fakeBin)
      const fakeMv = join(fakeBin, 'mv')
      writeFileSync(
        fakeMv,
        `#!/bin/sh
case "$1" in
  --) exec ${JSON.stringify(mv)} "$@" ;;
esac
case "$2" in
  */hq-bot.old.*/old)
    ${JSON.stringify(mv)} "$@" || exit $?
    kill -${signal} "$PPID"
    exit 0
    ;;
esac
exec ${JSON.stringify(mv)} "$@"
`,
      )
      chmodSync(fakeMv, 0o755)
      const result = spawnSync('bash', [script, newBuild], {
        env: { ...env, PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}` },
        encoding: 'utf8',
      })
      assert.notEqual(result.status, 0, `${signal} must stop the update: ${result.stderr}`)
      assert.equal(readFileSync(join(installed, 'version.txt'), 'utf8'), 'old')
      assert.equal(readdirSync(data).some((name) => name.startsWith('hq-bot.old.')), false)
      assert.equal(existsSync(join(data, 'hq-bot.lock')), false)
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh keeps the old backup and reports its path when restoring fails', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const mv = toolPath('mv')
  const mktemp = toolPath('mktemp')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-restore-fail-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const newBuild = join(temp, 'new-build')
    makeBuild(oldBuild, 'old')
    makeBuild(newBuild, 'new')
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
    const fakeBin = join(temp, 'bin')
    mkdirSync(fakeBin)
    const fakeMv = join(fakeBin, 'mv')
    writeFileSync(
      fakeMv,
      `#!/bin/sh
if [ "$1" = "--" ]; then
  case "$2" in
    */hq-bot.old.*/old) echo "simulated restore failure" >&2; exit 1 ;;
  esac
fi
exec ${JSON.stringify(mv)} "$@"
`,
    )
    chmodSync(fakeMv, 0o755)
    const fakeMktemp = join(fakeBin, 'mktemp')
    writeFileSync(
      fakeMktemp,
      `#!/bin/sh
case "$*" in
  *com.hqbot.linux.desktop*) exit 1 ;;
esac
exec ${JSON.stringify(mktemp)} "$@"
`,
    )
    chmodSync(fakeMktemp, 0o755)
    const result = spawnSync('bash', [script, newBuild], {
      env: { ...env, PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}` },
      encoding: 'utf8',
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Could not restore the previous HQ Bot installation/)
    const backupDir = readdirSync(data).find((name) => name.startsWith('hq-bot.old.'))
    assert.ok(backupDir, `backup must remain: ${result.stderr}`)
    const kept = join(data, backupDir, 'old')
    assert.ok(result.stderr.includes(kept), `stderr must name ${kept}: ${result.stderr}`)
    assert.equal(readFileSync(join(kept, 'version.txt'), 'utf8'), 'old')
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('install.sh removes the temporary desktop file when the final move fails', () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const mv = toolPath('mv')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-desktop-tmp-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const newBuild = join(temp, 'new-build')
    makeBuild(oldBuild, 'old')
    makeBuild(newBuild, 'new')
    writeFileSync(join(newBuild, 'hq-bot.desktop'), readFileSync(join(root, 'packaging/linux/hq-bot.desktop'), 'utf8'))
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const apps = join(data, 'applications')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
    const fakeBin = join(temp, 'bin')
    mkdirSync(fakeBin)
    const fakeMv = join(fakeBin, 'mv')
    writeFileSync(
      fakeMv,
      `#!/bin/sh
case "$1" in
  */com.hqbot.linux.desktop.*) exit 1 ;;
esac
exec ${JSON.stringify(mv)} "$@"
`,
    )
    chmodSync(fakeMv, 0o755)
    const result = spawnSync('bash', [script, newBuild], {
      env: { ...env, PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}` },
      encoding: 'utf8',
    })
    assert.notEqual(result.status, 0)
    assert.equal(readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8'), 'old')
    const leftovers = readdirSync(apps).filter(
      (name) => name.startsWith('com.hqbot.linux.desktop.') && name !== 'com.hqbot.linux.desktop',
    )
    assert.deepEqual(leftovers, [])
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('a second installer fails clearly without touching a paused first installer at every swap step', { timeout: 60000 }, async () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const mv = toolPath('mv')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-paused-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const newBuild = join(temp, 'new-build')
    tinyBuild(oldBuild, 'old')
    tinyBuild(newBuild, 'new')
    const steps = ['old', 'new', 'desktop']
    for (const mode of ['before', 'after']) {
      for (const step of steps) {
        const home = join(temp, `${mode}-${step}`)
        const data = join(home, '.local', 'share')
        const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
        execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
        const fakeBin = join(temp, `bin-${mode}-${step}`)
        mkdirSync(fakeBin)
        const wrapper = join(fakeBin, 'mv')
        writeFileSync(
          wrapper,
          `#!/bin/sh
real=${JSON.stringify(mv)}
step=""
if [ "$1" != "--" ]; then
  if [ "$1" = "$HQ_TEST_DEST" ]; then step=old
  elif [ "$2" = "$HQ_TEST_DEST" ]; then step=new
  elif [ "$2" = "$HQ_TEST_APPS/com.hqbot.linux.desktop" ]; then step=desktop
  fi
fi
if [ -n "$step" ] && [ "$HQ_PAUSE_MODE" = "before-$step" ]; then
  : > "$HQ_READY"
  while [ ! -e "$HQ_RESUME" ]; do sleep 0.01; done
fi
"$real" "$@" || exit $?
status=$?
if [ -n "$step" ] && [ "$HQ_PAUSE_MODE" = "after-$step" ]; then
  : > "$HQ_READY"
  while [ ! -e "$HQ_RESUME" ]; do sleep 0.01; done
fi
exit $status
`,
        )
        chmodSync(wrapper, 0o755)
        const ready = join(temp, `ready-${mode}-${step}`)
        const resume = join(temp, `resume-${mode}-${step}`)
        const envA: NodeJS.ProcessEnv = {
          ...env,
          PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}`,
          HQ_TEST_DEST: join(data, 'hq-bot'),
          HQ_TEST_APPS: join(data, 'applications'),
          HQ_PAUSE_MODE: `${mode}-${step}`,
          HQ_READY: ready,
          HQ_RESUME: resume,
        }
        const first = runAsync('bash', [script, newBuild], { env: envA })
        await waitForPath(ready)
        const before = existsSync(join(data, 'hq-bot')) ? readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8') : 'none'
        const lock = join(data, 'hq-bot.lock')
        const second = spawnSync('bash', [script, newBuild], { env, encoding: 'utf8' })
        assert.notEqual(second.status, 0, `${mode}-${step}: second installer must fail`)
        assert.match(second.stderr, /Another HQ Bot install or removal is running/)
        assert.ok(second.stderr.includes(lock), second.stderr)
        assert.match(second.stderr, /rmdir/)
        const after = existsSync(join(data, 'hq-bot')) ? readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8') : 'none'
        assert.equal(after, before, `${mode}-${step}: second installer changed the app`)
        assert.equal(existsSync(lock), true)
        writeFileSync(resume, 'go')
        const firstResult = await first
        assert.equal(firstResult.status, 0, `${mode}-${step}: ${firstResult.stderr}`)
        assertTinyApp(home, ['new'])
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})

test('installers survive many concurrent update pairs, including signals during the swap', { timeout: 60000 }, async () => {
  const root = join(import.meta.dirname, '..')
  const script = join(root, 'packaging/linux/install.sh')
  const mv = toolPath('mv')
  const temp = mkdtempSync(join(tmpdir(), 'hq-bot-install-stress-'))
  try {
    const oldBuild = join(temp, 'old-build')
    const buildA = join(temp, 'a-build')
    const buildB = join(temp, 'b-build')
    tinyBuild(oldBuild, 'old')
    tinyBuild(buildA, 'A')
    tinyBuild(buildB, 'B')
    const home = join(temp, 'home')
    const data = join(home, '.local', 'share')
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, XDG_DATA_HOME: data, XDG_CONFIG_HOME: join(home, '.config') }
    execFileSync('bash', [script, oldBuild], { env, encoding: 'utf8' })
    // The full run is for Linux, where the installer is used. A busy Mac needs over a minute for it.
    const normalPairs = process.platform === 'linux' ? 135 : 25
    for (let i = 0; i < normalPairs; i++) {
      const [a, b] = await Promise.all([
        runAsync('bash', [script, buildA], { env }),
        runAsync('bash', [script, buildB], { env }),
      ])
      assert.ok(a.status !== null && b.status !== null, `pair ${i} did not exit`)
      assert.ok(a.status === 0 || a.status === 1, `pair ${i} A exited ${a.status}: ${a.stderr}`)
      assert.ok(b.status === 0 || b.status === 1, `pair ${i} B exited ${b.status}: ${b.stderr}`)
      assert.ok(a.status === 0 || b.status === 0, `pair ${i}: both concurrent updaters failed`)
      assertTinyApp(home, ['old', 'A', 'B'])
    }
    const signalPairs = 15
    const signals = ['TERM', 'INT', 'HUP'] as const
    for (let i = 0; i < signalPairs; i++) {
      const signal = signals[i % signals.length]
      const fakeBin = join(temp, 'signal-bin')
      rmSync(fakeBin, { recursive: true, force: true })
      mkdirSync(fakeBin)
      const wrapper = join(fakeBin, 'mv')
      writeFileSync(
        wrapper,
        `#!/bin/sh
real=${JSON.stringify(mv)}
if [ "$1" != "--" ] && [ "$1" = "$HQ_TEST_DEST" ]; then
  "$real" "$@" || exit $?
  : > "$HQ_READY"
  while [ ! -e "$HQ_RELEASE" ]; do sleep 0.005; done
  kill -${signal} "$PPID"
  exit 0
fi
exec "$real" "$@"
`,
      )
      chmodSync(wrapper, 0o755)
      const ready = join(temp, `signal-ready-${i}`)
      const release = join(temp, `signal-release-${i}`)
      const envA: NodeJS.ProcessEnv = {
        ...env,
        PATH: `${fakeBin}:${env.PATH ?? '/usr/bin:/bin'}`,
        HQ_TEST_DEST: join(data, 'hq-bot'),
        HQ_READY: ready,
        HQ_RELEASE: release,
      }
      const beforeSignal = readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8')
      const first = runAsync('bash', [script, buildA], { env: envA })
      await waitForPath(ready)
      const second = spawnSync('bash', [script, buildB], { env, encoding: 'utf8' })
      assert.notEqual(second.status, 0, `signal pair ${i}: second installer must fail`)
      assert.match(second.stderr, /Another HQ Bot install or removal is running/)
      writeFileSync(release, 'go')
      const firstResult = await first
      assert.notEqual(firstResult.status, 0, `signal pair ${i}: signalled installer must fail`)
      assertTinyApp(home, [beforeSignal])
      assert.equal(readFileSync(join(data, 'hq-bot', 'version.txt'), 'utf8'), beforeSignal)
      rmSync(ready, { force: true })
      rmSync(release, { force: true })
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
