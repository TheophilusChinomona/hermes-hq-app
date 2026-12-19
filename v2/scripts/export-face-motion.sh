#!/usr/bin/env bash
# From HQ Bot on macOS: scripts/export-face-motion.sh > src/hq/heads/hq-motion.json
set -euo pipefail
python3 -B - "$(dirname "$0")" <<'PY'
import json
import subprocess
import sys

sys.path.insert(0, sys.argv[1])
from workspace import REV, SOURCE

if REV != '96104dafcd1227c34a49a52be01d16fe55af7d4c':
    raise SystemExit('Review the face motion exporter before changing the workspace pin.')

def before(path, marker):
    text = subprocess.check_output(
        ['git', '--no-replace-objects', '-C', SOURCE, 'show', f'{REV}:{path}'], text=True)
    if text.count(marker) != 1:
        raise SystemExit(f'Unexpected {path} at {REV}: expected one {marker!r}')
    return text.split(marker)[0]

# Keep the mood lengths and authored clips, excluding tool lookup and shuffled playback.
swift = before('HermesKit/Activity/BotMood.swift', '    init?(tool ') + '}\n'
swift += before('App/Heads/FaceMotion.swift', "// MARK: - A face's loop")
swift += r'''
let easing: [FaceEase] = [.linear, .glide, .spring, .bouncy, .snappy, .drop, .rise]

func track<T>(_ keys: [FaceKey<T>], _ pose: (T) -> [Double]) -> [[Double]] {
    keys.map { key in
        guard let i = easing.firstIndex(of: key.ease) else { fatalError("Unknown FaceEase") }
        return [key.at, Double(i)] + pose(key.value)
    }
}

var result: [String: Any] = ["easing": easing.map { [$0.x1, $0.y1, $0.x2, $0.y2] }]
for mood in BotMood.allCases {
    result[mood.rawValue] = FaceRoutines.clips(mood, facing: 1).map { clip -> [String: Any] in
        let body = track(clip.body) { [$0.x, $0.y, $0.roll, $0.turn, $0.tip, $0.squash] }
        let eyes = track(clip.eyes) { [$0.x, $0.y, $0.lids, $0.wide, $0.tilt] }
        return ["length": clip.length, "body": body, "eyes": eyes]
    }
}
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
'''

def number(text):
    n = round(float(text), 6)
    return int(n) if n.is_integer() else n

raw = subprocess.check_output(['xcrun', '--sdk', 'macosx', 'swift', '-'], input=swift, text=True)
data = json.loads(raw, parse_float=number)
names = 'thinking reading searching running writing browsing messaging making replying asking done failed'.split()
aliases = {'making': 'creating', 'done': 'success', 'failed': 'failure'}
output = {'easing': data.pop('easing')}
if data.keys() != set(names) or not all(data.values()):
    raise SystemExit('Unexpected or empty FaceRoutines')
for name in names:
    output[aliases.get(name, name)] = [
        {k: clip[k] for k in ('length', 'body', 'eyes')} for clip in data[name]]
print(json.dumps(output, separators=(',', ':'), allow_nan=False))
PY
