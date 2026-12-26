import { flipFuses } from '@electron/fuses'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
// @electron/packager 20 imports plist@5 with a default import. package.mjs
// registers the compatibility hook needed on Node 22; reuse it here.
const { registerPlistCompatHook, fuseConfig } = await import('./package.mjs')
registerPlistCompatHook()
const { packager } = await import('@electron/packager')

export function linuxArch(args = process.argv.slice(2), defaultArch = process.arch) {
  let arch = defaultArch
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--arch=')) arch = args[i].slice(7)
    else if (args[i] === '--arch') arch = args[++i] ?? ''
  }
  if (!['x64', 'arm64'].includes(arch))
    throw Error(`Unsupported Linux architecture: ${arch || '(missing)'}. Choose x64 or arm64.`)
  return arch
}

async function main() {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const { version: electronVersion } = JSON.parse(
    await readFile(join(root, 'node_modules/electron/package.json'), 'utf8'),
  )
  const arch = linuxArch()
  const temp = await mkdtemp(join(tmpdir(), 'hq-bot-pack-linux-'))
  const appDir = join(temp, 'app')
  const out = resolve(root, 'release')

  try {
    await mkdir(appDir)
    await cp(join(root, 'dist'), join(appDir, 'dist'), { recursive: true })
    await writeFile(
      join(appDir, 'package.json'),
      JSON.stringify({
        name: pkg.name,
        productName: pkg.productName,
        version: pkg.version,
        description: pkg.description,
        main: pkg.main,
        desktopName: pkg.desktopName,
      }),
    )

    const notices = []
    for (const file of [
      'THIRD_PARTY.md',
      'src/fonts/LICENSE.txt',
      'src/fonts/families/OFL.txt',
      'src/components/terminal/fonts/LICENSE.txt',
    ]) {
      notices.push(await readFile(join(root, file), 'utf8'))
    }
    for (const dir of ['src/hq', 'vendor/hermes']) {
      notices.push(dir + '\n' + (await readFile(join(root, dir, 'LICENSE'), 'utf8')))
    }
    notices.push('noVNC · unmodified source in novnc-source')
    const rfb = join(root, 'node_modules/@novnc/novnc')
    const docs = join(rfb, 'docs')
    for (const file of (await readdir(docs)).filter((f) => f.startsWith('LICENSE.'))) {
      notices.push(await readFile(join(docs, file), 'utf8'))
    }
    await cp(rfb, join(appDir, 'novnc-source'), { recursive: true })
    await writeFile(join(appDir, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n-----------\n\n'))

    const [folder] = await packager({
      dir: appDir,
      tmpdir: temp,
      out,
      overwrite: true,
      platform: 'linux',
      arch,
      electronVersion,
      name: pkg.productName,
      executableName: 'hq-bot',
      appCategoryType: 'public.app-category.developer-tools',
      asar: { unpack: '**/tile-tools.cjs' },
      prune: false,
      extraResource: [
        join(root, 'packaging/linux/icons/hq-bot.png'),
        join(root, 'assets/HermesHQScreenSetup.zip'),
      ],
    })
    const app = join(folder, 'hq-bot')
    await flipFuses(app, fuseConfig())

    // Desktop integration files travel with the unpacked build so it can be
    // installed or archived without carrying the repository checkout.
    const share = join(folder, 'share')
    await mkdir(join(share, 'icons/hicolor/512x512/apps'), { recursive: true })
    await mkdir(join(share, 'doc/hq-bot'), { recursive: true })
    await cp(
      join(root, 'packaging/linux/icons/hq-bot.png'),
      join(share, 'icons/hicolor/512x512/apps/hq-bot.png'),
    )
    for (const size of ['256x256', '128x128', '64x64', '32x32']) {
      const dir = join(share, 'icons/hicolor', size, 'apps')
      await mkdir(dir, { recursive: true })
      await cp(join(root, 'packaging/linux/icons', size, 'hq-bot.png'), join(dir, 'hq-bot.png'))
    }
    await cp(join(root, 'packaging/linux/hq-bot.desktop'), join(folder, 'hq-bot.desktop'))
    const install = join(folder, 'install.sh')
    await cp(join(root, 'packaging/linux/install.sh'), install)
    await chmod(install, 0o755)
    for (const file of ['LICENSE', 'TRADEMARKS.md', 'UPSTREAM.md', 'LINUX.md']) {
      const source = join(root, '..', file)
      if (existsSync(source)) await cp(source, join(share, 'doc/hq-bot', file))
    }
    await cp(join(root, 'THIRD_PARTY.md'), join(share, 'doc/hq-bot', 'THIRD_PARTY.md'))
    await cp(join(appDir, 'THIRD-PARTY-NOTICES.txt'), join(share, 'doc/hq-bot', 'THIRD-PARTY-NOTICES.txt'))
    console.log('Built and packaged', folder)
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

if (import.meta.main) await main()
