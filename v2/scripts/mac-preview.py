"""Stage a local, Developer ID signed Mac ZIP. Never install, submit or publish it."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import subprocess
import tempfile

from desktop_source import source_digest
from localization import write_strings
from mac_arch import APPLE_ARCH, catalyst_settings, mac_arch, verify_architecture
from workspace import BASE, assemble, run

parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False, add_help=__name__ == '__main__')
parser.add_argument('--arch', choices=APPLE_ARCH)
parser.add_argument('--beta', action='store_true')
parser.add_argument('--private', action='store_true')
options = parser.parse_args() if __name__ == '__main__' else parser.parse_known_args()[0]
ARCH = mac_arch(options.arch)
TARGET = APPLE_ARCH[ARCH]
BETA = options.beta or (__name__ == 'mac-preview' and os.getenv('HQ_RELEASE_CHANNEL') == 'beta')
PRIVATE = options.private
if PRIVATE and BETA:
    raise ValueError('The private preview must not use the beta update channel.')
PREVIEW = BASE / 'release/mac-preview'
OUT = BASE / 'release/beta' if BETA else BASE / 'release/private-preview' if PRIVATE else PREVIEW
if ARCH == 'x64':
    OUT = OUT / ARCH
NAME = 'HQ 2 Preview'
VERSION = json.loads((BASE / 'scripts/beta.json').read_text())['version'] if BETA or PRIVATE else '2.0.4'
if not re.fullmatch(r'2\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})', VERSION):
    raise ValueError('Expected an HQ 2 version')
ARCHIVE_NAME = f'HQ-2-Preview-{VERSION}-{ARCH}.zip'
APP_ID = 'com.hqbot.preview2.mac'
HELPER = NAME + ' Workspace ' + VERSION
SCHEME = 'hqbot-preview2-workspace'
PROFILE = Path(os.getenv('HQ_PREVIEW_WORKSPACE_PROFILE', PREVIEW / 'workspace.provisionprofile')).expanduser()
APS = 'com.apple.developer.aps-environment'
FUSE_SENTINEL = b'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
EXPECTED_FUSES = {
    0: ('RunAsNode', False),
    1: ('EnableCookieEncryption', True),
    2: ('EnableNodeOptionsEnvironmentVariable', False),
    3: ('EnableNodeCliInspectArguments', False),
    4: ('EnableEmbeddedAsarIntegrityValidation', True),
    5: ('OnlyLoadAppFromAsar', True),
    6: ('LoadBrowserProcessSpecificV8Snapshot', False),
    7: ('GrantFileProtocolExtraPrivileges', True),
}
FORBIDDEN_ENTITLEMENTS = frozenset({
    'com.apple.security.cs.disable-library-validation',
    'com.apple.security.cs.allow-unsigned-executable-memory',
    'com.apple.security.cs.allow-dyld-environment-variables',
    'com.apple.security.get-task-allow',
    'get-task-allow',
    'com.apple.security.device.bluetooth',
    'com.apple.security.device.usb',
    'com.apple.security.device.print',
})
MAIN_APP_ALLOWED_ENTITLEMENTS = frozenset({
    'com.apple.security.cs.allow-jit',
    'com.apple.security.automation.apple-events',
    'com.apple.security.device.audio-input',
    # The main app only, for the photo sheet. Helpers are refused it by their own lists.
    'com.apple.security.device.camera',
    'com.apple.security.personal-information.addressbook',
    'com.apple.security.personal-information.calendars',
    'com.apple.security.personal-information.location',
    'com.apple.security.personal-information.photos-library',
})
PUSH_ENTITLEMENTS = frozenset({
    'com.apple.application-identifier',
    'com.apple.developer.team-identifier',
    APS,
})
ELECTRON_HELPER_ALLOWED_ENTITLEMENTS = frozenset({
    'com.apple.security.cs.allow-jit',
})
NATIVE_RESOURCE_ALLOWED_ENTITLEMENTS = frozenset()
NATIVE_RESOURCE_BINARIES = ('HQTerminalUnlock', 'HQLiveWords', 'HQMapPicture', 'HQMacAccess.node', 'HQReminders.node')


def read_electron_fuses(binary_path):
    """Read Electron V1 fuse wire flags from an Electron Framework binary."""
    data = Path(binary_path).read_bytes()
    idx = data.find(FUSE_SENTINEL)
    if idx < 0:
        raise ValueError('Electron fuse sentinel not found in ' + str(binary_path))
    if data.find(FUSE_SENTINEL, idx + 1) >= 0:
        raise ValueError('Unexpected duplicate Electron fuse sentinel in ' + str(binary_path))
    header_pos = idx + len(FUSE_SENTINEL)
    if header_pos + 2 > len(data):
        raise ValueError('Truncated Electron fuse header')
    version = data[header_pos]
    length = data[header_pos + 1]
    if version != 1 or header_pos + 2 + length > len(data):
        raise ValueError(f'Unsupported Electron fuse wire version {version} (length {length})')
    raw_flags = data[header_pos + 2:header_pos + 2 + length]
    result = {}
    for index, byte in enumerate(raw_flags):
        if byte == ord('0'):
            result[index] = False
        elif byte == ord('1'):
            result[index] = True
        else:
            raise ValueError(f'Unexpected Electron fuse byte {byte!r} at index {index}')
    return result


def verify_electron_fuses(bundle):
    framework = bundle / 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'
    if not framework.is_file():
        framework = bundle / 'Contents/Frameworks/Electron Framework.framework/Electron Framework'
    fuses = read_electron_fuses(framework)
    for index, (name, expected) in EXPECTED_FUSES.items():
        if fuses.get(index) is not expected:
            raise ValueError(f'Electron fuse {name} must be {expected}, got {fuses.get(index)}')
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    integrity = info.get('ElectronAsarIntegrity', {}).get('Resources/app.asar')
    if (not isinstance(integrity, dict) or integrity.get('algorithm') != 'SHA256'
            or not re.fullmatch(r'[0-9a-f]{64}', str(integrity.get('hash', '')))):
        raise ValueError('Missing or invalid ElectronAsarIntegrity digest in Info.plist')
    return fuses


def check_entitlements_policy(permissions, *, allowed, label):
    forbidden = sorted(key for key, value in permissions.items() if key in FORBIDDEN_ENTITLEMENTS and value)
    if forbidden:
        raise ValueError(f'{label} carries forbidden entitlement(s): {", ".join(forbidden)}')
    unexpected = sorted(key for key in permissions if key not in allowed)
    if unexpected:
        raise ValueError(f'{label} carries unexpected entitlement(s): {", ".join(unexpected)}')


def entitlements(app):
    raw = subprocess.check_output(
        ['codesign', '-d', '--entitlements', '-', '--xml', app], stderr=subprocess.DEVNULL)
    return plistlib.loads(raw) if raw.strip() else {}


def push_permissions(profile, certificate):
    """Only a Developer ID grant for the exact outer Mac app may enable remote notifications."""
    team, = profile['TeamIdentifier']
    prefix, = profile['ApplicationIdentifierPrefix']
    grants = profile['Entitlements']
    required = {
        'com.apple.application-identifier': prefix + '.' + APP_ID,
        'com.apple.developer.team-identifier': team,
        APS: 'production',
    }
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if ('OSX' not in profile['Platform'] or profile.get('ProvisionsAllDevices') is not True
            or profile.get('ProvisionedDevices') or not profile['CreationDate'] <= now < profile['ExpirationDate']
            or grants.get('get-task-allow') or grants.get('com.apple.security.get-task-allow')
            or any(grants.get(key) != value for key, value in required.items())
            or certificate.upper() not in {hashlib.sha1(c).hexdigest().upper() for c in profile['DeveloperCertificates']}):
        raise ValueError('Use a current Developer ID profile granting production push to ' + APP_ID)
    return required


def push_grant(path, identity):
    if not path.is_file():
        raise ValueError('HQ_MAC_PUSH_PROFILE must point to a Mac Developer ID profile.')
    profile = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', path]))
    return push_permissions(profile, identity)


def vault_permissions(profile_path, certificate):
    """Catalyst always uses the Data Protection Keychain, including outside the App Store."""
    if not profile_path.is_file():
        raise SystemExit('Set HQ_PREVIEW_WORKSPACE_PROFILE to the preview Workspace Developer ID profile.')
    profile = plistlib.loads(subprocess.check_output(['security', 'cms', '-D', '-i', profile_path]))
    team, = profile['TeamIdentifier']
    prefix, = profile['ApplicationIdentifierPrefix']
    full = prefix + '.' + APP_ID + '.workspace'
    grants = profile['Entitlements']
    if ('OSX' not in profile['Platform'] or grants.get('get-task-allow')
            or profile['ExpirationDate'] <= datetime.now(timezone.utc).replace(tzinfo=None)
            or certificate.upper() not in {hashlib.sha1(c).hexdigest().upper() for c in profile['DeveloperCertificates']}):
        raise ValueError('A current Mac distribution profile for the signing certificate is required.')
    identity = {'application-identifier': full, 'com.apple.application-identifier': full,
                'com.apple.developer.team-identifier': team}
    if any(grants.get(key) != value for key, value in identity.items()):
        raise ValueError('Wrong Catalyst identity for the standalone preview')
    # Match HQ’s role-scoped vaults, restricted to this preview. Never sign with a wildcard.
    groups = [full + suffix for suffix in ('', '.share', '.push', '.widgets')]
    allowed = grants.get('keychain-access-groups', [])
    if prefix + '.*' not in allowed and not set(groups).issubset(allowed):
        raise ValueError('The profile does not grant the private preview vaults')
    return {**identity, 'keychain-access-groups': groups}


def developer_id():
    choices = subprocess.check_output(['security', 'find-identity', '-v', '-p', 'codesigning'], text=True)
    identities = re.findall(r'\) ([0-9A-F]{40}) "Developer ID Application: [^"]+"', choices)
    requested = os.environ.get('HQ_PREVIEW_SIGNING_SHA1')
    if requested in identities:
        return requested
    if requested or len(identities) != 1:
        raise SystemExit('Select a valid Developer ID Application certificate with HQ_PREVIEW_SIGNING_SHA1.')
    return identities[0]


def build_workspace(src, dest, identity):
    project = assemble(src, False)
    run('git', 'apply', '--directory=' + str(src.relative_to(BASE)),
        BASE / 'native/preview-keychain.patch', cwd=BASE)
    run('git', 'apply', '--directory=' + str(src.relative_to(BASE)),
        BASE / 'native/preview-browser.patch', cwd=BASE)
    compile_workspace(src, project, dest, identity)
    run('python3', '-B', BASE / 'scripts/check-preview-browser.py', src, TARGET, cwd=BASE)


def compile_workspace(src, project, dest, identity):
    # The companion must not claim production HQ's scheme or HQ Bot's route.
    route = src / 'App/WorkspaceRoute.swift'
    template = route.read_text()
    if template.count('"hqbot-workspace"') != 1:
        raise ValueError('Workspace route template changed')
    route.write_text(template.replace('"hqbot-workspace"', f'"{SCHEME}"') + '\n'
                     + (BASE / 'native/PreviewSignIn.swift').read_text() + '\n'
                     + (BASE / 'native/PreviewBrowser.swift').read_text())
    # The preview adds its own sign-in flow after the shared workspace is assembled.
    write_strings(src)
    strings = src / 'App/Resources/en.lproj/InfoPlist.strings'
    strings.write_text(strings.read_text().replace('= "HQ";', f'= "{HELPER}";'))
    dd = PREVIEW / ('derived-' + ARCH)
    identifier = APP_ID + '.workspace'
    run('nice', '-n', '10', 'xcodebuild', '-project', project, '-scheme', 'HermesHQNative',
        *catalyst_settings(ARCH), '-configuration', 'Release',
        '-derivedDataPath', dd, '-onlyUsePackageVersionsFromResolvedFile',
        '-jobs', '12', '-quiet', 'CODE_SIGNING_ALLOWED=NO', 'COMPILER_INDEX_STORE_ENABLE=NO',
        'SWIFT_COMPILATION_MODE=incremental', 'DEBUG_INFORMATION_FORMAT=dwarf',
        'MARKETING_VERSION=' + VERSION, 'HQ_APP_BUNDLE_ID=' + identifier,
        'HQ_KEYCHAIN_SERVICE=' + identifier, 'HQ_URL_SCHEME=' + SCHEME, 'HQ_URL_NAME=' + identifier,
        'HQ_BUNDLE_DISPLAY_NAME=' + HELPER, 'build', cwd=src)
    run('/usr/bin/ditto', dd / 'Build/Products/Release-maccatalyst/HQ.app', dest)
    resources = dest / 'Contents/Resources'
    shutil.copy2(src / 'LICENSE', resources / 'HQ-LICENSE.txt')
    shutil.copy2(BASE / 'native/places.json', resources / 'workspace-routes.json')
    if identity is not None:
        sign_workspace(src / 'App/Identity/HermesHQ-native-mac.entitlements', dest, identity)


def sign_workspace(template, dest, identity):
    entitlements = plistlib.loads(template.read_bytes())
    permissions = {k: v for k, v in entitlements.items() if k.startswith('com.apple.security.')}
    permissions.update(vault_permissions(PROFILE, identity))
    info_file = dest / 'Contents/Info.plist'
    info = plistlib.loads(info_file.read_bytes())
    info['HQPreviewVaultGroup'] = permissions['com.apple.application-identifier']
    info_file.write_bytes(plistlib.dumps(info, fmt=plistlib.FMT_BINARY))
    shutil.copyfile(PROFILE, dest / 'Contents/embedded.provisionprofile')
    sign = ['codesign', '--force', '--sign', identity, '--timestamp', '--options', 'runtime']
    for framework in (dest / 'Contents/Frameworks').glob('*.framework'):
        run(*sign, framework)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        local = Path(tmp) / 'Preview.entitlements'
        local.write_bytes(plistlib.dumps(permissions))
        run(*sign, '--entitlements', local, dest)
    run('codesign', '--verify', '--deep', '--strict', dest)


def prepare_desktop(stage, identity, *, beta_input=False):
    # Build in a fresh copy. In particular never package a local dist, .env,
    # gateway data, or an existing release/workspace app.
    for name in ('assets', 'src', 'vendor', 'native', 'electron', 'scripts', 'tests', 'release-notes'):
        shutil.copytree(BASE / name, stage / name)
    for name in ('index.html', 'tiles.html', 'tsconfig.json', 'playwright.config.ts', 'vite.config.ts',
                 'package-lock.json', 'THIRD_PARTY.md'):
        shutil.copy2(BASE / name, stage / name)
    (stage / 'node_modules').symlink_to(BASE / 'node_modules', target_is_directory=True)
    manifest = json.loads((BASE / 'package.json').read_text())
    manifest.update(name='hq-2-preview', productName=NAME, version=VERSION, previewBundleId=APP_ID)
    manifest['hqMacBeta'] = BETA
    (stage / 'package.json').write_text(json.dumps(manifest))
    run('npm', 'run', 'build', cwd=stage)
    # Never give a local preview an update channel, or ship a beta without one.
    for entry in (stage / 'dist/electron').glob('*.cjs'):
        javascript = entry.read_text()
        if BETA and entry.name == 'main.cjs':
            # The Mac and Windows channels share one feed address and add their own path, which the unit tests check.
            if any(part not in javascript for part in ('"https://gethqapp.com"', f'"mac/{ARCH}"', 'setFeedURL')):
                raise ValueError('Missing beta update channel')
            continue
        if any(api in javascript for api in ('autoUpdater', 'setFeedURL', 'electron-updater', 'update-electron-app')):
            raise ValueError('The standalone preview cannot use an Electron updater')
    if identity is None:
        if not PRIVATE and not (BETA and beta_input):
            raise ValueError('Select a private preview or an explicit beta signing input.')
        run('node', 'scripts/package.mjs', '--beta-input' if beta_input else '--private-input', '--arch', ARCH, cwd=stage)
    else:
        subprocess.run(['node', 'scripts/package.mjs', '--mac-preview', '--arch', ARCH], cwd=stage, check=True,
                       env={**os.environ, 'HQ_PREVIEW_SIGNING_SHA1': identity})
    product = stage / 'release' / (NAME + '-darwin-' + ARCH) / (NAME + '.app')
    scratch = stage / 'release/mac-preview'
    scratch.mkdir()
    return product.rename(scratch / product.name)


def verify_signature_hardened(target, label):
    signature = subprocess.check_output(['codesign', '-dvvv', target], stderr=subprocess.STDOUT, text=True)
    if not all(s in signature for s in ('Authority=Developer ID Application:', 'Timestamp=', '(runtime)')):
        raise ValueError(f'{label} is missing a hardened Developer ID signature or secure timestamp')


def verify(bundle):
    run('codesign', '--verify', '--deep', '--strict', bundle)
    verify_architecture(bundle, ARCH)
    verify_electron_fuses(bundle)
    helper = bundle / 'Contents/Helpers' / (HELPER + '.app')
    for app, identifier in ((bundle, APP_ID), (helper, APP_ID + '.workspace')):
        info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
        if info['CFBundleIdentifier'] != identifier or info['CFBundleShortVersionString'] != VERSION:
            raise ValueError('Unexpected Mac preview identity or version')
        if any(k.startswith('SU') for k in info) or (app / 'Contents/Frameworks/Sparkle.framework').exists():
            raise ValueError('Updates must be absent from the Mac preview')
        permissions = entitlements(app)
        if ('com.apple.security.application-groups' in permissions or permissions.get('com.apple.security.get-task-allow')
                or (app != helper and 'keychain-access-groups' in permissions)):
            raise ValueError('Unexpected shared container, keychain or debug entitlement')
        if 'aps-environment' in permissions or (app == helper and APS in permissions):
            raise ValueError('Only the outer Mac app may register for Apple push.')
        if app == bundle:
            embedded = app / 'Contents/embedded.provisionprofile'
            allowed = set(MAIN_APP_ALLOWED_ENTITLEMENTS)
            if APS in permissions:
                required = push_grant(embedded, developer_id())
                if any(permissions.get(k) != v for k, v in required.items()):
                    raise ValueError('The signed Mac push grant does not match this preview.')
                allowed.update(PUSH_ENTITLEMENTS)
            elif os.getenv('HQ_MAC_PUSH_PROFILE') or embedded.exists():
                raise ValueError('The Mac push entitlement is missing.')
            check_entitlements_policy(permissions, allowed=allowed, label=bundle.name)
        if app == helper:
            required = vault_permissions(app / 'Contents/embedded.provisionprofile', developer_id())
            if info.get('HQPreviewVaultGroup') != required['com.apple.application-identifier']:
                raise ValueError('The preview Keychain group must match the signed application identifier')
            if any(permissions.get(k) != v for k, v in required.items()):
                raise ValueError('Missing or incorrect Workspace sign-in permissions')
            schemes = [s for entry in info['CFBundleURLTypes'] for s in entry['CFBundleURLSchemes']]
            if schemes != [SCHEME] or info['HQKeychainService'] != identifier or info.get('HQAppGroup'):
                raise ValueError('Workspace must have a private URL scheme and Keychain service')
            routes = (app / 'Contents/Resources/workspace-routes.json').read_bytes()
            if (not permissions.get('com.apple.security.app-sandbox')
                    or routes != (BASE / 'native/places.json').read_bytes()):
                raise ValueError('Workspace must be sandboxed and match the desktop menu')
        verify_signature_hardened(app, app.name)
    electron_helpers = sorted((bundle / 'Contents/Frameworks').glob('*.app'))
    if not electron_helpers:
        raise ValueError('Missing Electron helper app bundles under Contents/Frameworks')
    for electron_helper in electron_helpers:
        verify_signature_hardened(electron_helper, electron_helper.name)
        check_entitlements_policy(
            entitlements(electron_helper),
            allowed=ELECTRON_HELPER_ALLOWED_ENTITLEMENTS,
            label=electron_helper.name,
        )
    for resource_name in NATIVE_RESOURCE_BINARIES:
        binary = bundle / 'Contents/Resources' / resource_name
        if not binary.is_file():
            raise ValueError(f'Missing native helper binary {resource_name}')
        verify_signature_hardened(binary, resource_name)
        check_entitlements_policy(
            entitlements(binary),
            allowed=NATIVE_RESOURCE_ALLOWED_ENTITLEMENTS,
            label=resource_name,
        )
    if list(bundle.rglob('app-update.yml')) or list(bundle.rglob('appcast.xml')):
        raise ValueError('Unexpected updater configuration in the preview')


def run_smoke_on_copy(stage, app):
    """Run Playwright smoke checks on a throwaway copy with only CLI inspect enabled,
    keeping the signed release bundle untouched with EnableNodeCliInspectArguments=False."""
    with tempfile.TemporaryDirectory(dir=stage) as tmp:
        smoke_stage = Path(tmp)
        for name in ('scripts', 'native', 'node_modules'):
            (smoke_stage / name).symlink_to(stage / name, target_is_directory=True)
        smoke_release = smoke_stage / 'release/mac-preview' / ('x64' if ARCH == 'x64' else '')
        smoke_release.mkdir(parents=True)
        smoke_app = smoke_release / app.name
        run('/usr/bin/ditto', app, smoke_app)
        framework = smoke_app / 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework'
        if not framework.is_file():
            framework = smoke_app / 'Contents/Frameworks/Electron Framework.framework/Electron Framework'
        raw = bytearray(framework.read_bytes())
        idx = raw.find(FUSE_SENTINEL)
        if idx < 0:
            raise ValueError('Electron fuse sentinel not found in smoke copy')
        inspect_offset = idx + len(FUSE_SENTINEL) + 2 + 3
        raw[inspect_offset] = ord('1')
        framework.write_bytes(raw)
        run('codesign', '--force', '--sign', '-', '--timestamp=none',
            '--preserve-metadata=entitlements', smoke_app / 'Contents/Frameworks/Electron Framework.framework')
        # Hardened helpers cannot load a framework signed by another identity.
        # Keep the entire test-only Electron runtime on the same ad-hoc identity.
        for helper in (smoke_app / 'Contents/Frameworks').glob('* Helper*.app'):
            run('codesign', '--force', '--sign', '-', '--timestamp=none',
                '--preserve-metadata=entitlements', helper)
        run('codesign', '--force', '--sign', '-', '--timestamp=none',
            '--preserve-metadata=entitlements', smoke_app)
        run('node', 'scripts/workspace-smoke.mjs', '--mac-preview', '--arch', ARCH,
            *(['--beta'] if BETA else ['--private'] if PRIVATE else []), cwd=smoke_stage)


def package(stage, app, identity, *, worker_probe=None):
    # Seal only the outer bundle, keeping the signed Catalyst app sandbox intact.
    signing = ['--preserve-metadata=entitlements']
    if os.getenv('HQ_MAC_PUSH_PROFILE'):
        embedded = app / 'Contents/embedded.provisionprofile'
        shutil.copyfile(Path(os.environ['HQ_MAC_PUSH_PROFILE']).expanduser(), embedded)
        permissions = entitlements(app)
        permissions.update(push_grant(embedded, identity))
        plist = stage / 'mac-push.entitlements'
        plist.write_bytes(plistlib.dumps(permissions))
        signing = ['--entitlements', plist]
    run('codesign', '--force', '--sign', identity, '--options', 'runtime', '--timestamp',
        *signing, app)
    verify(app)
    if worker_probe is None:
        run_smoke_on_copy(stage, app)
        run('bash', 'scripts/check-preview-vault.sh', app, cwd=stage)
    else:
        run('bash', BASE / 'scripts/check-preview-vault.sh', app, worker_probe, cwd=BASE)
    verify(app)
    archive = app.parent / ARCHIVE_NAME
    run('/usr/bin/ditto', '-c', '-k', '--keepParent', app, archive)
    dest = OUT / app.name
    if dest.exists():
        shutil.rmtree(dest)
    app.rename(dest)
    archive.replace(OUT / archive.name)
    print('Signed standalone Mac preview ready for notarization:', OUT / archive.name)


def main():
    if platform.system() != 'Darwin':
        raise SystemExit('Run this package job on a Mac.')
    OUT.mkdir(parents=True, exist_ok=True)
    source = source_digest() if BETA else None
    identity = developer_id()
    vault_permissions(PROFILE, identity)
    if os.getenv('HQ_MAC_PUSH_PROFILE'):
        push_grant(Path(os.environ['HQ_MAC_PUSH_PROFILE']).expanduser(), identity)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        stage = Path(tmp)
        app = prepare_desktop(stage, identity)
        helper = app / 'Contents/Helpers' / (HELPER + '.app')
        helper.parent.mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=OUT) as src:
            build_workspace(Path(src), helper, identity)
        if BETA:
            if source != source_digest():
                raise SystemExit('Desktop release sources changed while building.')
            (app / 'Contents/Resources/hq-source.sha256').write_text(source + '\n')
        package(stage, app, identity)


if __name__ == '__main__':
    main()
