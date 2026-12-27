"""Run the Mac preview's real Nous relay with a deterministic browser and no external connections."""
from pathlib import Path
import platform
import subprocess
import tempfile
import sys

base = Path(__file__).resolve().parent.parent
source = Path(sys.argv[1])  # the disposable, patched Workspace archive
target = sys.argv[2] if len(sys.argv) > 2 else platform.machine()
net = source / 'HermesKit/Net'
auth = (net / 'NousSignIn.swift').read_text()
protocol = (net / 'NousProtocol.swift').read_text()
cloud = (source / 'HermesKit/Cloud/PortalAuth.swift').read_text()
browser = (base / 'native/PreviewBrowser.swift').read_text()
assert browser in (source / 'App/WorkspaceRoute.swift').read_text()


def block(text, start, end):
    return text[text.index(start):text.index(end, text.index(start))]


# Only the system sheet, logging and key window are replaced. The injected
# opener checks the real authorization request and targets only the local relay.
parts = [
    'import Foundation\nimport Security\nimport CryptoKit\nimport UIKit\n',
    block(protocol, 'nonisolated enum NousPKCE', '/// [own-login]'),
    block(protocol, 'nonisolated enum NousGatewayProtocol', '    /// `/api/status`') + '}',
    block(cloud, 'nonisolated enum Portal {', 'nonisolated struct PortalError'),
    'struct PortalAuth { let base = Portal.base\n' +
    block(cloud, '    func authorizeURL(', '    func redeem(') + '}',
    block(auth, '@MainActor protocol NousBrowser', '/// ASWebAuthenticationSession'),
    block(auth, '@MainActor enum NousSignIn', '/// Hermes Cloud'),
    block(browser, 'import AuthenticationServices', 'struct PreviewBrowserControls'),
]
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    (root / 'Auth.swift').write_text('\n'.join(parts))
    binary = root / 'PreviewBrowserTests'
    sdk = subprocess.check_output(['xcrun', '--sdk', 'macosx', '--show-sdk-path'], text=True).strip()
    subprocess.run(['xcrun', 'swiftc', '-parse-as-library', '-swift-version', '6', '-default-isolation', 'MainActor',
                    '-target', target + '-apple-ios26.0-macabi', '-sdk', sdk,
                    '-F', sdk + '/System/iOSSupport/System/Library/Frameworks',
                    '-I', sdk + '/System/iOSSupport/usr/include',
                    '-L', sdk + '/System/iOSSupport/usr/lib', root / 'Auth.swift',
                    net / 'LoopbackRelay.swift', source / 'App/Intents/AlertAnswer.swift',
                    base / 'tests/mac/PreviewBrowser.swift', '-o', binary], check=True)
    subprocess.run([binary], check=True, timeout=25)
