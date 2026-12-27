import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { intentMetadata, intentSources } from './build-mac-access.mjs'
import { stringFlags, writeStrings } from './native-strings.mjs'
import { macTarget } from './mac-arch.mjs'

const minimum = '14.0'
const plist = (path, data) =>
  writeFileSync(
    path,
    execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(data) }),
  )

/** The one folder the widget and the app share. An app group would need a provisioning profile. */
export const widgetFolder = (bundleID) => '/Library/Application Support/' + bundleID + '.widgets/'

export const widgetSources = [
  'WidgetStore.swift',
  'TasksStore.swift',
  'TileWidget.swift',
  'TasksWidget.swift',
  'Widgets.swift',
]

export function widgetInfo({ bundleID, productName, version }) {
  return {
    CFBundleDisplayName: productName,
    CFBundleName: productName + ' Widgets',
    CFBundleExecutable: 'HQBotWidgets',
    CFBundleIdentifier: bundleID + '.widgets',
    CFBundlePackageType: 'XPC!',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleDevelopmentRegion: 'en',
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
    LSMinimumSystemVersion: minimum,
    CFBundleSupportedPlatforms: ['MacOSX'],
    NSExtension: { NSExtensionPointIdentifier: 'com.apple.widgetkit-extension' },
  }
}

/** Compiles the extension into `extension`, unsigned. */
export function compileWidgets(extension, info) {
  const source = fileURLToPath(new URL('../electron/widgets/', import.meta.url))
  const files = widgetSources.map((name) => join(source, name))
  const contents = join(extension, 'Contents')
  const executable = join(contents, 'MacOS', 'HQBotWidgets')
  const target = macTarget(info.arch ?? process.arch, minimum)
  const scratch = mkdtempSync(join(tmpdir(), 'hq-widgets-'))
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources'), { recursive: true })
  try {
    plist(join(contents, 'Info.plist'), widgetInfo(info))
    const intents = intentSources(scratch, 'HQBotWidgets', files)
    execFileSync(
      '/usr/bin/xcrun',
      [
        'swiftc',
        '-O',
        '-whole-module-optimization',
        ...intents.flags,
        ...stringFlags(scratch),
        '-module-name',
        'HQBotWidgets',
        '-target',
        target,
        '-application-extension',
        '-parse-as-library',
        '-Xlinker',
        '-e',
        '-Xlinker',
        '_NSExtensionMain',
        ...files,
        '-o',
        executable,
      ],
      { stdio: 'inherit' },
    )
    writeStrings(join(contents, 'Resources'), scratch)
    // The gallery's Edit Widget reads the tile choice from this metadata.
    const metadata = intentMetadata({
      product: join(contents, 'Resources'),
      name: 'HQBotWidgets',
      target,
      minimum,
      bundleID: info.bundleID + '.widgets',
      binary: executable,
      intents,
    })
    const body = JSON.parse(readFileSync(join(metadata, 'extract.actionsdata'), 'utf8'))
    if (!body.actions?.TileWidgetIntent || !body.entities?.TileEntity)
      throw Error('The Tile widget did not register its choice of tile.')
    if (!body.actions?.TasksWidgetIntent || !body.actions?.TaskCheckOffIntent || !body.entities?.TasksChoice)
      throw Error('The Tasks widget did not register its choice of view and its circle.')
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

// Embedded after Electron's signing pass and before the share extension, which signs the parent again.
export function installWidgets({ bundle, bundleID, productName, version, temp, signer, arch }) {
  const extension = join(bundle, 'Contents', 'PlugIns', 'HQBotWidgets.appex')
  compileWidgets(extension, { bundleID, productName, version, arch })
  const rights = join(temp, 'widgets.entitlements')
  plist(rights, {
    'com.apple.security.app-sandbox': true,
    'com.apple.security.temporary-exception.files.home-relative-path.read-write': [widgetFolder(bundleID)],
  })
  const signature = signer
    ? ['--sign', signer, '--options', 'runtime', '--timestamp']
    : ['--sign', '-', '--timestamp=none']
  execFileSync('/usr/bin/codesign', ['--force', ...signature, '--entitlements', rights, extension], {
    stdio: 'inherit',
  })
}
