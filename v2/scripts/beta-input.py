"""Build on a trusted Mac without release credentials, then sign on the Developer ID host."""
import argparse
from importlib import import_module
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile

from desktop_source import source_digest

os.environ['HQ_RELEASE_CHANNEL'] = 'beta'
mac = import_module('mac-preview')
run = mac.run


def stage_input(stage, output):
    source = source_digest()
    app = mac.prepare_desktop(stage, None, beta_input=True)
    mac.verify_electron_fuses(app)
    helper = app / 'Contents/Helpers' / (mac.HELPER + '.app')
    helper.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=mac.OUT) as tmp:
        src = Path(tmp)
        mac.build_workspace(src, helper, None)
        template = src / 'App/Identity/HermesHQ-native-mac.entitlements'
        shutil.copyfile(template, output / 'workspace.entitlements')
        local = src / 'local.entitlements'
        rights = plistlib.loads(template.read_bytes())
        local.write_bytes(plistlib.dumps({k: v for k, v in rights.items() if k.startswith('com.apple.security.')}))
        adhoc = ['codesign', '--force', '--sign', '-', '--timestamp=none']
        for framework in (helper / 'Contents/Frameworks').glob('*.framework'):
            run(*adhoc, framework)
        run(*adhoc, '--entitlements', local, helper)
    (app / 'Contents/Resources/hq-source.sha256').write_text(source + '\n')
    run(*adhoc, '--preserve-metadata=entitlements', app)
    run('codesign', '--verify', '--strict', '--deep', app)
    mac.verify_architecture(app, mac.ARCH)
    mac.run_smoke_on_copy(stage, app)
    sdk = subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip()
    run('xcrun', 'swiftc', '-sdk', sdk, '-target', mac.TARGET + '-apple-ios26.0-macabi',
        mac.BASE / 'tests/mac/PreviewVault.swift', '-o', output / 'VaultProbe')
    if source != source_digest():
        raise SystemExit('Desktop sources changed during the build.')
    app.rename(output / app.name)


def seal(stage, archive, checksum):
    # Compare with the digest received directly from the trusted worker, never one inside the ZIP.
    if import_module('release-beta').digest(archive) != checksum:
        raise SystemExit('Signing input does not match the builder checksum.')
    identity = mac.developer_id()
    mac.vault_permissions(mac.PROFILE, identity)
    run('ditto', '-x', '-k', archive, stage)
    folder = stage / 'input'
    app = folder / (mac.NAME + '.app')
    if (app / 'Contents/Resources/hq-source.sha256').read_text().strip() != source_digest():
        raise SystemExit('Signing input was built with different sources.')
    run('codesign', '--verify', '--strict', '--deep', app)
    mac.verify_architecture(app, mac.ARCH)
    mac.verify_electron_fuses(app)
    helper = app / 'Contents/Helpers' / (mac.HELPER + '.app')
    plugins = list((app / 'Contents/PlugIns').glob('*.appex'))
    if {item.name for item in plugins} != {'HQBotWidgets.appex', 'HQBotShare.appex'}:
        raise SystemExit('Unexpected preview extensions.')
    for plugin in plugins:
        rights = mac.entitlements(plugin)
        if not rights.get('com.apple.security.app-sandbox') or mac.FORBIDDEN_ENTITLEMENTS.intersection(rights):
            raise SystemExit('Unexpected extension entitlements.')
    for name in ('Helpers', 'PlugIns'):
        (app / 'Contents' / name).rename(folder / name)
    subprocess.run(['node', mac.BASE / 'scripts/sign-mac-input.mjs', app], check=True,
                   env={**os.environ, 'HQ_PREVIEW_SIGNING_SHA1': identity})
    for name in ('Helpers', 'PlugIns'):
        (folder / name).rename(app / 'Contents' / name)
    for plugin in plugins:
        run('codesign', '--force', '--sign', identity, '--options', 'runtime', '--timestamp',
            '--preserve-metadata=entitlements', plugin)
    mac.sign_workspace(folder / 'workspace.entitlements', helper, identity)
    mac.package(stage, app, identity, worker_probe=folder / 'VaultProbe')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('--arch', required=True, choices=mac.APPLE_ARCH)
    parser.add_argument('--seal', type=Path, help='Trusted signing-input ZIP')
    parser.add_argument('--sha256', help='Digest reported by the trusted build job')
    args = parser.parse_args()
    if not mac.BETA or mac.PRIVATE or bool(args.seal) != bool(args.sha256):
        parser.error('Supply --seal and --sha256 together for the signing step.')
    mac.OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=mac.OUT) as tmp:
        stage = Path(tmp)
        if args.seal:
            seal(stage, args.seal, args.sha256)
        else:
            output = stage / 'input'
            output.mkdir()
            stage_input(stage, output)
            run('chmod', '-R', 'a+rX', output)
            archive = mac.OUT / mac.ARCHIVE_NAME.replace('.zip', '-input.zip')
            candidate = stage / archive.name
            run('ditto', '-c', '-k', '--keepParent', output, candidate)
            candidate.replace(archive)
            run('shasum', '-a', '256', archive)
