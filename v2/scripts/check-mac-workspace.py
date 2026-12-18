"""Exercise the native Mac helper's URL receiver against isolated loopback gateways.

The test builds its own Debug app. Only the disposable archive receives the
observation hooks and process-local account storage. No change is made to
the upstream checkout, the release helper or the installed HQ applications.
"""
import argparse
import base64
import json
import os
import plistlib
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from workspace import BASE, BUILD, REV, assemble, run

ID = 'com.hqbot.testing.workspacetour'
SWIFT = BASE / 'tests/mac/WorkspaceTour.swift'


def replace(source, before, after):
    if source.count(before) != 1:
        raise RuntimeError('Review the native test observation point ' + before[:70])
    return source.replace(before, after)


def observe(src):
    route = src / 'App/WorkspaceRoute.swift'
    text = route.read_text()
    text = replace(text, 'if id == "home" { return true }',
                   'if id == "home" { WorkspaceTour.outcome = "home"; return true }')
    text = replace(text, 'MacSettingsWindow.open(section: .gateway)\n                    return',
                   'WorkspaceTour.outcome = MacSettingsWindow.open(section: .gateway) ? "gateway" : "declined"\n                    return')
    text = replace(text, 'MacSettingsWindow.open(); return',
                   'WorkspaceTour.outcome = MacSettingsWindow.open() ? "settings" : "declined"; return')
    text = replace(text, 'MacSettingsWindow.open(section: section) { return }',
                   'MacSettingsWindow.open(section: section) { WorkspaceTour.outcome = "settings"; return }')
    text = replace(text, 'MacOpenQuickly.openOnOwnTab(root, .goTo, item) { return }',
                   'MacOpenQuickly.openOnOwnTab(root, .goTo, item) { WorkspaceTour.outcome = "navigation"; return }')
    text = replace(text, 'root.present(nav, animated: true)',
                   'root.present(nav, animated: true)\n                    WorkspaceTour.outcome = "detail"')
    text = replace(text, 'let alert = UIAlertController(', 'WorkspaceTour.outcome = "unavailable"\n        let alert = UIAlertController(')
    route.write_text(text + '\n' + SWIFT.read_text() + '\n' + SWIFT.with_name('MigrationFixture.swift').read_text())
    delegate = src / 'App/AppDelegate.swift'
    text = replace(delegate.read_text(), 'MacShots.startIfAsked(window)                  // [mac] -HQDebugMacShots, once signed in',
                   'WorkspaceTour.start(window)')
    delegate.write_text(text)
    # Keep the public source's real login, storage ordering and gateway clients.
    # Substitute the two private disk methods only, using the existing lock.
    vault = src / 'HermesKit/Net/Keychain.swift'
    text = vault.read_text()
    for method, body in (
        ('private func raw() throws(GatewayFailure) -> SavedAccounts?', 'return Self.testAccounts[service]'),
        ('private func store(_ list: SavedAccounts) throws(GatewayFailure)',
         'Self.testAccounts[service] = list.accounts.isEmpty ? nil : list\n        if signedOutPending { markSignedOut(false) }'),
    ):
        start = text.index(method + ' {') + len(method + ' {')
        end = text.index('\n    }', start)
        text = text[:start] + '\n        ' + body + text[end:]
    vault.write_text(replace(text, 'nonisolated struct AccountVault: Sendable {',
                             'nonisolated struct AccountVault: Sendable {\n    nonisolated(unsafe) private static var testAccounts: [String: SavedAccounts] = [:]'))


def build(src):
    project = assemble(src, False)
    observe(src)
    derived = src / 'derived'
    run('xcodebuild', '-project', project, '-scheme', 'HermesHQNative',
        '-destination', 'platform=macOS,variant=Mac Catalyst', '-configuration', 'Debug',
        '-derivedDataPath', derived, '-onlyUsePackageVersionsFromResolvedFile', '-jobs', '8', '-quiet',
        'CODE_SIGNING_ALLOWED=NO', 'COMPILER_INDEX_STORE_ENABLE=NO', 'ENABLE_DEBUG_DYLIB=NO',
        'DEBUG_INFORMATION_FORMAT=dwarf', 'HQ_APP_BUNDLE_ID=' + ID, 'HQ_KEYCHAIN_SERVICE=' + ID,
        'HQ_URL_SCHEME=hqbot-workspace-tour', 'HQ_URL_NAME=' + ID, 'HQ_BUNDLE_DISPLAY_NAME=HQ Workspace Tour',
        'build', cwd=src)
    bundle = derived / 'Build/Products/Debug-maccatalyst/HQ.app'
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    assert info['CFBundleIdentifier'] == ID
    sandbox = src / 'Sandbox.plist'
    sandbox.write_bytes(plistlib.dumps({'com.apple.security.app-sandbox': True, 'com.apple.security.network.client': True}))
    for framework in (bundle / 'Contents/Frameworks').glob('*.framework'):
        run('codesign', '-s', '-', '--force', '--timestamp=none', framework)
    run('codesign', '-s', '-', '--force', '--timestamp=none', '--entitlements', sandbox, bundle)
    run('codesign', '--verify', '--deep', '--strict', bundle)
    print('Built disposable Mac Catalyst tour against', REV, flush=True)
    return bundle


# An accepted URL can still land on the previous page or Settings' default.
# Identify the owning native controller, including the two workspace modes.
PAGES = {
    'home': 'RootSplitController', 'gateway': 'GatewayPageController', 'workspace-gateways': 'GatewayPageController',
    'about': 'AboutController', 'appearance': 'AppearancePageView', 'backup-reset': 'BackupResetPageView',
    'billing': 'BillingPageView', 'capabilities': 'CapabilitiesHubController', 'chat': 'ChatSettingsPageView',
    'command-center': 'CommandCenterView', 'composio': 'ConnectAppsController', 'connectors': 'CapabilitiesViewController',
    'device-access': 'DeviceAccessSettingsController', 'files': 'MoreWorkspaceController.more.files',
    'review': 'MoreWorkspaceController.more.review', 'import-sessions': 'ImportSessionsView',
    'jobs': 'JobsViewController', 'kanban': 'KanbanViewController', 'keys': 'KeysPageView',
    'marketplace': 'MarketplaceController', 'messaging': 'MessagingListView', 'webhooks': 'WebhooksListView',
    'notifications': 'NotificationsSettingsController', 'pinned': 'DashboardPagesBand',
    'artifacts': 'ArtifactsViewController', 'plugin-page.hermes-hq-gbrain': 'GBrainHomeController',
    'proactivity-beta': 'ProactivityBetaView', 'profiles': 'ProfilesListView', 'providers': 'ProvidersPageView',
    'quick-actions': 'QuickActionsViewController', 'sessions': 'SessionsViewController',
    'settings': 'MacSettingsNavigationController', 'shopping': 'ShoppingPaymentsPageController',
    'sounds': 'SoundsHapticsPageView', 'spawn-tree': 'SpawnTreeView', 'star-map': 'StarMapPage',
    'tasks': 'TasksViewController', 'terminal': 'TerminalViewController', 'usage': 'UsagePageView',
    'vault': 'PasswordsPageController', 'config:voice': 'VoiceSectionView',
    **{'config:' + name: 'ConfigSectionView' for name in ('model', 'chat', 'safety', 'memory', 'browser', 'advanced', 'workspace')},
    **{'openclaw:' + key: 'OpenClaw' + kind + 'View' for key, kind in {
        'about': 'About', 'activity': 'Activity', 'approvals': 'ExecApprovals', 'channels': 'Channels',
        'config': 'Config', 'custodian': 'Custodian', 'dashboards': 'Dashboards', 'debug': 'Debug',
        'devices': 'GatewayControl', 'dreaming': 'Dreaming', 'files': 'AgentFiles', 'labs': 'Labs',
        'live': 'LiveWorkspace', 'mcp': 'MCP', 'meetings': 'MeetingsLogbook', 'memory': 'MemoryWiki',
        'memory-import': 'MemoryImport', 'models': 'Models', 'plugins': 'Plugins', 'portals': 'SystemsWorktrees',
        'profile': 'ProfileActivity', 'questions': 'Questions', 'search': 'WebSearch', 'secrets': 'Secrets',
        'skill-workshop': 'SkillWorkshop', 'skills': 'Skills', 'status': 'GatewayControl',
        'systems': 'SystemsWorktrees', 'voice': 'VoiceSettings', 'workboard': 'Workboard',
    }.items()},
}


def verify_pages(lines):
    correct = True
    for line in lines:
        if line.startswith('HQ-ROUTE OPEN '):
            _, _, key, _, tree = line.split(maxsplit=4)
            if key not in PAGES or PAGES[key] not in tree:
                print('Unexpected destination for', key, tree, flush=True)
                correct = False
    return correct


def tour(bundle, src, claw, legacy=False):
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    assert info['CFBundleIdentifier'] == ID
    exe = bundle / 'Contents/MacOS' / info['CFBundleExecutable']
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    user = src / 'test-account.json'
    args = [sys.executable, '-B']
    args += (['scripts/fixtures/openclaw-gateway.py', '--pages', '--port', port] if claw else
             [str(BASE / 'tests/ios/gateway.py'), '--hermes-cookies', '--port', port, '--credentials', str(user)])
    (src / 'UITests').mkdir(exist_ok=True)
    with tempfile.TemporaryFile(mode='w+') as log:
        gateway = subprocess.Popen(args, cwd=src, stdout=log, stderr=log,
                                   env={**os.environ, 'HQ_MAC_WORKSPACE_TOUR': '0' if legacy else '1'})
        try:
            for _ in range(150):
                if gateway.poll() is not None:
                    raise RuntimeError('The local test gateway stopped before launch')
                try:
                    with socket.create_connection(('127.0.0.1', int(port)), timeout=0.15):
                        break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError('The local test gateway did not start')
            env = {'PATH': '/usr/bin:/bin', 'HOME': str(src), 'CFFIXED_USER_HOME': str(src), 'LANG': 'en_US.UTF-8'}
            if legacy:
                env['HQ_TOUR_LEGACY'] = '1'
            if claw:
                env.update(HQN_SIGNIN_URL='ws://127.0.0.1:' + port, HQN_SIGNIN_OPENCLAW_TOKEN='demo-token-123')
            else:
                data = json.loads(user.read_text())
                assert data['url'] == 'http://127.0.0.1:' + port
                env.update(HQN_SIGNIN_URL=data['url'], HQN_SIGNIN_USERNAME=data['username'], HQN_SIGNIN_PASSWORD=data['password'])
            # Never print fixture credentials, gateway transcripts or the app's system log.
            result = subprocess.run([exe, '-HQDebugReadOnly', 'YES'], env=env, cwd=src, stdout=subprocess.PIPE,
                                    stderr=log, timeout=260, text=True, errors='replace')
            lines = [line for line in result.stdout.splitlines() if line.startswith('HQ-ROUTE ')]
            print('\n'.join(lines), flush=True)
            expected = {key for group in json.loads((BASE / 'native/places.json').read_text()).values()
                        for key in group if key.startswith('openclaw:') == claw}
            if legacy:
                expected = {'messaging', 'webhooks'}
            seen = [line.split()[2] for line in lines if line.startswith('HQ-ROUTE OPEN ')]
            correct = verify_pages(lines)
            return result.returncode == 0 and set(seen) == expected and len(seen) == len(expected) and correct
        finally:
            gateway.terminate()
            gateway.wait(timeout=10)
            user.unlink(missing_ok=True)


def migration(bundle, src):
    info = plistlib.loads((bundle / 'Contents/Info.plist').read_bytes())
    assert info['CFBundleIdentifier'] == ID
    exe = bundle / 'Contents/MacOS' / info['CFBundleExecutable']
    with tempfile.TemporaryDirectory(dir=src) as folder:
        env = {'PATH': '/usr/bin:/bin', 'HOME': folder, 'CFFIXED_USER_HOME': folder,
               'LANG': 'en_US.UTF-8', 'HQ_TOUR_WRITE_CACHE': '1'}
        result = subprocess.run([exe, '-HQDebugReadOnly', 'YES'], env=env, cwd=src, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=75, check=True)
        packets = [line[9:] for line in result.stdout.splitlines() if line.startswith(b'HQ-CACHE ')]
        if len(packets) != 1 or len(packets[0]) > 2_000_000:
            raise RuntimeError('The native app did not write the expected test export')
        files = json.loads(base64.b64decode(packets[0], validate=True))
        root = Path(folder) / 'Application Support'
        for name, data in files.items():
            path = root / name
            if not path.resolve().is_relative_to(root.resolve()) or '..' in Path(name).parts:
                raise RuntimeError('Unexpected fixture path')
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(base64.b64decode(data, validate=True))
        print('Native migration export contains', len(files), 'fictional files', flush=True)
        run(BASE / 'node_modules/.bin/tsx', BASE / 'scripts/check-mac-migration.ts', root, cwd=BASE)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--build-only', action='store_true')
    parser.add_argument('--run-built', action='store_true')
    parser.add_argument('--migration-only', action='store_true')
    args = parser.parse_args()
    if args.build_only and args.run_built:
        parser.error('Choose either --build-only or --run-built.')
    BUILD.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BUILD) as directory:
        src = Path(directory)
        if args.run_built:
            bundle = BUILD / 'HQ Workspace Tour.app'
            assemble(src, False)
        else:
            bundle = build(src)
        if args.build_only:
            target = BUILD / 'HQ Workspace Tour.app'
            if target.exists():
                raise FileExistsError('Move the previous test bundle before building again.')
            bundle.rename(target)
            return
        migration(bundle, src)
        if args.migration_only:
            return
        results = [tour(bundle, src, claw) for claw in (False, True)]
        results.append(tour(bundle, src, False, legacy=True))
        if not all(results):
            raise SystemExit('Some native destinations did not open. Review the tour above.')


if __name__ == '__main__':
    main()
