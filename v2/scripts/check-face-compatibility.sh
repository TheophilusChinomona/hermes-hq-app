#!/usr/bin/env bash
# Run the pinned native model and bitmap renderer on macOS, or pass booted iOS simulator UDIDs.
set -euo pipefail
cd "$(dirname "$0")/.."
work="$(mktemp -d /tmp/hqb-face-contract.XXXXXXXX)"
trap 'rm -rf "$work"' EXIT

# Desktop must ship the same authored clips as the pinned native renderer.
scripts/export-face-motion.sh > "$work/hq-motion.json"
if ! cmp -s "$work/hq-motion.json" src/hq/heads/hq-motion.json; then
  echo 'HQ motion data differs from the native Shapes routines. Regenerate it with scripts/export-face-motion.sh.' >&2
  exit 1
fi

python3 -B - "$work" <<'PY'
from pathlib import Path
import subprocess, sys
sys.path.insert(0, 'scripts')
from workspace import SOURCE, REV, FACE_PATCHES, run
from face_art import generate
folder = Path(sys.argv[1])

# Apply the exact same overlays as the simulator build to a disposable copy.
archive = folder / 'heads.tar'
run('git', '-C', SOURCE, 'archive', '-o', archive, REV, 'App/Heads')
run('tar', '-xf', archive, cwd=folder)
run('git', 'apply', '--include=App/Heads/*', *FACE_PATCHES, cwd=folder)
generate(folder / 'HQFaceArt.swift')

def read(name):
    if name.startswith('App/Heads/'):
        return (folder / (name + '.swift')).read_text()
    return subprocess.check_output(['git', '-C', SOURCE, 'show', f'{REV}:{name}.swift'], text=True)

for name in ('HeadRecord', 'HeadDescribe', 'HeadModel', 'MatrixHead', 'HeadGeometry', 'ThemeHeadSVG', 'SVGMini', 'SVGPathData'):
    (folder / (name + '.swift')).write_text(read('App/Heads/' + name))

# Keep the production JSON decoder and drawing code separate from the app, photo store and UI cache.
(folder / 'JSON.swift').write_text(read('HermesKit/Contracts').split('// MARK: - Accounts and connection')[0])
(folder / 'Regex.swift').write_text(read('HermesKit/Model/RosterPreview').split('nonisolated enum RosterPreview')[0])
renderer = read('App/Heads/HeadRenderer').split('/// A picture handed back')[0].replace('import UIKit', 'import Foundation')
view = read('App/Heads/HeadView')
start = view.index('    static func hasFace(')
method = view[start:].split('\n    }')[0] + '\n    }'
(folder / 'Pictures.swift').write_text(renderer + '\nenum HeadView {\n' + method + '\n}\n')
PY

sdk=macosx
options=(-swift-version 6 -parse-as-library -D HQ_FACE_CONTRACT)
if (( $# )); then
  sdk=iphonesimulator
  options+=(-target "$(uname -m)-apple-ios26.0-simulator")
fi
xcrun --sdk "$sdk" swiftc "${options[@]}" "$work"/*.swift \
  tests/ios/faces/FaceCompatibility.swift -o "$work/check"
node --import tsx tests/ios/faces/compatibility.mjs "$work/check" "$@"
