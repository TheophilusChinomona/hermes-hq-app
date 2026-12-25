// Puts a packaged Windows folder into an MSIX, the format the Microsoft Store signs for free.
// node scripts/package-store.mjs <folder> <output.msix> [--arch=x64|arm64] [--probe=<folder>] on a PC with the Windows SDK.
// Partner Center gives the real HQ_STORE_NAME, HQ_STORE_PUBLISHER and HQ_STORE_PUBLISHER_NAME, and HQ_STORE_TITLE is
// the name reserved there. The values below are made up, for tests.
import { Resvg } from '@resvg/resvg-js'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const [folder, output, ...rest] = process.argv.slice(2)
const probe = rest.find((arg) => arg.startsWith('--probe='))?.slice(8)
const { version } = JSON.parse(await readFile(join(root, 'scripts/beta.json'), 'utf8'))
const identity = process.env.HQ_STORE_NAME ?? 'HQTest.HQ2Preview'
const publisher = process.env.HQ_STORE_PUBLISHER ?? 'CN=HQ Test Publisher'
const publisherName = process.env.HQ_STORE_PUBLISHER_NAME ?? 'HQ Test Publisher'
const title = process.env.HQ_STORE_TITLE ?? 'HQ 2 Preview'
const arch = rest.find((arg) => arg.startsWith('--arch='))?.slice(7) ?? 'x64'
if (!['x64', 'arm64'].includes(arch)) throw Error('Choose --arch=x64 or --arch=arm64.')
if (probe && process.env.HQ_STORE_NAME) throw Error('The test program never goes in a real package.')
const escape = (value) => value.replace(/[&<>"]/g, (mark) => `&#${mark.charCodeAt(0)};`)

const entry = (id, exe, name, extensions = '') => `
    <Application Id="${id}" Executable="${exe}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="${name}" Description="${name}" BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150.png" Square44x44Logo="Assets\\Square44.png" />
      <Extensions>${extensions}
      </Extensions>
    </Application>`.replace(/\n      <Extensions>\n      <\/Extensions>/, '')

const links = `
        <uap:Extension Category="windows.protocol">
          <uap:Protocol Name="hermes"><uap:DisplayName>HQ</uap:DisplayName></uap:Protocol>
        </uap:Extension>`

const manifest = `<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">
  <Identity Name="${escape(identity)}" Publisher="${escape(publisher)}" Version="${version}.0" ProcessorArchitecture="${arch}" />
  <Properties>
    <DisplayName>${escape(title)}</DisplayName>
    <PublisherDisplayName>${escape(publisherName)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.18362.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources><Resource Language="en-us" /></Resources>
  <Applications>${entry('HQ', 'HQ 2 Preview.exe', escape(title), links)}${
    probe ? entry('Probe', 'probe\\electron.exe', 'HQ Store Probe') : ''}
  </Applications>
  <Capabilities>
    <Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
    <DeviceCapability Name="microphone" />
  </Capabilities>
</Package>
`

const kits = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin'
const sdk = (await readdir(kits)).filter((name) => /^10\./.test(name)).sort().at(-1)
const temp = await mkdtemp(join(tmpdir(), 'hq-store-'))
try {
  const layout = join(temp, 'layout')
  await cp(resolve(folder), layout, { recursive: true })
  if (probe) await cp(resolve(probe), join(layout, 'probe'), { recursive: true })
  await mkdir(join(layout, 'Assets'))
  const svg = await readFile(join(root, 'assets/hq-bot.svg'))
  for (const [name, size] of [['Square150', 150], ['Square44', 44], ['StoreLogo', 50]])
    await writeFile(join(layout, 'Assets', name + '.png'),
      new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng())
  await writeFile(join(layout, 'AppxManifest.xml'), manifest)
  await mkdir(resolve(output, '..'), { recursive: true })
  execFileSync(join(kits, sdk, 'x64', 'makeappx.exe'), ['pack', '/o', '/h', 'SHA256', '/d', layout, '/p', resolve(output)],
    { stdio: ['ignore', 'ignore', 'inherit'] })
  console.log('Packed', resolve(output))
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
