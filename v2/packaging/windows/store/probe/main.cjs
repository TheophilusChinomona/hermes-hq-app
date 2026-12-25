// Runs inside the Store test package, to see what Windows does to an Electron app there. Results go outside AppData.
const { app, BrowserWindow, Notification, safeStorage, Tray, nativeImage } = require('electron')
const { execFile } = require('node:child_process')
const { existsSync, mkdirSync, realpathSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const run = (file, args, env = {}) => new Promise((done) => execFile(file, args, { timeout: 60000, env: { ...process.env, ...env } },
  (error, stdout, stderr) => done({ code: error?.code ?? 0, stdout: stdout.trim(), stderr: stderr.trim().slice(0, 400) })))
const notify = () => new Promise((done) => {
  const note = new Notification({ title: 'HQ Store check', body: 'An alert from the package' })
  setTimeout(() => done('nothing after 10 s'), 10000)
  note.on('show', () => done('shown')).on('failed', (_event, error) => done('failed: ' + error))
  note.show()
  globalThis.note = note
})

app.whenReady().then(async () => {
  const out = { windowsStore: process.windowsStore === true, appData: app.getPath('appData') }
  try {
    const window = new BrowserWindow({ width: 500, height: 300, title: 'HQ Store Probe' })
    out.linkOwner = app.getApplicationNameForProtocol('hermes://')
    out.seal = safeStorage.decryptString(safeStorage.encryptString('kept')) === 'kept'
    out.alert = await notify()
    out.tray = !new Tray(nativeImage.createFromPath(join(process.resourcesPath, '../../resources/HQ.ico'))).isDestroyed()
    const handle = window.getNativeWindowHandle().readBigUInt64LE().toString()
    // 0 approved, 1 declined, 2 unavailable. A machine without Hello can only answer 2.
    out.hello = await run(join(process.resourcesPath, '../../resources/HQUnlock.exe'), ['terminal', handle])
    out.powershell = await run('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ['-NoProfile', '-Command', "'ok ' + (Get-ChildItem HKLM:\\SOFTWARE\\Clients\\StartMenuInternet).Count"])
    const file = join(app.getPath('appData'), 'probe-from-electron.txt')
    writeFileSync(file, 'x')
    out.ownFileVisibleToSelf = existsSync(file)
    // Can a program HQ starts read a file HQ just made, and hand one back? Usual paths first, then the real folder.
    const [, name, publisher] = /WindowsApps\\([^\\_]+)_[^\\]*__([a-z0-9]{13})\\/i.exec(process.execPath) ?? []
    const real = join(process.env.LOCALAPPDATA, 'Packages', name + '_' + publisher, 'LocalCache')
    out.handover = {}
    for (const [label, dir] of [['temp', require('node:os').tmpdir()], ['data', app.getPath('appData')],
      ['realTemp', join(real, 'Local', 'Temp')], ['realData', join(real, 'Roaming')]]) {
      const from = join(dir, 'hq-handover'), given = join(from, 'given.txt'), back = join(from, 'back.txt')
      mkdirSync(from, { recursive: true })
      writeFileSync(given, 'x')
      const answer = await run('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-Command',
        '[string](Test-Path $env:GIVEN); [IO.File]::WriteAllText($env:BACK, "y")'], { GIVEN: given, BACK: back })
      out.handover[label] = { childSees: answer.stdout, childError: answer.stderr.slice(0, 120), returned: existsSync(back), real: realpathSync(given) }
    }
    const marker = 'C:\\Windows\\hermes.exe', shell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    out.marks = {
      plain: await run(marker, ['mark', 'plain']),
      policy1: await run('C:\\Windows\\hqlaunch.exe', ['1', marker, 'mark', 'policy1']),
      policy2: await run('C:\\Windows\\hqlaunch.exe', ['2', marker, 'mark', 'policy2']),
      policy4: await run('C:\\Windows\\hqlaunch.exe', ['4', marker, 'mark', 'policy4']),
      system: await run(shell, ['-NoProfile', '-Command',
        "(Invoke-CimMethod Win32_Process -MethodName Create -Arguments @{ CommandLine = 'C:\\Windows\\hermes.exe mark system' }).ReturnValue"]),
    }
    out.childRegistry = await run('C:\\Windows\\System32\\reg.exe', ['add', 'HKCU\\Software\\HQProbeChild', '/v', 'a', '/d', 'b', '/f'])
  } catch (error) { out.error = String(error?.stack ?? error) }
  writeFileSync('C:\\hqprobe\\probe.json', JSON.stringify(out, null, 2))
  setTimeout(() => app.quit(), 3000)
})
