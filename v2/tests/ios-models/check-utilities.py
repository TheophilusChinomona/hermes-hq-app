"""Run with python3 tests/ios-models/check-utilities.py on a Mac. No app or simulator."""
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[2]


def additions(name):
    return '\n'.join(line[1:] for line in (root / 'native' / name).read_text().splitlines()
                     if line.startswith('+') and not line.startswith('+++')) + '\n'


def excerpt(source, start, end):
    return source[source.index(start):source.index(end, source.index(start))]


chat = additions('mobile-workspace.patch')
pages = (root / 'native/ComposioBrowser.swift').read_text()
search = additions('phone-page-input.patch')
code = '\n'.join([
    'import Foundation\nimport Observation\nimport CoreGraphics',
    excerpt(chat, 'private actor PhoneLibraryIndex', 'private struct PhoneLibrary: View'),
    excerpt(chat, 'nonisolated private func safeReadingURL', '// A page with interaction'),
    excerpt(chat, 'private final class PhoneReadingPage', 'private final class PhoneBrowser:'),
    'struct ComposioFilters {',
    excerpt(pages, '    enum Order:', '    private func initial('),
    '}',
    pages[pages.index('@MainActor @Observable\nfinal class ComposioPages'):],
    excerpt(search, '@MainActor final class WorkSearchInput:', '    /// On iOS some list pages'),
    (root / 'tests/ios-models/Utilities.swift').read_text(),
])
with TemporaryDirectory() as work:
    source = Path(work) / 'Utilities.swift'
    source.write_text(code)
    binary = Path(work) / 'utilities'
    subprocess.run(['swiftc', '-swift-version', '6', '-default-isolation', 'MainActor', '-parse-as-library',
                    str(source), '-o', str(binary)], check=True)
    subprocess.run([str(binary)], check=True)
