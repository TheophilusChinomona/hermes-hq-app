import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve, dirname } from 'node:path'

const sdkInfo = (...args) => execFileSync('/usr/bin/xcrun', args, { encoding: 'utf8' }).trim()

// Extract the module's intent definitions during compilation. Metadata lives
// in the containing app's Resources, alongside the in-process native module.
export function buildAccess(output, bundleID) {
  const root = fileURLToPath(new URL('../electron/mac/', import.meta.url))
  const scratch = mkdtempSync(join(tmpdir(), 'hq-device-'))
  const object = join(scratch, 'Bridge.o')
  const target = (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0'
  const build = (...args) => execFileSync('/usr/bin/xcrun', args, { stdio: 'inherit' })
  try {
    build(
      'clang',
      '-target',
      target,
      '-c',
      '-O2',
      '-I' + resolve(process.execPath, '../../include/node'),
      join(root, 'Bridge.c'),
      '-o',
      object,
    )
    const files = readdirSync(root)
      .filter((path) => path.endsWith('.swift'))
      .sort()
      .map((path) => join(root, path))
    const protocols = join(scratch, 'protocols.json')
    const values = join(scratch, 'HQMacAccess.swiftconstvalues')
    const sources = join(scratch, 'sources.txt')
    const list = join(scratch, 'const-values.txt')
    writeFileSync(
      protocols,
      JSON.stringify([
        'AppIntent',
        'AppEntity',
        'AppEnum',
        'AppShortcut',
        'AppShortcutsProvider',
        'EntityQuery',
        'EntityStringQuery',
        'AppIntentsPackage',
        'DynamicOptionsProvider',
        'TransientAppEntity',
      ]),
    )
    writeFileSync(sources, files.join('\n') + '\n')
    writeFileSync(list, values + '\n')
    build(
      'swiftc',
      '-whole-module-optimization',
      '-emit-const-values-path',
      values,
      '-Xfrontend',
      '-const-gather-protocols-file',
      '-Xfrontend',
      protocols,
      '-parse-as-library',
      '-O',
      '-target',
      target,
      '-module-name',
      'HQMacAccess',
      '-emit-library',
      '-Xlinker',
      '-undefined',
      '-Xlinker',
      'dynamic_lookup',
      ...files,
      object,
      '-o',
      output,
    )
    if (bundleID) {
      const product = dirname(output)
      const version = sdkInfo('xcodebuild', '-version').match(/Build version (\S+)/)?.[1]
      if (!version) throw Error('Build the Mac app with Xcode.')
      const toolchain = resolve(sdkInfo('--find', 'swiftc'), '../../..')
      build(
        'appintentsmetadataprocessor',
        '--output',
        product,
        '--module-name',
        'HQMacAccess',
        '--toolchain-dir',
        toolchain,
        '--sdk-root',
        sdkInfo('--sdk', 'macosx', '--show-sdk-path'),
        '--xcode-version',
        version,
        '--platform-family',
        'macOS',
        '--deployment-target',
        '13.0',
        '--target-triple',
        target,
        '--source-file-list',
        sources,
        '--swift-const-vals-list',
        list,
        '--force',
        '--deployment-aware-processing',
        '--no-app-shortcuts-localization',
        '--bundle-identifier',
        bundleID,
        '--binary-file',
        output,
        '--compile-time-extraction',
      )
      const metadata = join(product, 'Metadata.appintents')
      const body = JSON.parse(readFileSync(join(metadata, 'extract.actionsdata'), 'utf8'))
      if (Object.keys(body.actions ?? {}).length !== 10 || body.autoShortcuts?.length !== 10)
        throw Error('The Mac app did not register every Shortcut action.')
      return metadata
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
