"""Run the Mac custom endpoint workflow against a temporary copy of the gateway."""
from pathlib import Path
import hashlib
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
BASES = ({
    # v1.0.4
    'web_models.py': '13dc0a7e257346888a70b19615410a187ba47c713d8fcf16c478b9b02ab636e0',
    'web_routers/config_env.py': '4a95f31b35d69d5118be8f3769265a1e16e72c62ad8a03b45074a126dc685100',
}, {
    # v1.0.5
    'web_models.py': 'ec51f0368ddd8d3730ede47b94ede39cbc08630835e579ea114b858c629322c8',
    'web_routers/config_env.py': 'b1254afc5b060c6f1d02d3d3b9d549bfa47929246ada0cf5f65322e1963b9635',
}, {
    # v1.0.6 and v1.0.7
    'web_models.py': 'b487a012e4e8060c92498c60b094d514edaafa0d315a4a3803a84b79d166091a',
    'web_routers/config_env.py': 'b33cc1fdbfaf85aec8a632ed91a74fda5ab12b7a9fc755bfc0e86c574542b204',
}, {
    # v1.0.8 and v1.1.0
    'web_models.py': 'b487a012e4e8060c92498c60b094d514edaafa0d315a4a3803a84b79d166091a',
    'web_routers/config_env.py': '07091f8d41004fffdea023da527e4a98bb6ddac2c6c86748525bee221ceda291',
})


def check(source):
    def hashes(path):
        return {name: hashlib.sha256((path / 'hermes_cli' / name).read_bytes()).hexdigest()
                for name in BASES[0]}

    original = hashes(source)
    if original not in BASES:
        raise ValueError('Expected matching Hermes v1.0.4 through v1.1.0 provider sources')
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
        assert hashes(target) == original
    assert hashes(source) == original


if __name__ == '__main__':
    check(Path(sys.argv[1]).resolve(strict=True))
