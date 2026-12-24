"""Render the pinned iPhone completion sounds, offline, without running the iOS app.

Run from v2/android on a Mac with Swift 6.2 and HQ_WORKSPACE_SOURCE configured.
These are generated sources. Android builds never need Xcode or a native checkout.
"""
import argparse
import re
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT.parent / 'scripts'))


def renderer():
    from workspace import REV, SOURCE

    def read(filename):
        return subprocess.check_output(
            ['git', '-C', SOURCE, 'show', f'{REV}:App/Audio/{filename}.swift'], text=True)

    cue = read('CompletionCue')
    synth = cue[cue.index('nonisolated enum CompletionCueSynth {'):]
    presets = read('CompletionSounds')
    assert [int(n) for n in re.findall(r'Preset\(id: (\d+),', presets)] == list(range(1, 15))
    return presets + '\n' + synth + r"""
@main
struct AndroidCues {
    static func main() throws {
        let out = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        for preset in CompletionSoundVariant.presets {
            let id = preset.id
            let item = id == 1 ? CompletionCueSynth.wavData() : CompletionSoundVariant.wavData(id)
            guard let data = item else { fatalError("Missing completion cue") }
            try data.write(to: out.appendingPathComponent("hq_cue_\(id).wav"), options: .atomic)
        }
    }
}
"""


def render(source, out):
    with tempfile.TemporaryDirectory() as d:
        binary = Path(d) / 'render'
        subprocess.run(['swiftc', '-O', '-parse-as-library', '-swift-version', '6',
                        source, '-o', binary], check=True)
        out.mkdir(parents=True, exist_ok=True)
        subprocess.run([binary, out], check=True)
        for number in range(1, 15):
            with wave.open(str(out / f'hq_cue_{number}.wav'), 'rb') as track:
                assert track.getnchannels() == 1 and track.getsampwidth() == 2
                assert track.getframerate() == 44100 and 0 < track.getnframes() < 44100 * 4


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    split = parser.add_mutually_exclusive_group()
    split.add_argument('--prepare', type=Path)
    split.add_argument('--prepared', type=Path)
    args = parser.parse_args()
    if args.prepare:
        args.prepare.parent.mkdir(parents=True, exist_ok=True)
        args.prepare.write_text(renderer())
    else:
        with tempfile.TemporaryDirectory() as d:
            entry = args.prepared or Path(d) / 'AndroidCues.swift'
            if not args.prepared:
                entry.write_text(renderer())
            render(entry, ROOT / 'app/src/main/res/raw')
