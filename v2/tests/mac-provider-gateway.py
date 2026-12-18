"""Run the Mac custom endpoint workflow against a temporary copy of the gateway."""
from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
BASE = {
    'web_models.py': '13dc0a7e257346888a70b19615410a187ba47c713d8fcf16c478b9b02ab636e0',
    'web_routers/config_env.py': '4a95f31b35d69d5118be8f3769265a1e16e72c62ad8a03b45074a126dc685100',
}


def check(source):
    def preflight(path):
        for name, sha in BASE.items():
            assert hashlib.sha256((path / 'hermes_cli' / name).read_bytes()).hexdigest() == sha

    preflight(source)
    patch = ROOT / 'native/hermes-provider-key.patch'
    command = [ROOT / 'node_modules/.bin/tsx', 'scripts/isolated.ts', '--providers']
    subprocess.run(command, cwd=ROOT, check=True)
    with TemporaryDirectory(prefix='hq-provider-source-') as temp:
        target = Path(temp)
        for f in source.iterdir():
            if f.name == 'hermes_cli':
                shutil.copytree(f, target / f.name, ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
            elif f.name == 'hermes_bootstrap.py':
                shutil.copyfile(f, target / f.name)
            elif not f.name.startswith('.') and (f.is_dir() or f.suffix == '.py'):
                (target / f.name).symlink_to(f.resolve())
        subprocess.run(['git', 'apply', patch], cwd=target, check=True)
        subprocess.run([*command, '--patched', target], cwd=ROOT, check=True)
        subprocess.run(['git', 'apply', '--reverse', patch], cwd=target, check=True)
        preflight(target)
    preflight(source)


if __name__ == '__main__':
    check(Path(sys.argv[1]).resolve(strict=True))
