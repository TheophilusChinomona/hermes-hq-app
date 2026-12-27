"""Portable fingerprint of the release inputs shared by the Mac and Windows builders."""
from hashlib import sha256
from pathlib import Path


def source_digest(base=Path(__file__).resolve().parent.parent):
    paths = [base / name for name in ('package.json', 'package-lock.json', 'tsconfig.json',
                                       'vite.config.ts', 'index.html', 'tiles.html', 'THIRD_PARTY.md')]
    for folder in ('assets', 'src', 'vendor', 'native', 'electron', 'scripts', 'packaging/windows', 'release-notes'):
        for path in (base / folder).rglob('*'):
            if path.is_file() and path.name != '.DS_Store' and '__pycache__' not in path.parts:
                paths.append(path)
    digest = sha256()
    for path in sorted(paths, key=lambda item: item.relative_to(base).as_posix()):
        digest.update(path.relative_to(base).as_posix().encode('utf-8') + b'\0')
        data = path.read_bytes()
        if b'\0' not in data:
            data = data.replace(b'\r\n', b'\n')
        digest.update(sha256(data).digest())
    return digest.hexdigest()


if __name__ == '__main__':
    print(source_digest())
