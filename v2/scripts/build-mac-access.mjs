import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve, dirname } from 'node:path'
import { macTarget } from './mac-arch.mjs'

const sdkInfo = (...args) => execFileSync('/usr/bin/xcrun', args, { encoding: 'utf8' }).trim()

// The compiler writes down each intent's constant values, and Apple's processor turns them into the metadata that
// Shortcuts, Siri and the widget gallery read.
export function intentSources(scratch, name, files) {
  const protocols = join(scratch, 'protocols.json')
  const values = join(scratch, name + '.swiftconstvalues')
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
  const flags = [
    '-emit-const-values-path',
    values,
    '-Xfrontend',
    '-const-gather-protocols-file',
    '-Xfrontend',
    protocols,
  ]
  return { sources, list, flags }
}
export function intentMetadata({ product, name, target, minimum, bundleID, binary, intents }) {
  const version = sdkInfo('xcodebuild', '-version').match(/Build version (\S+)/)?.[1]
  if (!version) throw Error('Build the Mac app with Xcode.')
  const toolchain = resolve(sdkInfo('--find', 'swiftc'), '../../..')
  execFileSync(
    '/usr/bin/xcrun',
    [
      'appintentsmetadataprocessor',
      '--output',
      product,
      '--module-name',
      name,
      '--toolchain-dir',
      toolchain,
      '--sdk-root',
      sdkInfo('--sdk', 'macosx', '--show-sdk-path'),
      '--xcode-version',
      version,
      '--platform-family',
      'macOS',
      '--deployment-target',
      minimum,
      '--target-triple',
      target,
      '--source-file-list',
      intents.sources,
      '--swift-const-vals-list',
      intents.list,
      '--force',
      '--deployment-aware-processing',
      '--no-app-shortcuts-localization',
      '--bundle-identifier',
      bundleID,
      '--binary-file',
      binary,
      '--compile-time-extraction',
    ],
    { stdio: 'inherit' },
  )
  return join(product, 'Metadata.appintents')
}

// Extract the module's intent definitions during compilation. Metadata lives
// in the containing app's Resources, alongside the in-process native module.
export function buildAccess(output, bundleID, arch = process.arch) {
  const root = fileURLToPath(new URL('../electron/mac/', import.meta.url))
  const scratch = mkdtempSync(join(tmpdir(), 'hq-device-'))
  const object = join(scratch, 'Bridge.o')
  const target = macTarget(arch)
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
    const intents = intentSources(scratch, 'HQMacAccess', files)
    build(
      'swiftc',
      '-whole-module-optimization',
      ...intents.flags,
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
      const metadata = intentMetadata({
        product: dirname(output),
        name: 'HQMacAccess',
        target,
        minimum: '13.0',
        bundleID,
        binary: output,
        intents,
      })
      const body = JSON.parse(readFileSync(join(metadata, 'extract.actionsdata'), 'utf8'))
      // Ten named Shortcuts, and the reminders intent Siri finds by its schema.
      if (Object.keys(body.actions ?? {}).length !== 11 || body.autoShortcuts?.length !== 10)
        throw Error('The Mac app did not register every Shortcut action.')
      return metadata
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
