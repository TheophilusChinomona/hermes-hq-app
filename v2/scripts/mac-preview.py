"""Stage a local, Developer ID signed Apple silicon ZIP. Never install, submit or publish it."""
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
import sys
import tempfile

from localization import write_strings
from workspace import BASE, assemble, run

BETA = '--beta' in sys.argv or (__name__ == 'mac-preview' and os.getenv('HQ_RELEASE_CHANNEL') == 'beta')
PRIVATE = '--private' in sys.argv
if PRIVATE and BETA:
    raise ValueError('The private preview must not use the beta update channel.')
PREVIEW = BASE / 'release/mac-preview'
OUT = BASE / 'release/beta' if BETA else BASE / 'release/private-preview' if PRIVATE else PREVIEW
NAME = 'HQ 2 Preview'
VERSION = json.loads((BASE / 'scripts/beta.json').read_text())['version'] if BETA or PRIVATE else '2.0.4'
if not re.fullmatch(r'2\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})', VERSION):
    raise ValueError('Expected an HQ 2 version')
APP_ID = 'com.hqbot.preview2.mac'
HELPER = NAME + ' Workspace ' + VERSION
SCHEME = 'hqbot-preview2-workspace'
PROFILE = Path(os.getenv('HQ_PREVIEW_WORKSPACE_PROFILE', PREVIEW / 'workspace.provisionprofile')).expanduser()
APS = 'com.apple.developer.aps-environment'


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


def entitlements(app):
    return plistlib.loads(subprocess.check_output(
        ['codesign', '-d', '--entitlements', '-', '--xml', app], stderr=subprocess.DEVNULL))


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
    run('python3', '-B', BASE / 'scripts/check-preview-browser.py', src, cwd=BASE)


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
    dd = PREVIEW / 'derived'
    identifier = APP_ID + '.workspace'
    run('nice', '-n', '10', 'xcodebuild', '-project', project, '-scheme', 'HermesHQNative',
        '-destination', 'platform=macOS,variant=Mac Catalyst', '-configuration', 'Release',
        '-derivedDataPath', dd, '-onlyUsePackageVersionsFromResolvedFile',
        '-jobs', '12', '-quiet', 'CODE_SIGNING_ALLOWED=NO', 'COMPILER_INDEX_STORE_ENABLE=NO',
        'SWIFT_COMPILATION_MODE=incremental', 'DEBUG_INFORMATION_FORMAT=dwarf',
        'ARCHS=arm64', 'MARKETING_VERSION=' + VERSION, 'HQ_APP_BUNDLE_ID=' + identifier,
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


def prepare_desktop(stage, identity):
    # Build in a fresh copy. In particular never package a local dist, .env,
    # gateway data, or an existing release/workspace app.
    for name in ('assets', 'src', 'vendor', 'native', 'electron', 'scripts', 'tests'):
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
            if 'https://gethqapp.com/beta/mac/arm64/' not in javascript or 'setFeedURL' not in javascript:
                raise ValueError('Missing beta update channel')
            continue
        if any(api in javascript for api in ('autoUpdater', 'setFeedURL', 'electron-updater', 'update-electron-app')):
            raise ValueError('The standalone preview cannot use an Electron updater')
    if identity is None:
        if not PRIVATE:
            raise ValueError('Only a private preview can be staged on a build machine without the key.')
        run('node', 'scripts/package.mjs', '--private-input', cwd=stage)
    else:
        subprocess.run(['node', 'scripts/package.mjs', '--mac-preview'], cwd=stage, check=True,
                       env={**os.environ, 'HQ_PREVIEW_SIGNING_SHA1': identity})
    product = stage / 'release' / (NAME + '-darwin-arm64') / (NAME + '.app')
    scratch = stage / 'release/mac-preview'
    scratch.mkdir()
    return product.rename(scratch / product.name)


def verify(bundle):
    run('codesign', '--verify', '--deep', '--strict', bundle)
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
            if APS in permissions:
                required = push_grant(embedded, developer_id())
                if any(permissions.get(k) != v for k, v in required.items()):
                    raise ValueError('The signed Mac push grant does not match this preview.')
            elif os.getenv('HQ_MAC_PUSH_PROFILE') or embedded.exists():
                raise ValueError('The Mac push entitlement is missing.')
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
        signature = subprocess.check_output(['codesign', '-dvvv', app], stderr=subprocess.STDOUT, text=True)
        if not all(s in signature for s in ('Authority=Developer ID Application:', 'Timestamp=', '(runtime)')):
            raise ValueError('Missing hardened Developer ID signature or secure timestamp')
    if list(bundle.rglob('app-update.yml')) or list(bundle.rglob('appcast.xml')):
        raise ValueError('Unexpected updater configuration in the preview')


def package(stage, app, identity):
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
    run('node', 'scripts/workspace-smoke.mjs', '--mac-preview', *(['--beta'] if BETA else ['--private'] if PRIVATE else []), cwd=stage)
    run('bash', 'scripts/check-preview-vault.sh', app, cwd=stage)
    archive = app.parent / f'HQ-2-Preview-{VERSION}-arm64.zip'
    run('/usr/bin/ditto', '-c', '-k', '--keepParent', app, archive)
    dest = OUT / app.name
    if dest.exists():
        shutil.rmtree(dest)
    app.rename(dest)
    archive.replace(OUT / archive.name)
    print('Signed standalone Mac preview ready for notarization:', OUT / archive.name)


def main():
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise SystemExit('Run this package job on Apple silicon.')
    OUT.mkdir(parents=True, exist_ok=True)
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
        package(stage, app, identity)


if __name__ == '__main__':
    main()
