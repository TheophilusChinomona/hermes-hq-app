"""Build both Windows targets during signing enrollment. These outputs cannot be published."""
import json
import os
from pathlib import Path
import subprocess

from desktop_source import source_digest

root = Path(__file__).resolve().parents[1]
release = root / 'release'


def machine(path):
    with path.open('rb') as binary:
        if binary.read(2) != b'MZ':
            raise ValueError(f'Invalid Windows executable: {path.name}')
        binary.seek(0x3c)
        binary.seek(int.from_bytes(binary.read(4), 'little'))
        if binary.read(4) != b'PE\0\0':
            raise ValueError(f'Not a PE executable: {path.name}')
        return int.from_bytes(binary.read(2), 'little')


if __name__ == '__main__':
    receipt = release / 'windows-check.json'
    receipt.unlink(missing_ok=True)
    source = source_digest()
    version = json.loads((root / 'scripts/beta.json').read_text())['version']
    env = os.environ.copy()
    env.pop('HQ_WINDOWS_SIGN', None)
    subprocess.run(['npm.cmd' if os.name == 'nt' else 'npm', 'run', 'package:windows', '--', '--arch=all'],
                   env=env, cwd=root, check=True)
    for arch, expected in [('x64', 0x8664), ('arm64', 0xaa64)]:
        app = release / ('HQ 2 Preview-win32-' + arch)
        for path in (app / 'HQ 2 Preview.exe', app / 'resources/speech/sherpa-onnx.node'):
            if machine(path) != expected:
                raise SystemExit(f'Windows {arch} has the wrong architecture in {path.name}.')
    if source_digest() != source:
        raise SystemExit('Desktop sources changed during the Windows build.')
    receipt.write_text(json.dumps(dict(version=version, source=source, checked=['x64', 'arm64'])))
    print('Checked both Windows architectures. No installers were signed or released.')
