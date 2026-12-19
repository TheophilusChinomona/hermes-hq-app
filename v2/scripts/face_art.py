"""Compile the desktop face library into the native target without runtime file I/O."""
import json
from pathlib import Path
import re


def generate(output: Path):
    source = Path(__file__).resolve().parents[1] / 'src/hq/heads/hq-art.json'
    art = json.loads(source.read_text())
    lines = ['''// Generated from src/hq/heads/hq-art.json by scripts/face_art.py.
nonisolated enum HQFaceArt {
    struct Form: Sendable {
        let path, inkAccent: String
        let rotation, eyeX, eyeY, eyeTilt, eyeScale, dotX, dotY, centerY: Double
    }
    static let forms: [String: Form] = [''']
    for key, form in art['forms'].items():
        if form['inkAccent'] not in art['palettes']:
            raise ValueError(f'Unknown HQ accent color for {key}')
        form.setdefault('centerY', 506 + .69 * (form['eyeY'] - 447))
        fields = ', '.join(f'{k}: {json.dumps(form[k])}' for k in
                           ('path', 'inkAccent', 'rotation', 'eyeX', 'eyeY', 'eyeTilt', 'eyeScale', 'dotX', 'dotY', 'centerY'))
        lines.append(f'        {json.dumps(key)}: Form({fields}),')
    if art['palettes'].keys() != art['darkPalettes'].keys():
        raise ValueError('HQ light and dark palettes must have the same colors')
    for name in ('palettes', 'darkPalettes'):
        lines.append(f'    ]\n    static let {name}: [String: [String]] = [')
        for key, palette in art[name].items():
            if len(palette) != 6 or not all(re.fullmatch('#[0-9a-fA-F]{6}', c) for c in palette):
                raise ValueError(f'Invalid HQ face palette for {key}')
            lines.append(f'        {json.dumps(key)}: {json.dumps(palette)},')
    lines.append('    ]\n    static let dots: [String: (large: [String], small: [String])] = [')
    for key, pattern in art['dots'].items():
        for field, side in (('large', 9), ('small', 5)):
            mask = pattern[field]
            if len(mask) != side or any(len(row) != side or set(row) - set('.ox') for row in mask):
                raise ValueError(f'Invalid {side}x{side} Dots face for {key}')
        lines.append(f'        {json.dumps(key)}: ({json.dumps(pattern["large"])}, {json.dumps(pattern["small"])}),')
    lines.append('    ]\n}\n')
    output.write_text('\n'.join(lines))
