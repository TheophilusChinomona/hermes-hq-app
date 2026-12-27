import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stringFlags, writeStrings } from './native-strings.mjs'
import { macTarget } from './mac-arch.mjs'

export function shareDocument(bundleID) {
  const type = bundleID + '.share-document'
  return {
    UTExportedTypeDeclarations: [
      {
        UTTypeIdentifier: type,
        UTTypeConformsTo: ['public.data'],
        UTTypeDescription: 'HQ Bot shared items',
        UTTypeTagSpecification: { 'public.filename-extension': ['hqshare'] },
      },
    ],
    CFBundleDocumentTypes: [
      {
        CFBundleTypeName: 'HQ Bot shared items',
        CFBundleTypeRole: 'Viewer',
        LSHandlerRank: 'Alternate',
        LSItemContentTypes: [type],
      },
    ],
  }
}

function plist(path, data) {
  const value = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], {
    input: JSON.stringify(data),
  })
  writeFileSync(path, value)
}

export const shareSources = ['mac/SharePayload.swift', 'share/Items.swift', 'share/ShareList.swift', 'share/ShareViewController.swift']

// Embed only after Electron's signing pass. Re-sign the parent without
// recursing so neither its entitlements nor the extension's are replaced.
export function installShare({ bundle, bundleID, productName, version, icon, temp, signer, arch = process.arch }) {
  const source = fileURLToPath(new URL('../electron/', import.meta.url))
  const extension = join(bundle, 'Contents', 'PlugIns', 'HQBotShare.appex')
  const contents = join(extension, 'Contents')
  const executable = join(contents, 'MacOS', 'HQBotShare')
  const target = macTarget(arch)
  const rights = join(temp, 'share.entitlements')
  const run = (program, ...args) => execFileSync(program, args, { stdio: 'inherit' })
  const signature = signer
    ? ['--sign', signer, '--options', 'runtime', '--timestamp']
    : ['--sign', '-', '--timestamp=none']
  const strings = join(temp, 'share-strings')
  mkdirSync(strings)
  mkdirSync(join(contents, 'MacOS'), { recursive: true })
  mkdirSync(join(contents, 'Resources'), { recursive: true })
  copyFileSync(icon, join(contents, 'Resources', 'Share.icns'))
  plist(rights, {
    'com.apple.security.app-sandbox': true,
    'com.apple.security.files.user-selected.read-only': true,
  })
  plist(join(contents, 'Info.plist'), {
    CFBundleDisplayName: productName,
    CFBundleName: productName + ' Share',
    CFBundleExecutable: 'HQBotShare',
    CFBundleIconFile: 'Share.icns',
    CFBundleIdentifier: bundleID + '.share',
    CFBundlePackageType: 'XPC!',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleDevelopmentRegion: 'en',
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
    LSMinimumSystemVersion: '13.0',
    CFBundleSupportedPlatforms: ['MacOSX'],
    NSExtension: {
      NSExtensionPointIdentifier: 'com.apple.share-services',
      NSExtensionPrincipalClass: 'HQShareViewController',
      NSExtensionAttributes: {
        NSExtensionActivationRule: {
          NSExtensionActivationSupportsText: true,
          NSExtensionActivationSupportsWebURLWithMaxCount: 1,
          NSExtensionActivationSupportsImageWithMaxCount: 10,
          NSExtensionActivationSupportsMovieWithMaxCount: 10,
          NSExtensionActivationSupportsFileWithMaxCount: 10,
        },
      },
    },
  })
  run(
    '/usr/bin/xcrun',
    'swiftc',
    '-O',
    '-module-name',
    'HQBotShare',
    '-target',
    target,
    '-application-extension',
    '-parse-as-library',
    '-Xlinker',
    '-e',
    '-Xlinker',
    '_NSExtensionMain',
    ...stringFlags(strings),
    ...shareSources.map((name) => join(source, name)),
    '-o',
    executable,
  )
  writeStrings(join(contents, 'Resources'), strings)
  run('/usr/bin/codesign', '--force', ...signature, '--entitlements', rights, extension)
  // Keep automation on the parent only. Preserve Electron's existing
  // runtime entitlements, including on a signed preview.
  const existing = execFileSync('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', bundle])
  const parent = join(temp, 'parent.entitlements')
  const permissions = existing.length ? JSON.parse(execFileSync('/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', '-'], { input: existing, encoding: 'utf8' })) : {}
  plist(parent, { ...permissions, 'com.apple.security.automation.apple-events': true })
  run('/usr/bin/codesign', '--force', ...signature, '--entitlements', parent, bundle)
}
